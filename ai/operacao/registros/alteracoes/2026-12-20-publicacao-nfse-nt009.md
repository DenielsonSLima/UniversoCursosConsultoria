# Publicação da NFS-e Nacional · NT009

Versão 4.8.407 · 20/12/2026

## Escopo

Publicar a compatibilidade com 1.01 e 1.02 descrita na [etapa local](./2026-12-17-nfse-nacional-nt009.md). O seletor de novas emissões continua com padrão 1.01. Não houve troca de segredo, certificado, numeração, modelo, dados tributários ou classificação. O servidor escolhe o leiaute e preserva a versão original nas consultas e nos eventos. Em resposta incerta, reconciliar a mesma DPS antes de considerar qualquer reenvio.

## Verificações

- Três revisões cobriram emissão e transporte, banco e autorização, interface e regras fiscais. A [documentação de produção](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual) mantém as versões paralelas. O [cronograma da NT009](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/atualizacoes-e-implantacoes/cronograma-das-releases-da-nota-tecnica-009) ainda descreve a entrega 4 do Simples como em desenvolvimento.
- 181 testes Deno sem rede fiscal, 355 testes de contratos e acesso, 24 de interface e documentos, três do canal privado e um de banco isolado passaram. Tipagem do portal e dos pacotes efetivos das três funções e build local aprovados. O PDF.js avisou sobre a configuração do caminho das fontes padrão.
- A prévia transacional foi revertida antes da aplicação. Banco conferido nas versões 20261220221319, 20261220221328 e 20261220221334. Catálogo com 28 indicadores da nova versão, funções internas protegidas e cinco modelos ativos preservados. As 62 autorizações nativas existentes passaram na conferência de identidade da operação e do XML. A leitura da nota importada preservou a chave. A validação estrutural não atesta a cadeia de confiança do certificado.
- Canal privado na branch dedicada `fiscal-relay-stable`, revisão `e5ce86ce53a9`, pronto no alias já autorizado. Apenas os três arquivos de transporte e teste do manifesto foram atualizados nessa branch. O portal e a fonte canônica do canal seguem juntos na principal.
- Conferidas por leitura as funções de conciliação v4, saúde v3 e emissão individual v36, com autenticação preservada. Nenhuma transmissão, emissão ou anulação de nota real. Não foi usado navegador para esta entrega.
- A regressão do catálogo compara os 26 indicadores anteriores com a referência da versão de novembro. Em banco isolado, a atualização confere os 28 indicadores atuais e a retenção de cinco históricos. Os oito testes das duas etapas passaram.

## Limites e ativação

A seleção geral de 1.02 continua pendente de confirmação do contrato v2 por A1/mTLS, inclusive eventos, e da primeira operação fiscal legítima autorizada. A validação autenticada do painel também está pendente. Os cinco modelos ativos do serviço 080201 possuem IBS/CBS, destinatário confirmado e CST 000 ou 200. A conferência cadastral não substitui revisão contábil. A fila continua restrita ao perfil atual e não atende aos CSTs 400, 410 e 820 sem indicador de operação. A entrega específica do Simples da Release 4 não está incluída. Não extrapolar regras para novos regimes. Manter os leitores das duas versões ao reverter a seleção.

## Manifesto explícito

Total: 90 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-17-nfse-nacional-nt009.md`
- `ai/operacao/registros/alteracoes/2026-12-20-publicacao-nfse-nt009.md`
- `internal/integracoes/nfse-production-relay/contract.js`
- `internal/integracoes/nfse-production-relay/relay.test.mjs`
- `internal/integracoes/nfse-production-relay/transport.js`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-20-versao-4-8-334.md`
- `internal/versioning/system-version.json`
- `modules/gestor/emissor-nfse/components/NfseDocumentsList.tsx`
- `modules/gestor/emissor-nfse/emissao/NfseBatchEmissionModal.tsx`
- `modules/gestor/emissor-nfse/emissao/nfse-operation.contract.ts`
- `modules/gestor/emissor-nfse/emitidas/EmitidasNfseTab.tsx`
- `modules/gestor/emissor-nfse/emitidas/NfseIssuedList.interaction.test.mjs`
- `modules/gestor/emissor-nfse/emitidas/NfseIssuedRows.tsx`
- `modules/gestor/emissor-nfse/emitidas/exportacao/nfse-issued-export.service-core.ts`
- `modules/gestor/emissor-nfse/emitidas/nfse-download.core.ts`
- `modules/gestor/emissor-nfse/individual/nfse-individual.contract.test.ts`
- `modules/gestor/emissor-nfse/individual/nfse-individual.contract.ts`
- `modules/gestor/emissor-nfse/modelos/NfseFiscalCodeField.interaction.test.mjs`
- `modules/gestor/emissor-nfse/modelos/NfseFiscalCodeField.tsx`
- `modules/gestor/emissor-nfse/modelos/NfseModelForm.interaction.test.mjs`
- `modules/gestor/emissor-nfse/modelos/NfseModelPeopleFields.tsx`
- `modules/gestor/emissor-nfse/modelos/NfseModelServiceFields.tsx`
- `modules/gestor/emissor-nfse/modelos/additional/nfse-preset-review.domains.ts`
- `modules/gestor/emissor-nfse/modelos/catalogos/generate_catalogs.py`
- `modules/gestor/emissor-nfse/modelos/catalogos/generated/nfse-fiscal-catalogs.json`
- `modules/gestor/emissor-nfse/modelos/catalogos/nfse-fiscal-catalogs.test.ts`
- `modules/gestor/emissor-nfse/modelos/catalogos/nfse-fiscal-catalogs.types.ts`
- `modules/gestor/emissor-nfse/modelos/nfse-model-options-form.ts`
- `modules/gestor/emissor-nfse/modelos/queries/nfse-fiscal-catalogs.keys.ts`
- `modules/gestor/emissor-nfse/modelos/services/nfse-model-additional.schema.ts`
- `modules/gestor/emissor-nfse/modelos/services/nfse-model-people-options.ts`
- `modules/gestor/emissor-nfse/modelos/services/nfse-model-people-v2.test.ts`
- `modules/gestor/emissor-nfse/services/nfse-access-key.test.ts`
- `modules/gestor/emissor-nfse/services/nfse-access-key.ts`
- `modules/gestor/emissor-nfse/visualizador/danfse.pdf-parties.ts`
- `modules/gestor/emissor-nfse/visualizador/danfse.pdf-taxes.ts`
- `modules/gestor/emissor-nfse/visualizador/danfse.pdf.test.mjs`
- `modules/gestor/emissor-nfse/visualizador/danfse.pdf.ts`
- `modules/gestor/emissor-nfse/visualizador/danfse.projection.ts`
- `modules/gestor/emissor-nfse/visualizador/danfse.types.ts`
- `modules/gestor/emissor-nfse/visualizador/danfse.xml.test.ts`
- `modules/gestor/emissor-nfse/visualizador/danfse.xml.ts`
- `modules/gestor/emissor-nfse/visualizador/services/nfse-issued-xml.service-core.ts`
- `modules/gestor/relatorios/nfse/nfse-accounting.types.ts`
- `supabase/functions/_shared/nfse-national/cancellation-policy.ts`
- `supabase/functions/_shared/nfse-national/dps-nt009.test.ts`
- `supabase/functions/_shared/nfse-national/dps-nt009.ts`
- `supabase/functions/_shared/nfse-national/dps.ts`
- `supabase/functions/_shared/nfse-national/dps.types.ts`
- `supabase/functions/_shared/nfse-national/events.ts`
- `supabase/functions/_shared/nfse-national/layout.ts`
- `supabase/functions/_shared/nfse-national/pilot-fixtures.ts`
- `supabase/functions/_shared/nfse-national/pilot-response.ts`
- `supabase/functions/_shared/nfse-national/production-cancellation.ts`
- `supabase/functions/_shared/nfse-national/production-event-response.ts`
- `supabase/functions/_shared/nfse-national/production-json-identity.ts`
- `supabase/functions/_shared/nfse-national/production-live-contract.test.ts`
- `supabase/functions/_shared/nfse-national/production-live-contract.ts`
- `supabase/functions/_shared/nfse-national/production-nt009.test.ts`
- `supabase/functions/_shared/nfse-national/production-relay.test.ts`
- `supabase/functions/_shared/nfse-national/production-relay.ts`
- `supabase/functions/_shared/nfse-national/production-schema.ts`
- `supabase/functions/_shared/nfse-national/production.test-fixtures.ts`
- `supabase/functions/_shared/nfse-national/production.ts`
- `supabase/functions/_shared/nfse-national/production.types.ts`
- `supabase/functions/_shared/nfse-national/schema-runtime.ts`
- `supabase/functions/_shared/nfse-national/schemas/generate-production-102-bundle.mjs`
- `supabase/functions/_shared/nfse-national/schemas/production-102.generated.ts`
- `supabase/functions/_shared/nfse-national/signature.ts`
- `supabase/functions/_shared/nfse-national/xml.ts`
- `supabase/functions/nfse-national-health/health.test.ts`
- `supabase/functions/nfse-national-health/index.ts`
- `supabase/functions/nfse-national-health/probe.ts`
- `supabase/functions/nfse-national-individual/adapter.ts`
- `supabase/functions/nfse-national-individual/handler.ts`
- `supabase/functions/nfse-national-individual/index.ts`
- `supabase/functions/nfse-national-individual/runtime-contract-cache.test.ts`
- `supabase/functions/nfse-national-individual/runtime-nt009-offline.test.ts`
- `supabase/functions/nfse-national-individual/runtime.ts`
- `supabase/functions/nfse-reconciliation-worker/executor.ts`
- `supabase/functions/nfse-reconciliation-worker/read-only-transport.test.ts`
- `supabase/functions/nfse-reconciliation-worker/read-only-transport.ts`
- `supabase/migrations/20261220221319_nfse_nt009_keys.sql`
- `supabase/migrations/20261220221328_nfse_nt009_operation_proof.sql`
- `supabase/migrations/20261220221334_nfse_nt009_operation_catalog.sql`
- `supabase/tests/nfse_model_complete_catalog.isolated.test.mjs`
- `supabase/tests/nfse_nt009.isolated.test.mjs`
