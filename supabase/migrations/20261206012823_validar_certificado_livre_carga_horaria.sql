begin;

create function public.validar_documento_por_codigo_v3(p_codigo text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_resultado jsonb := public.validar_documento_por_codigo_v2(p_codigo);
  v_carga_horaria jsonb;
  v_horas numeric;
begin
  if v_resultado ->> 'type' is distinct from 'certificado_livre'
    or v_resultado ->> 'status' is distinct from 'ACTIVE'
    or v_resultado -> 'livreCertificateProfileVersion' is distinct from '1'::jsonb
  then
    return v_resultado;
  end if;

  -- A v2 já verificou a autorização do certificado pelo código canônico.
  -- A grade registrada na emissão é congelada e independe do catálogo atual.
  select validation.dados_emissao #> '{livreCurriculum,totalHours}'
  into v_carga_horaria
  from public.documentos_validacao validation
  where validation.codigo = v_resultado ->> 'code'
    and validation.documento = 'certificado_livre'
    and validation.dados_emissao #> '{livreCurriculum,version}' = '1'::jsonb;

  if jsonb_typeof(v_carga_horaria) is distinct from 'number' then
    return v_resultado;
  end if;

  v_horas := v_carga_horaria::numeric;
  if v_horas < 1 or v_horas > 2147483647 or trunc(v_horas) <> v_horas then
    return v_resultado;
  end if;

  return v_resultado || jsonb_build_object(
    'academicWorkloadHours', v_horas::integer,
    'visibleFields', (v_resultado -> 'visibleFields') || jsonb_build_array('academicWorkloadHours')
  );
end;
$function$;

revoke all on function public.validar_documento_por_codigo_v3(text)
  from public, anon, authenticated, service_role;
grant execute on function public.validar_documento_por_codigo_v3(text)
  to anon, authenticated;

commit;
