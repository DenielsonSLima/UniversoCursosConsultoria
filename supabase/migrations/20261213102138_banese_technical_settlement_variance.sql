begin;

create function public.persist_banese_technical_settlement_variance(p_snapshot jsonb,p_policy jsonb)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='2s' set statement_timeout='8s' as $$
declare
  c public.contas_receber%rowtype;
  t public.payment_gateway_transactions%rowtype;
  q public.banese_reconciliation_queue%rowtype;
  args record;
  proof jsonb;
  previous jsonb;
  payment jsonb;
  bank_title jsonb;
  issue jsonb;
  expected numeric;
  net_principal numeric;
  effective_on date;
  paid_on date;
  run_id uuid;
  response jsonb;
  signature text;
  required_evidence constant jsonb := '{"paymentEnvelopeIdentity":"MATCHED","partialPaymentAllowed":false,"partialPaymentCount":0,"acceptedValueType":3,"situationCode":3,"effectivePaymentCount":1}';
begin
  if coalesce(nullif(current_setting('request.jwt.claim.role',true),''),
      nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role','') <> 'service_role'
    and current_user not in ('postgres','supabase_admin','service_role') then
    raise exception 'BANESE_VARIANCE_UNAUTHORIZED' using errcode='42501';
  end if;
  select * into args from jsonb_to_record(p_snapshot) as x(p_receivable_id uuid,p_environment text,p_nosso_numero text,
    p_expected_updated_at timestamptz,p_expected_status text,p_expected_gateway_status text,p_expected_amount numeric,
    p_expected_due_date date,p_expected_convenio text,p_remote_status text,p_financial_terms jsonb,p_confirm_api_submission boolean,
    p_remote_paid boolean,p_post_settlement_required boolean,p_should_settle boolean,p_payment_total numeric,p_payment_date date,
    p_settlement_method text,p_pix_payload text,p_pix_encoded_image text,p_remote_digitable_line text,p_remote_barcode text,
    p_transaction_snapshot jsonb,p_expected_transactions jsonb,p_expected_state jsonb);
  paid_on := args.p_payment_date;
  run_id := (p_policy->>'runId')::uuid;
  if p_policy->'evidence' is distinct from required_evidence or run_id is null
    or args.p_environment is distinct from 'production' or args.p_remote_status is distinct from 'PAID'
    or args.p_remote_paid is not true or args.p_post_settlement_required is not true
    or args.p_payment_total is null or args.p_payment_total <= 0 or args.p_payment_total <> round(args.p_payment_total,2)
    or args.p_payment_total >= 1000000000000000 or paid_on is null or not isfinite(paid_on)
    or paid_on > (now() at time zone 'America/Maceio')::date
    or jsonb_typeof(args.p_transaction_snapshot->'payments') is distinct from 'array'
    or jsonb_array_length(args.p_transaction_snapshot->'payments') is distinct from 1
    or args.p_transaction_snapshot ?| array['automaticSettlementVariance','paymentVarianceReview','importSource']
    or args.p_settlement_method is null or args.p_settlement_method not in ('PIX','BOLETO','NAO_IDENTIFICADO')
    or args.p_transaction_snapshot->>'settlementMethod' is distinct from args.p_settlement_method then
    raise exception 'BANESE_VARIANCE_BANK_PROOF_INVALID';
  end if;
  payment := args.p_transaction_snapshot#>'{payments,0}';
  bank_title := args.p_transaction_snapshot->'reconciliation';
  if (coalesce(payment->>'ValorPago',payment->>'valorPago'))::numeric is distinct from args.p_payment_total
    or left(coalesce(payment->>'DataPagamento',payment->>'dataPagamento'),10) is distinct from paid_on::text
    or coalesce(payment->>'Estornado',payment->>'estornado','false') not in ('false','0','N')
    or nullif(coalesce(payment->>'ValorEstorno',payment->>'valorEstorno'),'')::numeric <> 0
    or nullif(coalesce(payment->>'DataEstorno',payment->>'dataEstorno'),'') is not null
    or concat_ws(' ',payment->>'TipoMovimento',payment->>'tipoMovimento',payment->>'Status',payment->>'status') ~* 'estorn|devolu|devolv|revers|cancel'
    or bank_title->>'CodigoSituacaoBoleto' is distinct from '3' then
    raise exception 'BANESE_VARIANCE_PAYMENT_INVALID';
  end if;

  -- Same lock order as the existing observation lane. The FK protects new transactions
  -- attaching to this receivable while all existing payment channels are inspected.
  select * into strict c from public.contas_receber where id=args.p_receivable_id for update;
  select * into strict q from public.banese_reconciliation_queue where receivable_id=c.id for update;
  select * into strict t from public.payment_gateway_transactions where receivable_id=c.id for update;
  issue := t.raw_payload->'request';
  if c.gateway_provider is distinct from 'banese_card' or c.gateway_payment_method is distinct from 'BOLETO'
    or c.gateway_environment is distinct from 'production' or c.gateway_submission_status is distinct from 'API_REGISTERED'
    or c.gateway_submission_channel is distinct from 'API' or c.gateway_cnab_file_id is not null
    or c.categoria is distinct from 'MENSALIDADE' or c.tipo_lancamento is distinct from 'PARCELA'
    or c.manual_settlement_id is not null or c.manual_settlement_reversed_at is not null
    or c.regra_financeira_renegociacao_snapshot is not null
    or q.modality is distinct from 'TECNICO' or q.environment is distinct from 'production'
    or public.banese_reconciliation_resolve_modality(c.id,c.turma_id,c.matricula_id) is distinct from 'TECNICO'
    or t.provider_code is distinct from 'banese_card' or t.environment is distinct from 'production'
    or t.payment_method is distinct from 'BOLETO' or t.amount is distinct from c.valor
    or t.raw_payload ?| array['importSource','paymentVarianceReview'] or jsonb_typeof(issue) is distinct from 'object'
    or jsonb_typeof(t.raw_payload->'response') is distinct from 'object'
    or issue->>'NumeroDocumento' is distinct from left(c.id::text,15) or issue->>'IdTituloEmpresa' is distinct from left(c.id::text,25)
    or bank_title->>'NumeroDocumento' is distinct from issue->>'NumeroDocumento'
    or bank_title->>'IdTituloEmpresa' is distinct from issue->>'IdTituloEmpresa'
    or bank_title->>'NossoNumero' !~ '^[0-9]{1,9}$' or lpad(bank_title->>'NossoNumero',9,'0') is distinct from c.gateway_boleto_nosso_numero
    or (bank_title->>'ValorNominal')::numeric is distinct from c.valor or (bank_title->>'DataVencimento')::date is distinct from c.data_vencimento
    or (issue->>'ValorNominal')::numeric is distinct from c.valor or (issue->>'DataVencimento')::date is distinct from c.data_vencimento
    or c.gateway_boleto_nosso_numero is null or c.gateway_boleto_nosso_numero !~ '^[0-9]{9}$'
    or c.gateway_boleto_nosso_numero is distinct from args.p_nosso_numero or c.gateway_payment_id is distinct from args.p_nosso_numero
    or t.remote_payment_id is distinct from args.p_nosso_numero or t.bank_slip_our_number is distinct from args.p_nosso_numero
    or issue->>'NossoNumero' is distinct from args.p_nosso_numero or c.gateway_boleto_convenio is null
    or t.raw_payload->>'convenio' is distinct from c.gateway_boleto_convenio
    or c.gateway_boleto_convenio is distinct from args.p_expected_convenio
    or c.gateway_boleto_linha_digitavel is null or c.gateway_boleto_codigo_barras is null
    or t.bank_slip_digitable_line is distinct from c.gateway_boleto_linha_digitavel or t.bank_slip_barcode is distinct from c.gateway_boleto_codigo_barras
    or bank_title->>'NumeroLinhaDigitavel' is distinct from t.bank_slip_digitable_line
    or bank_title->>'NumeroCodigoBarras' is distinct from t.bank_slip_barcode
    or args.p_remote_digitable_line is distinct from t.bank_slip_digitable_line or args.p_remote_barcode is distinct from t.bank_slip_barcode
    or c.gateway_financial_terms is distinct from args.p_financial_terms or c.valor is distinct from args.p_expected_amount
    or c.data_vencimento is distinct from args.p_expected_due_date
    or t.id::text is distinct from args.p_expected_transactions#>>'{0,id}' or jsonb_array_length(args.p_expected_transactions) is distinct from 1 then
    raise exception 'BANESE_VARIANCE_SCOPE_INVALID';
  end if;
  effective_on := case when paid_on > c.data_vencimento and paid_on <= public.banese_next_national_banking_day(c.data_vencimento)
    then c.data_vencimento else paid_on end;
  net_principal := c.valor - case when effective_on <= (c.gateway_financial_terms#>>'{discount,validUntil}')::date then
    round((c.gateway_financial_terms#>>'{discount,value}')::numeric *
      case when c.gateway_financial_terms#>>'{discount,type}'='percentage' then c.valor/100 else 1 end,2) else 0 end;
  -- Recompute the contract independently of the proposed payment or caller's centre.
  expected := greatest(0.01,net_principal
    + case when effective_on >= (c.gateway_financial_terms#>>'{penalty,startsOn}')::date then
      round((c.gateway_financial_terms#>>'{penalty,value}')::numeric *
        case when c.gateway_financial_terms#>>'{penalty,type}'='percentage' then c.valor/100 else 1 end,2) else 0 end
    + case when effective_on >= (c.gateway_financial_terms#>>'{interest,startsOn}')::date then
      round((c.gateway_financial_terms#>>'{interest,value}')::numeric *
        (effective_on-(c.gateway_financial_terms#>>'{interest,startsOn}')::date+1) *
        case when c.gateway_financial_terms#>>'{interest,type}'='monthly-percentage' then c.valor/3000 else 1 end,2) else 0 end);
  if args.p_payment_total < net_principal or expected is null or expected is distinct from (p_policy->>'expectedAmount')::numeric
    or abs(args.p_payment_total-expected) not between 0.01 and 0.30
    or jsonb_typeof(p_policy->'minimumAmount') is distinct from 'number' or jsonb_typeof(p_policy->'maximumAmount') is distinct from 'number'
    or expected not between (p_policy->>'minimumAmount')::numeric and (p_policy->>'maximumAmount')::numeric
    or args.p_payment_total between (p_policy->>'minimumAmount')::numeric and (p_policy->>'maximumAmount')::numeric then
    raise exception 'BANESE_VARIANCE_AMOUNT_OUTSIDE_POLICY';
  end if;
  signature := encode(sha256(convert_to(jsonb_build_array(c.id,t.id,args.p_nosso_numero,c.gateway_boleto_convenio,
    c.gateway_financial_terms,paid_on,args.p_payment_total,args.p_settlement_method,expected,p_policy->'minimumAmount',p_policy->'maximumAmount',required_evidence,payment,
    t.bank_slip_digitable_line,t.bank_slip_barcode)::text,'UTF8')),'hex');
  proof := jsonb_build_object('policy','TECNICO_PARCELA_API_30_CENTAVOS_V1','source','PagamentosEfetivados',
    'runId',run_id,'transactionId',t.id,'receivableId',c.id,'paymentDate',paid_on,'amount',args.p_payment_total,
    'expectedAmount',expected,'varianceFromCalculatedExpected',args.p_payment_total-expected,'nominalAmount',c.valor,
    'paidComponents',null,'evidence',required_evidence,'fingerprint',signature);
  previous := c.gateway_settlement_evidence->'automaticSettlementVariance';
  if c.status='PAGO' then
    if (previous->>'runId' is distinct from run_id::text and
        (q.state is distinct from 'LEASED' or q.lease_run_id is distinct from run_id or q.lease_until is null or q.lease_until <= clock_timestamp()))
      or previous->>'fingerprint' is distinct from signature or t.raw_payload->'automaticSettlementVariance' is distinct from previous
      or c.gateway_status is distinct from 'PAID' or t.remote_status is distinct from 'PAID'
      or c.valor_pago is distinct from args.p_payment_total or c.data_pagamento is distinct from paid_on
      or c.origem_pagamento is distinct from 'BANESE' or c.gateway_settlement_source is distinct from 'API'
      or c.gateway_settlement_channel is distinct from args.p_settlement_method then
      raise exception 'BANESE_VARIANCE_REPLAY_CONFLICT';
    end if;
    return jsonb_build_object('receivable',to_jsonb(c),'persistedAt',c.gateway_settlement_recorded_at);
  end if;
  if q.state is distinct from 'LEASED' or q.lease_run_id is distinct from run_id or q.lease_until is null or q.lease_until <= clock_timestamp()
    or c.status is null or c.status not in ('VENCIDO','PENDENTE','AGUARDANDO_CONFIRMACAO')
    or c.gateway_status is distinct from 'PENDING' or t.remote_status is distinct from 'PENDING'
    or c.valor_pago is not null or c.data_pagamento is not null or c.gateway_last_error is not null
    or c.gateway_settlement_recorded_at is not null or c.gateway_settlement_evidence is not null
    or coalesce(c.origem_pagamento,'') not in ('','BANESE','GATEWAY_ONLINE')
    or t.raw_payload ? 'automaticSettlementVariance' or args.p_should_settle is not true then
    raise exception 'BANESE_VARIANCE_STALE_OR_CONFLICTING_RECEIVABLE';
  end if;
  response := public.persist_banese_reconciliation_snapshot(args.p_receivable_id,args.p_environment,args.p_nosso_numero,
    args.p_expected_updated_at,args.p_expected_status,args.p_expected_gateway_status,args.p_expected_amount,args.p_expected_due_date,
    args.p_expected_convenio,args.p_remote_status,args.p_financial_terms,args.p_confirm_api_submission,args.p_remote_paid,
    args.p_post_settlement_required,args.p_should_settle,args.p_payment_total,args.p_payment_date,args.p_settlement_method,
    args.p_pix_payload,args.p_pix_encoded_image,args.p_remote_digitable_line,args.p_remote_barcode,
    args.p_transaction_snapshot || jsonb_build_object('automaticSettlementVariance',proof),args.p_expected_transactions,args.p_expected_state);
  update public.contas_receber set gateway_settlement_evidence=gateway_settlement_evidence ||
    jsonb_build_object('automaticSettlementVariance',proof) where id=c.id and status='PAGO' and gateway_status='PAID'
    and valor_pago=args.p_payment_total and data_pagamento=paid_on returning * into strict c;
  return response || jsonb_build_object('receivable',to_jsonb(c));
end;
$$;
revoke all on function public.persist_banese_technical_settlement_variance(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.persist_banese_technical_settlement_variance(jsonb,jsonb) to service_role;

-- The existing Caixa resolver already joins the receipt by PK for reviewed payments.
-- Reuse that lookup for policy settlements to preserve the unitemized breakdown.
do $composition$
declare
  oid regprocedure := 'public.resolve_integrated_receivable_financial_composition(uuid,numeric,numeric,date,date,jsonb,uuid,timestamptz,bigint,bigint,bigint,bigint,bigint,bigint)'::regprocedure;
  body text := pg_get_functiondef(oid);
  filter_anchor constant text := $old$receipt.gateway_settlement_evidence ? 'paymentVarianceReview';$old$;
  branch_anchor constant text := $old$    if found then
      v_review := v_review_receipt.gateway_settlement_evidence->'paymentVarianceReview';$old$;
begin
  if position(filter_anchor in body)=0 or position(branch_anchor in body)=0 then
    raise exception 'Unexpected Caixa composition resolver; rebase technical variance policy';
  end if;
  body := replace(body,filter_anchor,$new$receipt.gateway_settlement_evidence ?| array['paymentVarianceReview','automaticSettlementVariance'];$new$);
  execute replace(body,branch_anchor,$new$    if found and v_review_receipt.gateway_settlement_evidence ? 'automaticSettlementVariance' then
      v_review := v_review_receipt.gateway_settlement_evidence->'automaticSettlementVariance';
      v_review_valid := v_review_receipt.status='PAGO' and v_review_receipt.origem_pagamento='BANESE'
        and v_review_receipt.manual_settlement_id is null and v_review_receipt.gateway_environment='production'
        and v_review_receipt.valor=p_valor_base and v_review_receipt.valor_pago=p_valor_pago
        and v_review_receipt.data_vencimento=p_data_vencimento and v_review_receipt.data_pagamento=p_data_pagamento
        and v_review_receipt.gateway_financial_terms=p_financial_terms and v_review->>'receivableId'=p_receivable_id::text
        and v_review->>'policy'='TECNICO_PARCELA_API_30_CENTAVOS_V1' and v_review->>'source'='PagamentosEfetivados'
        and v_review->'paidComponents'='null'::jsonb and v_review->'amount'=to_jsonb(p_valor_pago)
        and v_review->>'paymentDate'=p_data_pagamento::text and v_review->'nominalAmount'=to_jsonb(p_valor_base);
      return query select p_valor_base,NULL::numeric,NULL::numeric,NULL::numeric,NULL::numeric,p_valor_pago-p_valor_base,
        case when v_review_valid then 'NAO_DISCRIMINADA_PELO_GATEWAY'::text else 'NAO_DISCRIMINADA'::text end,p_valor_pago;
      return;
    end if;
$new$ || branch_anchor);
end;
$composition$;

-- Extend the existing atomic observation without changing its signature, grants,
-- lease checks or fingerprints for deliveries that predate the policy.
do $observation_reason$
declare
  target regprocedure := 'public.record_banese_payment_observation(uuid,uuid,integer,text,jsonb,date,numeric,numeric,numeric,numeric)'::regprocedure;
  definition text := pg_get_functiondef(target);
  anchor constant text := $anchor$  v_fingerprint := encode(sha256(convert_to(jsonb_build_array(p_kind,p_title,v_evidence)::text,'UTF8')),'hex');$anchor$;
  validation constant text := $addition$  if p_title ? 'variancePolicyReason' then
    if not v_review or jsonb_typeof(p_title->'variancePolicyReason') is distinct from 'string'
      or p_title->>'variancePolicyReason' not in (
        'OUTSIDE_OWN_TECHNICAL_INSTALLMENT','CONFLICTING_LOCAL_FINANCIAL_STATE','FULL_SETTLEMENT_NOT_PROVEN',
        'ISSUANCE_IDENTITY_UNVERIFIED','BANK_PAIR_DIVERGENCE','EFFECTIVE_AMOUNT_UNVERIFIED',
        'BELOW_NET_CONTRACTUAL_PRINCIPAL','ABOVE_THIRTY_CENTS','BANK_CONTRACT_UNVERIFIED')
      or (p_title->>'variancePolicyReason' = 'ABOVE_THIRTY_CENTS' and abs(p_amount-p_expected) <= 0.30) then
      raise exception 'Invalid Banese variance policy reason' using errcode='22023';
    end if;
    v_evidence := v_evidence || jsonb_build_object('variancePolicyReason',p_title->>'variancePolicyReason');
  end if;
$addition$;
begin
  if (select md5(prosrc) from pg_catalog.pg_proc where oid=target) is distinct from '40040f58984f48a8695ba4b2709841b0'
    or position(anchor in definition)=0 then
    raise exception 'Unexpected Banese observation definition; rebase the policy reason';
  end if;
  execute replace(definition,anchor,validation || anchor);
end;
$observation_reason$;
commit;
