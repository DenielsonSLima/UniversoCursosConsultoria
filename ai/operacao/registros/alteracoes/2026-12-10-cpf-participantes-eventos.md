# CPF dos participantes de eventos de extensão

A tabela da Gestão usa o CPF já retornado com cada matrícula pela consulta acadêmica da turma.

## Critérios de aceite

- O CPF aparece entre o nome e a situação na aba Participantes.
- A formatação preserva zeros iniciais e a célula mostra um travessão quando o cadastro não tem CPF.
- A tabela continua disponível apenas para quem tem acesso à aba de participantes da turma.

## Validação

O teste de renderização da aba cobre a ordem das colunas, a associação do documento à matrícula, o CPF ausente e as permissões das abas.

## Manifesto explícito

- `modules/gestor/gestao/livres/detalhes/evento/TurmaLivreEvento.tsx`
- `modules/gestor/gestao/livres/detalhes/evento/livre-evento.test.mjs`
- `internal/versioning/system-version.json`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-10-versao-4-8-327.md`
- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-10-cpf-participantes-eventos.md`

Total: 8 arquivos.
