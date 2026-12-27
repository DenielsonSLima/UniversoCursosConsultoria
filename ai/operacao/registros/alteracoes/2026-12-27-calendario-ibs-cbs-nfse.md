# Calendário de IBS e CBS na NFS-e Nacional

Versão 4.8.409 · 27/12/2026

## Escopo e aceite

O [cronograma da Receita Federal](https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/reforma-tributaria-do-consumo/orientacoes-da-reforma-tributaria/cronograma) e o [comunicado conjunto de 24/12](https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2026/dezembro/comunicado-conjunto-receita-federal-do-brasil-2013-rfb-e-comite-gestor-do-ibs-2013-cgibs) orientam o destaque de IBS e CBS. O emissor usa a competência fiscal validada da prestação. Para o perfil ME/EPP atendido no serviço 080201, a opção pelo regime regular exige o grupo a partir de 01/01/2027. Dentro do Simples, a exigência começa em 01/03/2027. O momento da transmissão não muda a competência.

O gestor confirma a opção com a contabilidade em Configurações → NFS-e Portal Contribuinte → unidade → Produção → Parâmetros da unidade. A escolha é independente da apuração do ISS e da configuração de homologação. Sem escolha, um modelo sem o grupo exige confirmação em janeiro e fevereiro. A partir de março, exige o grupo em ambos os regimes. Modelos que já o declaram conservam os dados e as validações fiscais.

A regra é aplicada ao preparar e assinar. A fila impede um vínculo inválido antes de consumir numeração. Uma nova revisão solicitada pelo gestor pode atualizar o regime de uma prévia sem DPS desde que os demais fatos fiscais estejam preservados. A identificação original e as revisões permanecem auditáveis. A mudança não agenda transmissões, não modifica notas e não implementa campos da [Release 4](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/atualizacoes-e-implantacoes/cronograma-das-releases-da-nota-tecnica-009).

## Validação e implantação

- Revisão em três frentes, cobrindo o calendário oficial, a configuração pelo gestor e a integridade da fila.
- 185 testes sem rede do emissor, 58 de banco isolado e 67 de interface, contratos e lote. Simulação dos quatro perfis dos cinco modelos ativos com XML 1.02 e XSD nas viradas de ano e de março. Tipagem e build aprovados.
- Migrations aplicadas na ordem do manifesto, com conteúdo conferido no histórico do banco. Função `nfse-national-individual` v38 ativa com JWT e 43 arquivos de execução conferidos. O portal deve ser publicado após a validação do PR.
- Conferência em transação de leitura no banco de produção com seis casos sintéticos de competência e recusa de chamadas sem autorização. Permaneceram 63 notas autorizadas, zero envios pendentes e quatro configurações de produção sem opção atribuída. Os cinco modelos ativos já incluem IBS e CBS.
- Sem emissão, cancelamento ou teste autenticado pelo navegador. A aceitação da primeira nota real pela Sefin depende da operação do gestor. Em resposta incerta, consultar a mesma DPS.
- Recuo por restauração da interface e da função anterior, com bloqueio de novas assinaturas nas prévias revisadas até restabelecer a comparação de versão. Qualquer recuo no banco exige nova migration, preservando opções, documentos, histórico e auditoria.

## Manifesto explícito

Total: 30 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-27-calendario-ibs-cbs-nfse.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-27-versao-4-8-337.md`
- `internal/versioning/system-version.json`
- `modules/gestor/configuracoes/nfse-portal-contribuinte/components/NfseConfigurationForm.interaction.test.mjs`
- `modules/gestor/configuracoes/nfse-portal-contribuinte/components/NfseConfigurationForm.tsx`
- `modules/gestor/configuracoes/nfse-portal-contribuinte/components/NfseTaxRegimeFields.tsx`
- `modules/gestor/emissor-nfse/individual/nfse-calendar-messages.ts`
- `modules/gestor/emissor-nfse/individual/nfse-individual.contract.ts`
- `modules/gestor/emissor-nfse/individual/nfse-individual.errors.test.ts`
- `modules/gestor/emissor-nfse/individual/nfse-individual.errors.ts`
- `modules/gestor/emissor-nfse/services/configuration/configuration.contract.test.ts`
- `modules/gestor/emissor-nfse/services/configuration/configuration.service-core.ts`
- `modules/gestor/emissor-nfse/services/configuration/configuration.types.ts`
- `supabase/functions/_shared/nfse-national/ibs-cbs-calendar.ts`
- `supabase/functions/_shared/nfse-national/production-nt009.test.ts`
- `supabase/functions/nfse-national-individual/adapter-ibscbs.test.ts`
- `supabase/functions/nfse-national-individual/adapter.ts`
- `supabase/functions/nfse-national-individual/handler.test.ts`
- `supabase/functions/nfse-national-individual/handler.ts`
- `supabase/functions/nfse-national-individual/runtime.test.ts`
- `supabase/functions/nfse-national-individual/runtime.ts`
- `supabase/migrations/20261227122812_nfse_ibs_cbs_regime.sql`
- `supabase/migrations/20261227122819_nfse_ibs_cbs_calendar.sql`
- `supabase/migrations/20261227122822_nfse_ibs_cbs_unsigned_refresh.sql`
- `supabase/tests/nfse_ibs_cbs_calendar.isolated.test.mjs`
- `supabase/tests/nfse_ibs_cbs_regime.isolated.test.mjs`
- `supabase/tests/nfse_ibs_cbs_unsigned_refresh.isolated.test.mjs`
