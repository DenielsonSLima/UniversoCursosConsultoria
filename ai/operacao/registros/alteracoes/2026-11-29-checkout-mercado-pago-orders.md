# Checkout de cartão pelo Mercado Pago

Data de trabalho · 29/11/2026

O checkout usa o formulário de cartão do Mercado Pago e a Orders API. A configuração global de Integrações Bancárias controla a disponibilidade. No EAD, o limite é por curso. Nas turmas técnicas, livres e de especialização, a configuração da turma controla cartão, taxa e limites de matrícula e mensalidade.

A opção de cartão para curso técnico exige um título Banese registrado. O worker concilia o pagamento e confirma o cancelamento do boleto antes de dar baixa no mesmo recebível. O EAD oferece cartão como alternativa na criação da cobrança. Pix e boleto são apresentados separadamente no modal e usam o BolePix existente quando disponível.

O pacote entra com as rotas reais de cartão desligadas. A ativação exige credenciais da conta vendedora oficial, webhook validado e habilitação explícita. Os scripts de homologação local ficam fora do deploy. A validação local usa dados de teste.

## Manifesto explícito

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-11-29-checkout-mercado-pago-orders.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4-8-309.md`
- `internal/versioning/system-version.json`
- `modules/aluno/cursos/CursosPage.tsx`
- `modules/aluno/cursos/components/CourseCatalogView.tsx`
- `modules/aluno/cursos/components/EadCheckoutReviewModal.tsx`
- `modules/aluno/cursos/components/EadOperationalCheckoutReview.tsx`
- `modules/aluno/cursos/hooks/useCourseCheckout.ts`
- `modules/aluno/financeiro/AlunoEadPaymentChoiceModal.tsx`
- `modules/aluno/financeiro/AlunoFinanceiroList.tsx`
- `modules/aluno/financeiro/FinanceiroCardItem.tsx`
- `modules/aluno/financeiro/FinanceiroPage.tsx`
- `modules/aluno/financeiro/alunoEadPaymentOptions.test.ts`
- `modules/aluno/financeiro/alunoEadPaymentOptions.ts`
- `modules/aluno/financeiro/banese/BanesePaymentPage.tsx`
- `modules/aluno/financeiro/banese/banese-payment.utils.ts`
- `modules/aluno/financeiro/useAlunoEadPayment.ts`
- `modules/aluno/shared/AlunoPaymentMethodChoices.tsx`
- `modules/aluno/shared/OperationalCardCheckout.tsx`
- `modules/aluno/shared/aluno-checkout-payment-choice.interaction.test.mjs`
- `modules/aluno/shared/mercado-pago-card.service.ts`
- `modules/aluno/shared/useOperationalCardTerms.ts`
- `modules/gestor/cadastros/cursos-ead/components/eadCourseCardSettings.ts`
- `modules/gestor/cadastros/cursos-ead/components/steps/EadCourseFinanceStep.tsx`
- `modules/gestor/cadastros/cursos-ead/components/steps/EadCourseWizardStep2.tsx`
- `modules/gestor/cadastros/cursos-ead/components/useEadCourseWizardInitialization.ts`
- `modules/gestor/cadastros/cursos-ead/components/useEadCourseWizardPersistence.ts`
- `modules/gestor/cadastros/cursos-ead/components/useEadCourseWizardState.ts`
- `modules/gestor/configuracoes/integracao-bancaria/ChavesTokensPanel.tsx`
- `modules/gestor/configuracoes/integracao-bancaria/IntegracaoBancariaConfig.tsx`
- `modules/gestor/configuracoes/integracao-bancaria/ResumoBancarioPanel.tsx`
- `modules/gestor/configuracoes/integracao-bancaria/RotasBancariasPanel.tsx`
- `modules/gestor/configuracoes/integracao-bancaria/integracao-bancaria.constants.tsx`
- `modules/gestor/configuracoes/integracao-bancaria/integracao-bancaria.interaction.test.mjs`
- `modules/gestor/configuracoes/integracao-bancaria/integracao-bancaria.policy.ts`
- `modules/gestor/gestao/components/TurmaCartaoCheckoutSettings.tsx`
- `modules/gestor/gestao/components/turma-cartao-checkout.service.ts`
- `modules/gestor/gestao/especializacao/detalhes/TurmaEspecializacaoDetalhes.tsx`
- `modules/gestor/gestao/presencial-financeiro-unico/components/TurmaPlanoFinanceiroUnicoConfiguracoes.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/TurmaConfiguracoes.tsx`
- `modules/shared/payments/mercado-pago-card-brick.ts`
- `supabase/functions/gateways/api/config.test.ts`
- `supabase/functions/gateways/api/config.ts`
- `supabase/functions/gateways/api/index.ts`
- `supabase/functions/gateways/api/mercado-pago-orders-admin.ts`
- `supabase/functions/gateways/api/mercado-pago-orders-credentials.test.ts`
- `supabase/functions/gateways/api/mercado-pago-orders-credentials.ts`
- `supabase/functions/gateways/api/mercado-pago-orders-readiness.ts`
- `supabase/functions/gateways/api/runtime.test.ts`
- `supabase/functions/gateways/api/runtime.ts`
- `supabase/functions/gateways/checkout/ead-context.test.ts`
- `supabase/functions/gateways/checkout/ead-context.ts`
- `supabase/functions/gateways/checkout/index.ts`
- `supabase/functions/gateways/checkout/mercado-pago-banese-card.test.ts`
- `supabase/functions/gateways/checkout/mercado-pago-banese-card.ts`
- `supabase/functions/gateways/checkout/mercado-pago-card-reconcile.ts`
- `supabase/functions/gateways/checkout/mercado-pago-card-recovery.test.ts`
- `supabase/functions/gateways/checkout/mercado-pago-card-recovery.ts`
- `supabase/functions/gateways/checkout/mercado-pago-card-target.ts`
- `supabase/functions/gateways/checkout/mercado-pago-card.ts`
- `supabase/functions/gateways/checkout/payment-options.ts`
- `supabase/functions/gateways/mercado-pago/orders/client.test.ts`
- `supabase/functions/gateways/mercado-pago/orders/client.ts`
- `supabase/functions/gateways/webhook/event-idempotency.test.ts`
- `supabase/functions/gateways/webhook/event-idempotency.ts`
- `supabase/functions/gateways/webhook/index.ts`
- `supabase/functions/gateways/webhook/mercado-pago-order-notice.test.ts`
- `supabase/functions/gateways/webhook/mercado-pago-order-notice.ts`
- `supabase/functions/gateways/webhook/mercado-pago-signature.test.ts`
- `supabase/functions/gateways/webhook/mercado-pago-signature.ts`
- `supabase/functions/gateways/webhook/providers/index.ts`
- `supabase/functions/gateways/webhook/providers/mercado-pago.ts`
- `supabase/functions/gateways/webhook/providers/mercado-pago/orders-validation.ts`
- `supabase/functions/gateways/webhook/providers/mercado-pago/orders.test.ts`
- `supabase/functions/gateways/webhook/providers/mercado-pago/orders.ts`
- `supabase/functions/gateways/webhook/types.ts`
- `supabase/migrations/20261129121500_create_turma_checkout_card_config.sql`
- `supabase/migrations/20261129220000_mercado_pago_orders_checkout.sql`
- `supabase/migrations/20261129220005_mercado_pago_order_persistence.sql`
- `supabase/migrations/20261129220010_mercado_pago_orders_settlement.sql`
- `supabase/migrations/20261129220015_mercado_pago_orders_recovery.sql`
- `supabase/migrations/20261129220018_mercado_pago_technical_boleto_cancellation.sql`
- `supabase/migrations/20261129220020_schedule_mercado_pago_orders_reconciliation.sql`
- `supabase/migrations/20261129220025_mercado_pago_credentials_guard.sql`
- `supabase/tests/mercado_pago_credentials_guard.isolated.test.mjs`
- `supabase/tests/mercado_pago_orders_issuance.isolated.test.mjs`
- `vercel.json`

Total: 90 arquivos.
