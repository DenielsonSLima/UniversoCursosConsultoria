# Velho Chico Run como evento de extensão

O Portal de Gestão apresenta o evento encerrado nas abas Resumo, Participantes e Programação. A programação usa os dez encontros de quatro horas registrados na emissão do certificado. A lista mostra as conclusões administrativas registradas. O evento utiliza inscrições administrativas gratuitas, com classificação de encerramento autorizada.

A migração `20261206094403_curso_livre_evento_extensao.sql` instala a classificação, as guardas e a consulta por turma e polo. Ela deixa todos os registros no formato anterior até a operação específica do evento, que roda depois do deploy e verifica as 65 correspondências entre matrícula, evidência, certificado e código de validação. O registro do evento dispensa os controles de aula, diário, docente e cobrança.

Foram validados localmente o contrato do banco, as permissões, as abas das turmas regulares e as três áreas do evento em WebKit a 360 e 1280 px. O aceite em produção inclui a aba Finalizadas e a preservação dos dados de emissão.

## Manifesto explícito

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-06-velho-chico-run-evento-extensao.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4-8-318.md`
- `internal/versioning/system-version.json`
- `modules/gestor/gestao/components/TurmaCard.tsx`
- `modules/gestor/gestao/gestao.mappers.ts`
- `modules/gestor/gestao/gestao.service.ts`
- `modules/gestor/gestao/gestao.types.ts`
- `modules/gestor/gestao/livres/GestaoLivres.tsx`
- `modules/gestor/gestao/livres/detalhes/TurmaLivreDetalhes.tsx`
- `modules/gestor/gestao/livres/detalhes/evento/TurmaLivreEvento.tsx`
- `modules/gestor/gestao/livres/detalhes/evento/livre-evento.service.ts`
- `modules/gestor/gestao/livres/detalhes/evento/livre-evento.test.mjs`
- `modules/gestor/gestao/technical-card-progress.contract.test.mjs`
- `supabase/migrations/20261206094403_curso_livre_evento_extensao.sql`
- `supabase/operations/classificar-velho-chico-run-2026-evento-extensao.sql`
- `supabase/tests/curso_livre_evento_extensao.isolated.test.mjs`

Total: 19 arquivos.
