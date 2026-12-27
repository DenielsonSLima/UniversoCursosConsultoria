# Pagamentos do Banese em conferência

Versão 4.8.411 · 27/12/2026

## Escopo

O Financeiro mostra a contagem de pendências do polo e a subaba Pendências em Conciliação Bancária. Somente o gestor autorizado para Receber e Conciliação pode consultar a lista. A contagem não transporta dados pessoais. Ao abrir a aba o gestor vê parcela, vencimento, origem, data e valor informado, quando disponíveis. O painel não executa baixas. Uma tentativa de recebimento presencial precisa de comprovante. Títulos já resolvidos saem do alerta.

## Proteções

A consulta completa compara a identificação do boleto com a resposta de pagamentos. Em uma mensalidade técnica importada com um único pagamento e número de documento divergente, a rotina confere os outros campos e encaminha o valor e a data à revisão. Uma diferença adicional, estorno ou duplicidade bloqueia a conciliação. O sistema não usa a margem automática de emissões próprias para títulos importados.

A revisão individual por serviço exige autorização específica, coincidência com a observação atual, conferência do beneficiário e do pagador, limites e valores, código de barras, linha digitável, convênio, identificação empresarial e nova prova de quitação integral. A autorização comum de diferença de valor não resolve uma divergência documental. A persistência rejeita clientes antigos sem prova da identificação bancária. Preservar o histórico, a cobrança original e os bloqueios de lembretes. Não reenviar cobrança ou repetir um recebimento como teste.

Os impressos seguem as datas aceitas pelo banco. O piloto individual parou na prévia por falta de prova do Pix nas quatro parcelas abertas consultadas. Nenhuma manutenção bancária foi enviada. A emissão técnica própria nova pede sessenta dias corridos após o vencimento e confere o limite retornado.

## Validação

A falha foi reproduzida com valor exato e diferença de dezoito centavos. Passaram os testes da fila, do diagnóstico, das duas origens de importação e da revisão específica. PostgreSQL isolado cobriu replay, concorrência, valor, data, autorização por polo, revisão manual, histórico e paginação. O teste de interação com DOM simulado verificou alerta, navegação, filtros de acesso, troca de polo e atualização. O ensaio transacional no banco conferiu a mesma contagem no alerta e na lista. A sessão visual autenticada não foi utilizada. A publicação foi autorizada após os testes.

## Implantação dos serviços

As três migrations foram conferidas no histórico remoto. As funções banese-reconciliation-worker v129, asaas-api v108 e payment-gateway-api v38 preservam os respectivos mecanismos de autenticação. A comparação com os arquivos de execução publicados não encontrou diferenças. O adaptador de Pix usado pela API anterior foi alinhado à versão já publicada no reconciliador para validar o contrato de consulta. A reconsulta individual registrou o efetivado com o motivo de revisão, a projeção do aluno e o bloqueio do lembrete. O alerta confere com a listagem autorizada.

O ensaio em produção revelou uma pausa de quinze minutos quando uma revisão gravada era contada como falha técnica. O fechamento do lote separa revisões documentadas de falhas, sem registrar pagamento nem promover o perfil por causa da revisão. A simulação com a versão anterior e a atual verificou o comportamento com falha de rede, autenticação, limite de consultas, lote incompleto e ausência de evidência. O histórico anterior permanece intacto.

## Manifesto explícito

Total: 37 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-27-banese-pendencias-conciliacao.md`
- `ai/operacao/rag/index.json`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-27-versao-4-8-339.md`
- `internal/versioning/system-version.json`
- `modules/gestor/components/GestorModuleContent.tsx`
- `modules/gestor/financeiro/FinanceiroPage.tsx`
- `modules/gestor/financeiro/conciliacao-bancaria/ConciliacaoBancariaTab.tsx`
- `modules/gestor/financeiro/conciliacao-bancaria/hooks/useBaneseConciliacaoQueries.ts`
- `modules/gestor/financeiro/conciliacao-bancaria/hooks/useBaneseFinancialReviews.ts`
- `modules/gestor/financeiro/conciliacao-bancaria/components/BaneseFinancialReviewsPanel.tsx`
- `modules/gestor/financeiro/conciliacao-bancaria/banese-financial-reviews.service.ts`
- `modules/gestor/financeiro/conciliacao-bancaria/banese-financial-reviews.interaction.test.mjs`
- `supabase/functions/banese/core/adapter/boleto-settlement-evidence.ts`
- `supabase/functions/banese/core/adapter/boleto-query.ts`
- `supabase/functions/banese-reconciliation-worker/queued-payment-observation.ts`
- `supabase/functions/banese-reconciliation-worker/diagnostic.ts`
- `supabase/functions/banese-reconciliation-worker/diagnostic.test.ts`
- `supabase/functions/banese-reconciliation-worker/technical-settlement-variance.test.ts`
- `supabase/functions/banese-reconciliation-worker/portal-pdf-reconciliation.test.ts`
- `supabase/functions/banese-reconciliation-worker/reviewed-payment.ts`
- `supabase/functions/banese-reconciliation-worker/reviewed-payment.test.ts`
- `supabase/functions/banese-reconciliation-worker/worker-action.ts`
- `supabase/functions/gateways/api/banese.ts`
- `supabase/functions/gateways/api/banese-reconciliation-persistence.ts`
- `supabase/functions/gateways/api/banese-reviewed-settlement.ts`
- `supabase/functions/gateways/api/banese-reviewed-settlement.test.ts`
- `supabase/migrations/20261227154908_banese_imported_payment_review.sql`
- `supabase/migrations/20261227154917_banese_financial_reviews.sql`
- `supabase/tests/banese_financial_reviews.isolated.test.mjs`
- `supabase/tests/banese_technical_settlement_variance.isolated.test.mjs`
- `supabase/functions/banese-reconciliation-worker/ead-ambiguous-recovery.test.ts`
- `supabase/functions/banese-reconciliation-worker/handler.ts`
- `supabase/migrations/20261227155812_banese_recorded_review_accounting.sql`
- `supabase/tests/banese_recorded_review_accounting.isolated.test.mjs`
