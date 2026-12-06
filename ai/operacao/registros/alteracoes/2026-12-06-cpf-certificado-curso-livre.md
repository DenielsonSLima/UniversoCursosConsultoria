# CPF no certificado de Curso Livre

O compositor formata o CPF de 11 dígitos quando preenche o modelo de Curso Livre. A segunda via, a prévia, o download e a impressão usam essa apresentação. A mudança preserva o código de validação, os dados da emissão e a máscara do validador público.

O teste de regressão cobre CPF sem pontuação, zero inicial, valores já formatados, mascarados e ausentes, CNPJ e CIN. Os contratos de identidade, período e grade curricular passaram.

## Manifesto explícito

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-06-cpf-certificado-curso-livre.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/system-version.json`
- `modules/gestor/secretaria/certificados/components/certificado-preview.utils.ts`
- `modules/gestor/secretaria/certificados/components/ead-certificate-identity.test.mjs`

Total: 7 arquivos.
