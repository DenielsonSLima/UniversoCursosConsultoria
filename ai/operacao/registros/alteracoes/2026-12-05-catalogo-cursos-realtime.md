# Atualização automática do catálogo de cursos

O canal compartilhado de Cadastros usava um filtro de modalidade na tabela
de turmas. O banco guarda a modalidade na tabela de cursos. O filtro
inválido impedia a inscrição nos eventos necessários à lista.

Cadastros usa canais separados para os cursos e os indicadores de turmas.
Em Gestão, o seletor recebe eventos da própria modalidade e invalida a
consulta correspondente. As duas telas atualizam ao voltar à aba e ao
reconectar. Quando a primeira leitura ainda está em andamento, o evento
permite iniciar uma consulta com o estado atualizado.

## Manifesto explícito

- `modules/gestor/cadastros/hooks/useCursosPresenciaisQueries.ts`
- `modules/gestor/cadastros/hooks/useCursosPresenciaisRealtime.ts`
- `modules/gestor/gestao/hooks/useGestaoCursos.ts`
- `internal/versioning/system-version.json`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4-8-314.md`
- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-05-catalogo-cursos-realtime.md`

Total: 9 arquivos.

## Validação

- 19 verificações com TanStack Query e Realtime simulado, incluindo
  inclusão, exclusão, reconexão, troca de modalidade e primeira leitura.
- Seis testes do controlador de invalidação, lint, TypeScript e build.
- A conferência autenticada em produção é uma verificação de publicação.
