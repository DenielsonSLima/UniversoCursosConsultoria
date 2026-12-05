# Contratos em lote com responsável legal pendente

A Secretaria consegue emitir os contratos aptos de um lote que contém
matrículas de menores com nome ou CPF do responsável legal pendente.
A tela informa a pendência antes da emissão. O resultado traz os contratos
emitidos e permite exportar as pendências ao final.

A RPC aplica a mesma regra ao mostrar a seleção e ao preparar o lote.
As modalidades com contratos aptos exigem modelo ativo e revisão aprovada.
A mesma chave de solicitação devolve os contratos e pendências já registrados.
No PDF, linhas longas continuam na página seguinte. O arquivo sai em TXT
UTF-8 quando a fonte disponível não cobre algum caractere do cadastro.

## Manifesto explícito

- `modules/gestor/secretaria/contratos-aluno/SecretariaContratosAlunoPage.tsx`
- `modules/gestor/secretaria/contratos-aluno/components/ContratosAlunoEmissionWorkspace.tsx`
- `modules/gestor/secretaria/contratos-aluno/components/ContratosAlunoGuardianPendingResult.tsx`
- `modules/gestor/secretaria/contratos-aluno/contratos-aluno-pendencias.pdf.test.ts`
- `modules/gestor/secretaria/contratos-aluno/contratos-aluno-pendencias.pdf.ts`
- `modules/gestor/secretaria/contratos-aluno/hooks/usePrepararEmissaoContratoAluno.ts`
- `modules/gestor/secretaria/contratos-aluno/services/contratos-aluno.service.ts`
- `modules/gestor/secretaria/contratos-aluno/types/contratos-aluno.types.ts`
- `modules/gestor/secretaria/shared/secretaria-error.ts`
- `package.json`
- `supabase/migrations/20261205025300_contract_batch_guardian_pending.sql`
- `internal/versioning/system-version.json`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4-8-313.md`
- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-05-contratos-lote-responsavel.md`

Total: 17 arquivos.

## Validação

- PostgreSQL isolado reproduziu o bloqueio e confirmou lote misto, lote só com
  pendências, seleção personalizada, reenvio idempotente e autorização por polo.
- A interface com dados fictícios confirmou aviso, resumo, acesso aos contratos
  emitidos, exportação e preservação do resultado após falha de atualização.
- A suíte de contratos, a tipagem e o build passaram. A conferência autenticada
  no ambiente produtivo é uma verificação de publicação separada.
