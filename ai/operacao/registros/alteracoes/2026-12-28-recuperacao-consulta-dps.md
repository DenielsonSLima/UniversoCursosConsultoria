# Recuperação da consulta DPS NT009

Versão 4.8.412 · 28/12/2026

## Incidente e correção

As revisões 4.8.409 e 4.8.410 de 27/12 para calendário IBS/CBS e prévia/assinatura não foram revertidas. Os registros de produção indicaram 62 DPS autorizadas no leiaute 1.01 e as quatro primeiras DPS assinadas em 1.02 em 28/12 aguardando confirmação. O retorno HTTP 400 surgiu na consulta preventiva do identificador, não na validação fiscal local. A [documentação oficial](https://www.gov.br/nfse/pt-br/noticias/releases-1-2-e-3-em-producao/) confirma coexistência dos endpoints. O [relato técnico da biblioteca open-nfse](https://github.com/fm-s/open-nfse/blob/main/CHANGELOG.md) descreve a consulta com 42 caracteres, sem o prefixo do ID XML. O relay continua autenticando o comando de 45 caracteres e remove o prefixo somente na consulta GET do endpoint 1.02. Nenhum outro endereço, POST, assinatura ou versão mudou.

## Validação e implantação

- Três testes reais de contrato do relay em Node, além de teste focado da filtragem de status/códigos e recusa de POST no worker. Diagnóstico sem identificador da DPS, XML, certificado ou dados pessoais.
- Worker v5 publicado. Relay estável commit ce280a9289e299cee92c69fe5cce9cf3db8da751, Vercel READY no alias fixado já autorizado.
- As quatro consultas mudaram de HTTP 400 para HTTP 404; nova conferência individual em produção às 10h15–10h17 de Sergipe confirmou os quatro 404. A migration aplicada preserva histórico, impede exclusão de declarações recuperadas enquanto abertas e rearma o worker quando o gestor autoriza uma nova tentativa.
- Ensaio isolado em PGlite confirmou a proteção, a preservação do XML, a reativação do job e o isolamento de outras operações. Transação administrativa limitada às quatro operações auditadas retornou-as a PREVIEWED após comparar evidência, estado, reserva e hash do XML. Quatro hashes originais e reservas confirmados; nenhuma nota emitida pelo assistente. A primeira autorização real pelo gestor ainda deve ser confirmada.
- Recuo técnico: reverter o relay estável preservando as DPS e o histórico. Não apagar a migration aplicada nem os registros de recuperação.

## Manifesto explícito

Total: 12 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/rag/index.json`
- `ai/operacao/registros/alteracoes/2026-12-28-recuperacao-consulta-dps.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-28-versao-4-8-340.md`
- `internal/versioning/system-version.json`
- `internal/integracoes/nfse-production-relay/transport.js`
- `internal/integracoes/nfse-production-relay/relay.test.mjs`
- `supabase/functions/nfse-reconciliation-worker/read-only-transport.ts`
- `supabase/migrations/20261228131853_nfse_dps_recovery_releases.sql`
- `supabase/tests/nfse_dps_recovery_releases.isolated.test.mjs`
