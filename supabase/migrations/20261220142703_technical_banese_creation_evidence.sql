begin;
set local lock_timeout='5s';

-- A creation receipt is private evidence, never a printable bank transaction.
-- Keep the original POST response separate from later GET observations.
create table internal_academic.technical_banese_creation_evidence (
  receivable_id uuid not null references public.contas_receber(id),
  creation_token uuid not null,
  agreement text not null,
  our_number text not null,
  identity_fingerprint text not null check (length(identity_fingerprint)=64),
  evidence jsonb not null check (jsonb_typeof(evidence)='object'),
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (receivable_id, creation_token),
  unique (agreement, our_number)
);
revoke all on internal_academic.technical_banese_creation_evidence from public,anon,authenticated,service_role;
alter table internal_academic.technical_banese_creation_evidence enable row level security;

create function public.technical_banese_creation_evidence_service(
  p_id uuid, p_token uuid, p_evidence jsonb default null
) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='2s' as $$
declare
  r public.contas_receber%rowtype;
  proof internal_academic.technical_banese_creation_evidence%rowtype;
  binding text;
  req jsonb;
  res jsonb;
  pix text;
  image_value text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'TECHNICAL_POST_SERVICE_ONLY' using errcode='42501';
  end if;
  if p_id is null or p_token is null then raise exception 'TECHNICAL_POST_INVALID_INPUT'; end if;
  select * into strict r from public.contas_receber where id=p_id for update;
  if r.gateway_creation_token is distinct from p_token or r.gateway_provider is distinct from 'banese_card'
    or r.gateway_environment is distinct from 'production' or r.gateway_payment_method is distinct from 'BOLETO'
    or r.gateway_status is distinct from 'CREATING' or r.gateway_submission_channel is distinct from 'API'
    or r.gateway_submission_status is distinct from 'API_AMBIGUOUS'
    or r.gateway_cnab_file_id is not null or r.renegotiation_agreement_id is not null
    or r.gateway_payment_id is not null or r.gateway_boleto_issued_at is not null
    or r.gateway_payment_link_id is not null or r.gateway_boleto_codigo_barras is not null
    or r.gateway_boleto_linha_digitavel is not null or nullif(btrim(r.gateway_pix_payload),'') is not null
    or nullif(btrim(r.gateway_pix_encoded_image),'') is not null or r.gateway_financial_terms_confirmed_at is not null
    or r.gateway_financial_terms is null or r.gateway_issuer_polo_id is null
    or internal_academic.technical_manual_banese_has_settlement_evidence(r) is not false
    or r.status is null or r.status not in ('PENDENTE','VENCIDO')
    or r.tipo_lancamento is null or r.tipo_lancamento not in ('MATRICULA','REMATRICULA','PARCELA')
    or coalesce(r.regra_financeira_tecnica_snapshot->>'destinoCobranca','BANESE')<>'BANESE'
    or coalesce(r.regra_financeira_tecnica_snapshot->>'origem','') not in ('TURMA','INDIVIDUAL')
    or r.regra_financeira_dependencia_snapshot is not null or r.regra_financeira_renegociacao_snapshot is not null
    or coalesce(r.gateway_boleto_nosso_numero,'') !~ '^[0-9]{9}$'
    or coalesce(r.gateway_boleto_convenio,'') !~ '^[0-9]+$'
    or coalesce(r.gateway_boleto_agencia,'') !~ '^[0-9]{3}$'
    or exists(select 1 from public.payment_gateway_transactions where receivable_id=p_id)
    or exists(select 1 from internal_proesc.obligation_links where receivable_id=p_id)
    or not exists (
      select 1 from internal_academic.technical_manual_receivable_issuance_authorizations a
      join internal_academic.technical_manual_cycle_runs u
        on u.matricula_id=a.matricula_id and u.cycle_number=a.cycle_number and u.turma_id=a.turma_id
      join public.matriculas m on m.id=u.matricula_id and m.turma_id=u.turma_id and m.aluno_id=r.cliente_id
      join public.turmas t on t.id=u.turma_id and t.polo_id=r.polo_id
      join public.cursos c on c.id=t.curso_id and c.modalidade='TECNICO'
      where a.receivable_id=p_id and a.request_id=p_token and a.first_claimed_at is not null
        and a.claim_count>0
        and a.receivable_fingerprint=internal_academic.technical_manual_receivable_issuance_fingerprint(r)
        and u.matricula_id=r.matricula_id and u.turma_id=r.turma_id and u.state='LOCAL_CREATED'
        and p_id=any(u.receivable_ids)
        and u.request_id::text=r.regra_financeira_tecnica_snapshot#>>'{cicloManual,requestId}'
    )
  then raise exception 'TECHNICAL_POST_ATTEMPT_CHANGED'; end if;

  if r.gateway_financial_terms is distinct from internal_academic.technical_manual_banese_expected_terms(r) then
    raise exception 'TECHNICAL_POST_FINANCIAL_TERMS_CHANGED';
  end if;
  binding:=encode(extensions.digest(jsonb_build_array(r.id,r.matricula_id,r.turma_id,r.cliente_id,
    r.polo_id,r.gateway_issuer_polo_id,r.tipo_lancamento,r.parcela_numero,r.valor,r.data_vencimento,
    r.gateway_boleto_convenio,r.gateway_boleto_agencia,r.gateway_boleto_nosso_numero,
    r.regra_financeira_tecnica_snapshot,r.gateway_financial_terms)::text,'sha256'),'hex');
  select * into proof from internal_academic.technical_banese_creation_evidence
    where receivable_id=p_id and creation_token=p_token;
  if found and proof.identity_fingerprint is distinct from binding then
    raise exception 'TECHNICAL_POST_BINDING_CHANGED';
  end if;
  if p_evidence is null then
    if proof.receivable_id is null and exists (
      select 1 from internal_academic.technical_banese_creation_evidence
      where agreement=r.gateway_boleto_convenio and our_number=r.gateway_boleto_nosso_numero
    ) then raise exception 'TECHNICAL_POST_ATTEMPT_CONFLICT'; end if;
    return jsonb_build_object('evidence',proof.evidence);
  end if;
  req:=p_evidence->'request';
  res:=p_evidence->'creationResponse';
  pix:=p_evidence->>'pixPayload';
  image_value:=p_evidence->>'pixEncodedImage';
  if jsonb_typeof(p_evidence) is distinct from 'object'
    or p_evidence - array['request','creationResponse','pixPayload','pixEncodedImage'] <> '{}'::jsonb
    or jsonb_typeof(req) is distinct from 'object' or jsonb_typeof(res) is distinct from 'object'
    or req - array['NossoNumero','DataVencimento','ValorNominal','NumeroDocumento','IdTituloEmpresa',
      'QuantidadeDiasBaixaDevolucao'] <> '{}'::jsonb
    or res - array['NossoNumero','NumeroLinhaDigitavel','NumeroCodigoBarras','DataLimitePagamento',
      'CodigoSituacaoBoleto','DataVencimento','ValorNominal','NumeroDocumento','IdTituloEmpresa'] <> '{}'::jsonb
    or exists(select 1 from jsonb_each(res) f where jsonb_typeof(f.value) not in ('string','number','null'))
    or length(res::text)>2048 or length(req::text)>1024
    or req->>'NossoNumero' is distinct from r.gateway_boleto_nosso_numero
    or req->>'DataVencimento' is distinct from r.data_vencimento::text
    or req->'ValorNominal' is distinct from to_jsonb(r.valor)
    or req->>'NumeroDocumento' is distinct from left(p_id::text,15)
    or req->>'IdTituloEmpresa' is distinct from left(p_id::text,25)
    or req->'QuantidadeDiasBaixaDevolucao' is distinct from '60'::jsonb
    or (pix is null)<>(image_value is null)
    or (pix is not null and (
      length(pix)>600 or pix !~* '^000201.*BR[.]GOV[.]BCB[.]PIX.*5303986.*5802BR.*6304[0-9A-F]{4}$'
      or length(image_value)>512000 or image_value !~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$'
    ))
  then raise exception 'TECHNICAL_POST_INVALID_EVIDENCE'; end if;
  if proof.receivable_id is not null then
    if proof.evidence is distinct from p_evidence then raise exception 'TECHNICAL_POST_IMMUTABLE'; end if;
  else
    insert into internal_academic.technical_banese_creation_evidence(
      receivable_id,creation_token,agreement,our_number,identity_fingerprint,evidence
    ) values(p_id,p_token,r.gateway_boleto_convenio,r.gateway_boleto_nosso_numero,binding,p_evidence);
  end if;
  return '{"stored":true}'::jsonb;
end $$;

revoke all on function public.technical_banese_creation_evidence_service(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.technical_banese_creation_evidence_service(uuid,uuid,jsonb) to service_role;
commit;
