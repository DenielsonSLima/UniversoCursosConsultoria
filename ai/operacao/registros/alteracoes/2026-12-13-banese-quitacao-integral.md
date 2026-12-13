# Quitação integral de mensalidades técnicas Banese

O financeiro autorizou reconhecer diferenças de até R$ 0,30, inclusive, em relação ao valor contratual calculado para a data efetiva de pagamento. A rotina aplica a margem às parcelas técnicas de emissão própria. Compara as duas respostas bancárias com a mesma parcela, confirma que o banco exige quitação integral, exige um único efetivado e protege o principal líquido de desconto. A gravação exige título aberto, transação única e reserva vigente da fila.

A baixa grava o valor e a data oficiais e guarda a decisão automática no recebível e na transação. O Caixa conserva a composição como não discriminada. Pagamento com identidade conflitante ou parcial, duplicidade, estorno e valores fora dos limites seguem para conferência. Um importado com situação pendente, lista vazia e documento divergente continua em consulta periódica sem autorizar lembrete.

## Validação

Na consulta bancária de produção, a prévia de leitura reconheceu as quatro parcelas próprias historicamente revisadas. Uma parcela importada liquidada apresentou diferença no número de documento informado nas duas respostas. A prévia identifica o campo divergente e preserva o pagamento histórico. A conferência de títulos abertos confirmou que esse campo também pode divergir em registros importados.

Os testes exercitam as fronteiras em centavos, o desconto, o piso líquido, o vínculo com o título, a fila de importados, a prova de integralidade e a conferência do Caixa. No PostgreSQL, a política é testada com o papel usado em produção, inclusive repetição, concorrência, permissões e registro de motivos. A rotina de conferência usa apenas consultas aos títulos existentes.

No Supabase, a migration 20261213102138 está registrada. Somente o serviço tem permissão entre os papéis da aplicação. A versão 126 do reconciliador está ativa e os 113 arquivos publicados foram conferidos. Os 55 testes do fluxo integrado e quatro suítes PostgreSQL passaram. Na carteira consultada havia 467 parcelas abertas de emissão própria e 157 importadas. Nenhuma aguardava baixa com pagamento efetivado já registrado. O teste em históricos não gerou lançamentos.

## Manifesto explícito

Total: 26 arquivos

- `supabase/functions/banese-reconciliation-worker/handler.ts`
- `supabase/functions/banese-reconciliation-worker/queued-payment-observation.ts`
- `supabase/functions/banese-reconciliation-worker/technical-settlement-variance.ts`
- `supabase/functions/banese-reconciliation-worker/technical-settlement-variance.test.ts`
- `supabase/functions/banese-reconciliation-worker/diagnostic.ts`
- `supabase/functions/banese-reconciliation-worker/diagnostic.test.ts`
- `supabase/functions/banese-reconciliation-worker/error-classification.ts`
- `supabase/functions/banese-reconciliation-worker/error-classification.test.ts`
- `supabase/functions/banese-reconciliation-worker/reviewed-payment.ts`
- `supabase/functions/banese-reconciliation-worker/reviewed-payment.test.ts`
- `supabase/functions/banese/core/adapter/boleto-query.ts`
- `supabase/functions/banese/core/adapter/boleto-settlement-evidence.ts`
- `supabase/functions/banese/core/adapter/boleto-settlement-evidence.test.ts`
- `supabase/functions/gateways/api/banese.ts`
- `supabase/functions/gateways/api/banese-reconciliation-persistence.ts`
- `supabase/tests/banese_payment_observations.isolated.test.mjs`
- `supabase/tests/banese_technical_settlement_variance.isolated.test.mjs`
- `supabase/migrations/20261213102138_banese_technical_settlement_variance.sql`
- `.github/workflows/student-banese-finance.yml`
- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-13-banese-quitacao-integral.md`
- `ai/operacao/rag/index.json`
- `internal/versioning/system-version.json`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-13-versao-4-8-351.md`
