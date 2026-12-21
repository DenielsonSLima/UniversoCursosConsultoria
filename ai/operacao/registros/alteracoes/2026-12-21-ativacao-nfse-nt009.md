# Ativação da NT009 na NFS-e Nacional

Versão 4.8.408 · 21/12/2026

## Escopo e aceite

Após a [entrega de compatibilidade](./2026-12-20-publicacao-nfse-nt009.md), o responsável solicitou a ativação da 1.02 em produção e reservou para si a primeira emissão. A mudança se limita à preparação de novas declarações na função `nfse-national-individual`, inclusive pelo fluxo da fila. O [Portal Nacional](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual) relaciona a NT009 ao serviço v2.

A opção de servidor `NFSE_PRODUCTION_LAYOUT` tem precedência. Se ausente, uma DPS nova passa a usar 1.02. Um valor inválido continua impedindo a emissão. O servidor exige suporte do banco e verifica o contrato da Sefin pelo certificado A1 antes de transmitir. A ausência de versão no histórico continua indicando 1.01. Consultas, eventos e reconciliação respeitam o documento original.

## Verificações e limites

- Os dois testes que reproduziam a seleção antiga passaram após o ajuste. Os 181 testes fiscais sem rede e os três testes do canal de comunicação passaram. A simulação cobriu assinatura, resposta perdida, consulta sem repetir o envio e cancelamento. Tipagem validada na fonte e no pacote efetivo.
- Antes da ativação, 63 notas autorizadas e nenhuma prévia válida em produção. Banco, credenciais, modelos, enquadramento fiscal e serviço de transporte permanecem inalterados.
- A validação autenticada do painel, a resposta real da Sefin v2 e a autorização da primeira nota aguardam o teste do gestor. Não emitir documentos fictícios. Se a resposta for incerta, consultar a mesma DPS antes de qualquer nova tentativa.
- Para recuar, definir 1.01 na configuração de novas emissões ou restaurar o pacote anterior. Manter os leitores dos dois leiautes e as operações existentes.

## Manifesto explícito

Total: 10 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-21-ativacao-nfse-nt009.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-21-versao-4-8-335.md`
- `internal/versioning/system-version.json`
- `supabase/functions/nfse-national-individual/runtime-contract-cache.test.ts`
- `supabase/functions/nfse-national-individual/runtime-nt009-offline.test.ts`
- `supabase/functions/nfse-national-individual/runtime.test.ts`
- `supabase/functions/nfse-national-individual/runtime.ts`
