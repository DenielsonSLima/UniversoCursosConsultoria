# Endereço na compra de curso EAD

## Critérios de aceite

- O catálogo consulta o cadastro persistido ao abrir a compra. Pix e boleto aguardam essa leitura. O aviso identifica os campos pendentes e oferece acesso à edição do perfil.
- O retorno do perfil exige uma nova confirmação de pagamento. Consulta indisponível mantém a emissão bloqueada.
- O cadastro administrativo pode atualizar o endereço depois de um primeiro acesso pelo aluno sem sobrescrever o aceite e os dados protegidos de acesso.
- Somente a falha local comprovada antes do envio ao Banese permite continuar a mesma reserva. Pagamento confirmado, transação existente e possíveis envios ao banco preservam suas proteções.
- Cartão em andamento, gratuidade e consulta de título registrado mantêm seus fluxos.

## Validação

A revisão por três agentes e a auditoria do dia confirmaram a rejeição local por endereço, a atualização posterior e a liquidação bancária da mesma compra. Os testes internos usam React em DOM de memória, o serviço de cadastro com transporte simulado, Deno e PostgreSQL isolado. O ensaio transacional no projeto de produção verificou o contrato da projeção e as permissões. A migração aplicada consta no manifesto com a versão atribuída pelo Supabase.

## Manifesto explícito

- `.github/workflows/ead-checkout-lifecycle.yml`
- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-10-endereco-compra-ead.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-10-versao-4-8-329.md`
- `internal/versioning/system-version.json`
- `modules/aluno/cursos/components/EadCheckoutReviewModal.tsx`
- `modules/aluno/cursos/components/EadOperationalCheckoutReview.tsx`
- `modules/aluno/cursos/eadPayerCheckout.interaction.test.mjs`
- `modules/aluno/cursos/eadPurchaseState.test.ts`
- `modules/aluno/cursos/eadPurchaseState.ts`
- `modules/aluno/cursos/hooks/useCourseCheckout.ts`
- `modules/aluno/financeiro/AlunoEadPaymentChoiceModal.tsx`
- `modules/aluno/financeiro/FinanceiroPage.tsx`
- `modules/aluno/financeiro/useAlunoEadPayment.ts`
- `modules/aluno/perfil/PerfilDadosTab.tsx`
- `modules/aluno/perfil/PerfilPage.tsx`
- `modules/aluno/shared/EadBankPayerNotice.tsx`
- `modules/aluno/shared/eadBankPayer.ts`
- `modules/gestor/parceiros/components/viewparceiros/aluno/ParceiroAlunoDetalhes.hydration.test.mjs`
- `modules/gestor/parceiros/parceiros.service.ts`
- `modules/gestor/parceiros/utils/parceiro-mappers.ts`
- `supabase/functions/_shared/ead-banese-payer-profile.ts`
- `supabase/functions/gateways/checkout/ead-banese-payer-preflight.test.ts`
- `supabase/functions/gateways/checkout/ead-banese-payer-preflight.ts`
- `supabase/migrations/20261211024119_ead_catalog_local_address_retry.sql`
- `supabase/tests/ead_banese_pre_post_address_recovery.isolated.test.mjs`

Total: 28 arquivos.
