# BolePix EAD sem dependência de cartão desativado

O checkout permitia que uma falha de consulta do cartão, mesmo com a rota EAD
desativada, bloqueasse as opções bancárias. Em EAD, a consulta é informativa
até encontrar uma tentativa anterior relevante. Tentativas ativas ou
confirmadas, a guarda canônica do servidor e o fluxo Técnico são preservados.

A investigação também detectou divergência do parser compartilhado no pacote
produtivo do checkout. A correção de multa isenta já estava no Git; o pacote
do checkout foi alinhado ao parser canônico e validado separadamente.

O worker de reemissão conserva a forma local de pagamento original, inclusive
quando nula, sem modificar a guarda financeira nem afetar o checkout comum.

## Manifesto

- `modules/aluno/cursos/components/EadOperationalCheckoutReview.tsx`
- `modules/aluno/cursos/eadCheckoutOptions.ts`
- `modules/aluno/financeiro/useAlunoEadPayment.ts`
- `modules/aluno/shared/aluno-checkout-payment-choice.interaction.test.mjs`
- `modules/aluno/shared/useOperationalCardTerms.ts`
- `internal/versioning/system-version.json`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4-8-312.md`
- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/registros/alteracoes/2026-12-02-checkout-ead-bolepix.md`

- `supabase/functions/banese-reconciliation-worker/ead-title-replacement.ts`
- `supabase/functions/banese-reconciliation-worker/ead-title-replacement-contract.test.ts`
- `supabase/functions/gateways/checkout/providers/gateway.ts`
- `supabase/functions/gateways/checkout/types.ts`

## Validação

- Testes de BolePix e interação com consulta de cartão pendente e falha simulados.
- Reutilização sem segunda emissão, confirmação de tentativa anterior e fluxo Técnico.
- Build local. Smoke autenticado de produção não realizado.
