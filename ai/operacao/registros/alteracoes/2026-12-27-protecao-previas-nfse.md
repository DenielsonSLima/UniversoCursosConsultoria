# Proteção das prévias de NFS-e

Versão 4.8.410 · 27/12/2026

## Objetivo e aceite

A revisão posterior ao [calendário de IBS e CBS](./2026-12-27-calendario-ibs-cbs-nfse.md) reproduziu quatro situações que exigiam proteção antes da emissão. O responsável autorizou a publicação após os testes.

- O modelo deve respeitar a opção pelo Simples, a apuração e o regime especial de ISS da unidade. O executor continua restrito ao perfil 3/1/0. O banco compara o modelo e os dados preparados, e o emissor recusa uma divergência antes de assinar.
- Salvar os mesmos valores preserva a versão. A requisição continua auditada e idempotente. Uma mudança real entre assinatura e primeiro envio aguarda o desfecho da operação assinada. O formulário sinaliza conflitos e invalida a consulta da unidade.
- O banco verifica prestação, competência e regra do modelo antes de reservar número ou vincular a origem. A fila de alunos mantém a referência de pagamento. Em Serviços, uma prestação passada requer uma regra compatível, sem ajuste silencioso de datas.
- A preparação retirada da fila fica bloqueada nas etapas de renovação, consulta para assinatura, persistência da assinatura e despacho. As verificações usam as mesmas travas e registros de remoção das duas origens. A consulta do histórico e a conciliação de envios anteriores permanecem disponíveis.

## Validação e implantação

Antes do ajuste, os testes reproduziram a divergência de perfil, o salvamento redundante e as falhas de vínculo e remoção. A validação final incluiu 186 testes do emissor sem rede, 68 de banco isolado e 68 de interface e contratos. A verificação de tipos, o lint do escopo e o build passaram. As simulações de calendário cobriram a entrada de janeiro e de março de 2027.

As quatro migrations foram verificadas contra o histórico de produção. A função `nfse-national-individual` v39 foi conferida com JWT e os 43 arquivos de execução. Os dados das 62 notas próprias passaram pela validação de perfil e competência. A guarda de origem recusou as 63 preparações removidas em transação encerrada com rollback. As contagens e configurações foram preservadas. A liberação do portal depende da aprovação das verificações do PR.

Não houve emissão real, cancelamento, mudança de enquadramento ou uso do navegador. A interação foi exercitada em DOM simulado. A conferência visual autenticada e a primeira autorização da Sefin no leiaute 1.02 seguem pendentes.

Em caso de falha, preservar os vínculos e suspender novas tentativas na operação afetada. Conferir o estado da mesma DPS antes de qualquer nova ação. Recuar a interface e a função de forma compatível e usar uma nova migration para ajustes no banco. Não alterar documentos assinados.

## Manifesto explícito

Total: 24 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-27-protecao-previas-nfse.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-27-versao-4-8-338.md`
- `internal/versioning/system-version.json`
- `modules/gestor/configuracoes/nfse-portal-contribuinte/components/NfseConfigurationForm.interaction.test.mjs`
- `modules/gestor/configuracoes/nfse-portal-contribuinte/components/NfseConfigurationForm.tsx`
- `modules/gestor/emissor-nfse/individual/nfse-calendar-messages.ts`
- `modules/gestor/emissor-nfse/individual/nfse-individual.errors.test.ts`
- `modules/gestor/emissor-nfse/services/configuration/configuration.service.ts`
- `modules/gestor/emissor-nfse/services/configuration/useNfseConfigurationMetadata.ts`
- `supabase/functions/nfse-national-individual/adapter-ibscbs.test.ts`
- `supabase/functions/nfse-national-individual/adapter.ts`
- `supabase/functions/nfse-national-individual/handler.ts`
- `supabase/functions/nfse-national-individual/runtime.test.ts`
- `supabase/functions/nfse-national-individual/runtime.ts`
- `supabase/migrations/20261227125635_nfse_configuration_review_safety.sql`
- `supabase/migrations/20261227125639_nfse_preflight_guards.sql`
- `supabase/migrations/20261227125643_nfse_queue_preflight.sql`
- `supabase/migrations/20261227125647_nfse_signature_preflight.sql`
- `supabase/tests/nfse_ibs_cbs_unsigned_refresh.isolated.test.mjs`
- `supabase/tests/nfse_preflight.fixture.mjs`
- `supabase/tests/nfse_preflight.isolated.test.mjs`
