# Lote ativo

## Lote: 2026-11-29-certificados-ead-formatacao-cpf

Objetivo: padronizar a exibição do CPF na lista de certificados da Secretaria.
Status: publicação em produção autorizada para a versão 4.8.380.
Manifesto explícito: `ai/operacao/registros/alteracoes/2026-11-29-certificados-ead-formatacao-cpf.md`.
Aceite: CPFs com 11 dígitos aparecem como 000.000.000-00 tanto quando chegam só com dígitos quanto quando já vêm formatados, preservando zeros à esquerda.
Base remota: 4.8.379, commit 5225f6dc81f5dd180bb8ac3aa8fabba845e4483f.
Validação: A tabela foi exercitada com dados sintéticos em Finalizados e Pendentes, cobrindo CPF só com dígitos, zero inicial e CPF já formatado. A automação do Safari ficou indisponível para conferir o fluxo autenticado em produção.
