# NFS-e Nacional da Universo · NT009

Revisão de 17/12/2026. Implementação e testes locais concluídos para o fluxo regular de ensino 080201 já atendido pela Universo. A versão 1.02 está desativada por padrão. Nenhum dado, certificado, modelo ou serviço de produção foi acessado ou alterado. A pesquisa usou documentos públicos do governo, sem navegador.

A publicação posterior está registrada em [entrega de 20/12](./2026-12-20-publicacao-nfse-nt009.md). As evidências e pendências abaixo descrevem a etapa local. Os nomes das migrations no manifesto refletem as versões do banco.

## 1. Regras e diagnóstico

Três agentes dividiram a verificação entre regras e interface, XML e assinatura, transporte e ciclo da nota. A comparação usa os fontes locais disponíveis. O histórico local incompleto impede atribuir mudanças anteriores a uma pessoa ou atestar o estado publicado.

- A [Sefin anunciou em 08/12](https://www.gov.br/nfse/pt-br/noticias/releases-1-2-e-3-em-producao) que a versão 1.02 usa exclusivamente `/v2`. A versão 1.01 permanece em `/SefinNacional` durante a transição. A data de desligamento será divulgada separadamente.
- A [NT009 v1.02](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc/nt-009-se-cgnfse-v1-02.pdf) e a [documentação de produção](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual) mudam a posição de campos e o formato da chave. Duas DPS sintéticas antigas, uma com IBS/CBS e outra sem, falharam no XSD 1.02 ao trocar só a versão. O primeiro erro surgiu em `cLocEmi`, antes de `finNFSe`. O transporte anterior só conhecia a rota 1.01 e a leitura da chave exigia 50 dígitos.
- O [cronograma atualizado em 16/12](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/atualizacoes-e-implantacoes/cronograma-das-releases-da-nota-tecnica-009) mantém a entrega 4 do Simples Nacional em desenvolvimento, prevista para 24/12/2026. Conferir novamente os artefatos antes da ativação. O [comunicado de transição](https://www.gov.br/nfse/pt-br/noticias/releases-1-2-e-3-da-nota-tecnica-009-entram-em-producao-em-07-de-dezembro/) recomenda adequação até 01/01/2027.
- Para as operações gerais do Simples sujeitas ao ISS, a leitura aplicada ao serviço 080201 é 01/01/2027, conforme o [Ato Conjunto 7/2026 explicado pelo CGNFS-e](https://www.gov.br/nfse/pt-br/noticias/cgnfs-e-informa-ato-conjunto-rfb-cgibs-no-7-2026-atualiza-o-cronograma-de-obrigatoriedade-de-emissao-da-nfs-e-para-ibs-e-cbs/). Na preparação de novas DPS desse perfil, competências a partir dessa data exigem revisão do modelo com IBS/CBS. Não se atribuem CST, redução ou classificação automaticamente.

## 2. Mudanças locais

| Frente | Comportamento implementado |
| --- | --- |
| Declaração | A 1.02 leva `finNFSe` e `indDest` para `infDPS`. CST e classificação ficam em `IBSCBS/valores/trib`. Validação por competência, classificação, indicador e endereço. O ajuste da série da 1.01 permanece restrito à versão antiga. |
| Modelos | Os 28 indicadores elegíveis do Anexo VII ficam disponíveis. Os cinco retirados continuam identificáveis nos modelos antigos, com substituição manual. O painel permite confirmar o tomador como destinatário mesmo sem IBS/CBS. Sem confirmação, a preparação 1.02 para antes de assinar. Modelos históricos podem continuar sem essa informação. |
| Envio | A Edge seleciona a versão só para novas preparações, e o canal privado autentica esse valor. As URLs são fixas. O contrato de emissão e o de eventos são avaliados por versão, certificado e contexto. Um banco sem suporte confirmado bloqueia novas declarações 1.02. |
| Retorno | A autorização exige identidade, ambiente, versão, número, chave, conteúdo da DPS e XML correspondentes. E0014 identificado recupera o documento por consulta. Resposta incerta mantém a mesma operação pendente, sem novo envio. |
| Continuidade | A consulta, a conciliação e o cancelamento seguem a versão gravada, mesmo com chave numérica 1.02. Operações antigas sem versão usam 1.01. O estado de saúde segue a referência consultada. |
| Persistência e leitura | Três migrations locais ajustam chaves, importação, provas, permissões internas, modelos e catálogo. Lista, exportações, relatórios, XML, QR e DANFSe preservam as letras nas posições da chave definidas pelo XSD. |

O escopo mantém o CNPJ numérico da emitente, o tomador nacional que recebe o serviço, o fluxo regular dos alunos e serviços e o caso municipal já suportado. Não habilita novos tipos de nota, retenções, participantes ou regimes. A validação de uma referência de substituição no compositor não libera emissão por substituição. A conferência estrutural da assinatura no retorno não comprova a cadeia de confiança da Sefin.

### Evidência fiscal

- [XSD 1.02 de 08/12](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/esquemas-xsd-v1.02-20261208.zip) com SHA-256 `1674752917cda3f7d7ba318c4550e2dd9a1c5af93009680f24f42616db4529e3`. Os oito arquivos usados conferem byte a byte com o ZIP.
- [Anexo I de 10/12](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/anexo-i-sefin-adn-dps-nfse-snnfse-v1-02-20261210.xlsx) com SHA-256 `8cfdca673129cba16ec570a6cc87a13251b367f14947f7e6c11e6f82ca068f6a`.
- [Anexo VII v1.03.00](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc/anexovii-indop_ibscbs_v1-03-00-nt009.xlsx) com SHA-256 `95f30a44ee94adeea57fb92f3a0337b1e62fdc106f393e73894087889be9e5aa`. Conferir no modelo se o serviço é presencial no estabelecimento, presencial em outro local ou de outra natureza. A descrição do curso, sozinha, não determina o indicador.
- A [FAQ 15.3](https://www.gov.br/nfse/pt-br/perguntas-frequentes) condiciona `gIBSCBS` ao indicador de tributação. A regra E0960 não aparece no Anexo I consultado. Quando exigido e sem detalhes adicionais, o sistema envia `<gIBSCBS/>` conforme o XSD, sem inventar valores. A aceitação fiscal dessa combinação precisa de confirmação.

## 3. Evidências dos testes

- 181 testes Deno passaram com a rede negada, incluindo as duas versões, os XSD, assinaturas com certificado descartável, erros de identidade, E0014, respostas ausentes, conciliação e cancelamento. A tipagem das três Edge Functions passou com as dependências em cache e o arquivo de versões travado.
- 155 testes de contratos, formulário em memória, lote, XML, DANFSe e relatório passaram. Os 31 arquivos TS/TSX alterados passaram na tipagem. O PDF sintético foi conferido por extração e renderização. O PDF.js avisou sobre o caminho de fontes padrão nos relatórios, sem falha de teste.
- Três testes do canal privado e um teste integrado de banco PGlite 0.5.16 em memória passaram. O banco executou as três migrations sobre estruturas sintéticas, testou preparação, reserva única do envio, gravação, recuperação e cancelamento, além de rejeitar divergências de XML e versão.
- O gerador do catálogo reproduziu 338 serviços, 917 NBS descritas e 28 indicadores atuais. Quatro declarações 1.02, com e sem assinatura e IBS/CBS, passaram em verificação independente com `xmllint --nonet`.

### Como repetir o teste integrado sem emissão

Na raiz do projeto, com Deno, OpenSSL e dependências em cache, executar o comando abaixo. O teste usa transporte em memória, certificado descartável e rede desabilitada. O resultado esperado é um teste aprovado. A perda de resposta é proposital. O teste exige uma única tentativa de envio, recuperação por consultas e cancelamento simulado na versão original após o retorno da configuração à 1.01.

```sh
deno test --cached-only --frozen --config supabase/functions/nfse-national-individual/deno.json --deny-net --allow-read=/tmp --allow-write=/tmp --allow-run=openssl supabase/functions/nfse-national-individual/runtime-nt009-offline.test.ts
```

A interface local comum pode continuar apontando para serviços reais. Esta simulação isolada não habilita um modo de testes no painel. Não usar o botão de emissão para experimentar dados sintéticos.

## 4. Etapas pendentes para uma publicação autorizada

1. Revalidar as mudanças do Simples e a documentação vigente. Conferir o modelo aprovado e a relação tomador/destinatário. Confirmar código, NBS, indicador, CST, classificação, competência, local e endereço sem reclassificar modelos em massa.
2. Comparar as definições das funções e restrições do banco remoto com a base das migrations. Aplicar somente após autorização, na sequência 230000, 230001 e 230002. Publicar o canal, o consumidor de conciliação, a verificação de saúde, o emissor e a interface com suporte às duas versões, mantendo 1.01 inicialmente.
3. Confirmar via certificado A1 e mTLS a especificação vigente da rota v2, o perfil de assinatura e o formato do retorno de eventos. A configuração de servidor `NFSE_PRODUCTION_LAYOUT=1.02` afeta novas preparações. Falta de versão preserva 1.01 e valores inválidos bloqueiam o envio. O navegador não escolhe a rota.
4. Somente em operação real autorizada, acompanhar uma única prestação efetivamente devida. Conferir XML, chave, número, DANFSe, valores, registro e situação antes de liberar lotes. Em caso de incerteza, consultar a mesma DPS sem reenviar. Cancelar somente por motivo fiscal real.
5. Para voltar, restaurar a seleção 1.01 para novas preparações e manter os leitores e rotas das duas versões. Não apagar provas, reescrever operações ou desfazer o suporte às chaves 1.02.

A validação autenticada do painel, a aceitação do XML pela Sefin e a publicação seguem pendentes. Nenhum envio fiscal nem cancelamento real ocorreu neste lote.

## Manifesto explícito

Total: 85 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-17-nfse-nacional-nt009.md`
- `internal/integracoes/nfse-production-relay/contract.js`
- `internal/integracoes/nfse-production-relay/relay.test.mjs`
- `internal/integracoes/nfse-production-relay/transport.js`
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
- `supabase/tests/nfse_nt009.isolated.test.mjs`
