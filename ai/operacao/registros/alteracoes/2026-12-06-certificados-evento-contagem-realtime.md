# Totais de certificados nos eventos de extensão

O resumo distingue o total de certificados emitidos dos que permanecem ativos. Revogação, cancelamento e mudança no vínculo de emissão geram sinal para o resumo da turma correspondente. O evento do Realtime leva os identificadores da turma e do polo.

A migração `20261206114824_curso_livre_evento_certificados.sql` preserva o campo da versão anterior e acrescenta os dois totais. A leitura de produção após a migração confirmou 65 emitidos, 65 ativos, 65 códigos consultáveis e o mesmo conteúdo dos registros de emissão.

O teste de navegador local simulou uma revogação em 360 e 1280 px. O painel manteve 65 emitidos, atualizou para 64 ativos e fez uma consulta do resumo, exercitando o Realtime e o TanStack Query com dados fictícios.

## Manifesto explícito

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-06-certificados-evento-contagem-realtime.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4-8-319.md`
- `internal/versioning/system-version.json`
- `modules/gestor/gestao/hooks/gestao-realtime-retention.test.mjs`
- `modules/gestor/gestao/hooks/useGestaoRealtime.ts`
- `modules/gestor/gestao/hooks/useTurmaPresencialRealtime.ts`
- `modules/gestor/gestao/livres/detalhes/evento/TurmaLivreEvento.tsx`
- `modules/gestor/gestao/livres/detalhes/evento/livre-evento.realtime.ts`
- `modules/gestor/gestao/livres/detalhes/evento/livre-evento.service.ts`
- `modules/gestor/gestao/livres/detalhes/evento/livre-evento.test.mjs`
- `modules/gestor/gestao/tecnicos/detalhes/academic-lifecycle.keys.ts`
- `supabase/migrations/20261206114824_curso_livre_evento_certificados.sql`
- `supabase/tests/curso_livre_evento_extensao.isolated.test.mjs`

Total: 16 arquivos.
