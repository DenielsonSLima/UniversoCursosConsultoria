-- Personalização do modelo oficial para o curso de corrida no polo Propriá.
-- A revisão do modelo faz a página pública solicitar a nova versão dos PDFs.
do $$
declare
  scope_key constant text := 'ff20c5e3-c816-4ee6-b9e9-e731135c9a07:886236bc-4055-41ed-a6b7-c518d2a3f300';
  offset_y constant numeric := 6.5;
  models jsonb;
  free_course_model jsonb;
  model_index int;
  new_offsets jsonb;
begin
  select conteudo into strict models from public.documentos_templates where id = 'diplomas' for update;
  select model, (i - 1)::int into strict free_course_model, model_index
    from jsonb_array_elements(models) with ordinality as items(model, i)
    where model->>'id' = 'certificado_livre';

  if not exists (select 1 from public.turmas
      where id = '9fbba3d0-1e2b-4df9-a4de-4cf85502a00b' and polo_id::text || ':' || curso_id::text = scope_key)
     or jsonb_typeof(coalesce(free_course_model->'frontSignatureOffsets','{}'::jsonb)) <> 'object' then
    raise exception 'Curso, polo ou configuração de assinatura incompatíveis';
  end if;
  new_offsets := coalesce(free_course_model->'frontSignatureOffsets','{}'::jsonb)
    || jsonb_build_object(scope_key, offset_y);
  if free_course_model->'frontSignatureOffsets' is distinct from new_offsets then
    update public.documentos_templates
      set conteudo = jsonb_set(models, array[model_index::text, 'frontSignatureOffsets'], new_offsets),
          updated_at = clock_timestamp()
      where id = 'diplomas';
  end if;
end;
$$;
