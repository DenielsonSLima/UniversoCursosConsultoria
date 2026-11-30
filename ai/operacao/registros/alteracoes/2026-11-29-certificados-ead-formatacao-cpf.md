# Formatação do CPF na lista de certificados da Secretaria

Data de trabalho · 29/11/2026

A tabela exibia o CPF exatamente como chegava do cadastro. Por isso, registros com CPF armazenado apenas com dígitos apareciam sem a pontuação. A lista passa a aplicar o formatador já usado pelo portal no momento da exibição, inclusive quando agrupada por turma. A busca segue usando a normalização existente.

A tabela foi exercitada com dados sintéticos em Finalizados e Pendentes, cobrindo CPF só com dígitos, zero inicial e CPF já formatado. A automação do Safari ficou indisponível para conferir o fluxo autenticado em produção.

## Manifesto explícito

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-11-29-certificados-ead-formatacao-cpf.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4-8-310.md`
- `internal/versioning/system-version.json`
- `modules/gestor/secretaria/certificados/SecretariaCertificadosPage.tsx`
- `modules/gestor/secretaria/certificados/ead-certificates.ui.fixture.mjs`
- `modules/gestor/secretaria/certificados/ead-certificates.ui.test.mjs`

Total: 9 arquivos.
