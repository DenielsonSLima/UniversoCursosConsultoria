# Lote ativo

## Lote: 2026-11-30-diario-frequencia-rolagem-unica

Objetivo: remover a rolagem vertical interna da lista de alunos em Frequência.
Status: publicação em produção autorizada para a versão 4.8.381.
Manifesto explícito: `ai/operacao/registros/alteracoes/2026-11-30-diario-frequencia-rolagem-unica.md`.
Aceite: uma única rolagem vertical no Gestor, sem cortar alunos, mantendo rolagem horizontal das datas e edição de presença.
Base remota: 4.8.380, commit 61d0b251c2c6bbbfc758b1ad744010d8853f76c7.
Validação: componente real no Chromium com dados sintéticos; conferência autenticada do portal não realizada.

## Lote: 2026-12-02-checkout-ead-bolepix

Objetivo: liberar o BolePix de EAD quando só a consulta de cartão desativado falhar.
Status: validado localmente; preview e validação autenticada pendentes.
Manifesto explícito: `ai/operacao/registros/alteracoes/2026-12-02-checkout-ead-bolepix.md`.
Aceite: opção bancária disponível sem consulta de cartão; preservar tentativas conhecidas e o fluxo Técnico.
Base remota: 4.8.381, commit 0b033190072dcbd7a5b2d208c794c555a75634e7.
