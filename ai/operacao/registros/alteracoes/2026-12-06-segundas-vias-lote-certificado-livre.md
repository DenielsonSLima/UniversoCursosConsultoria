# Segundas vias em lote de certificados de Curso Livre

Na aba Certificado Livre do Histórico, a Secretaria pode marcar registros entre páginas, selecionar todos os resultados do filtro e emitir as segundas vias em um PDF vetorial. A confirmação preserva o código de cada certificado.

O lote usa a preparação e a confirmação individuais já autorizadas no servidor. Repetições na mesma sessão conservam a chave de cada pendência. O arquivo reúne os documentos confirmados e o diálogo informa as pendências.

A regressão cobre seleção paginada, falhas individuais, cancelamento, identidade do certificado, reprocessamento e ordem das páginas. Os testes usam somente dados fictícios.

## Manifesto explícito

- `.github/workflows/history-emission-filters.yml`
- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-06-segundas-vias-lote-certificado-livre.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4-8-322.md`
- `internal/versioning/system-version.json`
- `modules/gestor/secretaria/historico-emissoes/SecretariaHistoricoEmissoesPage.tsx`
- `modules/gestor/secretaria/historico-emissoes/components/EmissionsTable.tsx`
- `modules/gestor/secretaria/historico-emissoes/components/LivreBatchDialog.tsx`
- `modules/gestor/secretaria/historico-emissoes/components/LivreHistoryBatch.tsx`
- `modules/gestor/secretaria/historico-emissoes/historico-emissoes-list.service.ts`
- `modules/gestor/secretaria/historico-emissoes/livre-batch-reissue.test.mjs`
- `modules/gestor/secretaria/historico-emissoes/livre-batch-reissue.ts`
- `modules/gestor/secretaria/historico-emissoes/reissue-flow.ts`
- `modules/gestor/secretaria/historico-emissoes/useEmissionsListing.ts`

Total: 16 arquivos.
