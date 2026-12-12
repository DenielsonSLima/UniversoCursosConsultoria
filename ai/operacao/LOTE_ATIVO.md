# Lote ativo

## Lote: 2026-12-12-banese-conciliacao-pagamentos

Objetivo: detectar antecipações de mensalidades, encaminhar pagamentos oficiais com divergência e conferir a situação antes dos lembretes.
Status: banco e seis serviços publicados em produção. Onze pagamentos conciliados e conferidos no Caixa. Portal preparado para a versão 4.8.401.
Manifesto explícito: `ai/operacao/registros/alteracoes/2026-12-12-banese-conciliacao-pagamentos.md`.
Aceite: comparar as duas cadências sobre a mesma carteira, testar consulta estrita, baixa única, revisão, retentativa e lembretes. Em produção, conferir título e valor no Banese antes de qualquer baixa autorizada.
