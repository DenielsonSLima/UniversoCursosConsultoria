# Histórico das liberações antecipadas de provas EAD

Versão 4.8.406 · Secretaria → Provas EAD

## Escopo e aceite

A fila continua mostrando as matrículas em carência. O histórico exibe as antecipações registradas, inclusive as anteriores à nova aba, com aluno, curso, turma, responsável, horário de Maceió e justificativa. A consulta ordena da mais recente para a mais antiga e permite buscar o responsável. A autoria usa a conta vinculada ao identificador gravado pelo servidor. Se a conta não estiver disponível, o registro continua visível.

A permissão individual de Provas EAD foi acrescentada às duas contas confirmadas, sem alteração dos perfis compartilhados ou dos polos. Permanecem as validações de acesso, atividades obrigatórias, prazo e justificativa de 5 a 500 caracteres. Nenhuma antecipação de aluno foi realizada nesta entrega.

## Validação

- A consulta usa a mesma autorização da liberação por polo. O banco mantém a tabela interna privada. A função com privilégios do proprietário usa caminho de busca vazio e verificação de acesso antes da consulta. O aviso do Supabase sobre a execução por usuários autenticados foi revisado. Sem sessão autorizada, a consulta é recusada.
- Migration `20261220160420` conferida no histórico do projeto. Permissões individuais verificadas após a gravação. Sete registros anteriores com autoria, horário e justificativa disponíveis na conferência.
- Passaram os 34 testes de acesso do gestor e os 15 testes de provas e interação. A simulação cobriu o formulário, recusa, confirmação, busca, navegação por teclado, troca de polo e histórico. Tipagem, lint do módulo e build aprovados.
- A simulação com dados fictícios em 375 e 1040 px confirmou a saída da fila e a exibição da justificativa no histórico. O texto da busca foi encurtado para telas menores. A validação autenticada das duas contas no portal permanece pendente.

## Manifesto explícito

Total: 12 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-20-historico-provas-ead.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-20-versao-4-8-333.md`
- `internal/versioning/system-version.json`
- `modules/gestor/secretaria/provas-ead/SecretariaProvasEadPage.tsx`
- `modules/gestor/secretaria/provas-ead/provas-ead.interaction.test.mjs`
- `modules/gestor/secretaria/provas-ead/provas-ead.service.ts`
- `modules/gestor/secretaria/provas-ead/useProvasEad.ts`
- `supabase/migrations/20261220160420_secretaria_historico_liberacoes_provas_ead.sql`
- `supabase/tests/secretaria_ead_quiz_wait.isolated.test.mjs`
