# Carga horária no validador de Curso Livre

A consulta autorizada usa a carga horária da grade registrada na emissão. O mesmo valor aparece no certificado e na validação pública. Cargas ausentes ou inválidas deixam o campo oculto.

A migração `20261206012823_validar_certificado_livre_carga_horaria.sql` acrescenta uma RPC que reutiliza a validação anterior, preservando códigos, registros de emissão e a resposta dos clientes já abertos. A consulta remota confirmou 40 h e os demais campos preservados nos 65 certificados da Velho Chico Run, com dez controles legados idênticos.

O aceite inclui testes de autorização, carga inválida, outros tipos de documento, WebKit a 320 px e conferência em Safari após a publicação.

## Manifesto explícito

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-05-validador-curso-livre-carga-horaria.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4-8-317.md`
- `internal/versioning/system-version.json`
- `modules/public/validator/certificado/livre-public-validation.test.ts`
- `modules/public/validator/certificado/livre-public-validation.ts`
- `modules/public/validator/shared/AcademicDocumentValidationCard.tsx`
- `modules/public/validator/validator.service.ts`
- `supabase/migrations/20261206012823_validar_certificado_livre_carga_horaria.sql`
- `supabase/tests/validar_certificado_livre_publico_v2.isolated.test.mjs`

Total: 12 arquivos.
