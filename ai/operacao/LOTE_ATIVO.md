# Lote ativo

## Lote: 2026-11-29-checkout-mercado-pago-orders

Objetivo: publicar o checkout de cartão e seus controles por curso e turma, com as rotas reais desativadas.
Status: publicação em produção autorizada.
Manifesto explícito: `ai/operacao/registros/alteracoes/2026-11-29-checkout-mercado-pago-orders.md`.
Aceite: regras de Integrações Bancárias respeitadas, limite de parcelamento no checkout, alternativas Pix e boleto preservadas e nenhuma cobrança real de cartão habilitada.
Base remota: 4.8.378, commit 1ba66159896d2419aef53f240dd12810aca2b781.
Validação: contratos de checkout, testes de interação e SQL sintético, build de prévia e conferência das rotas em produção.
