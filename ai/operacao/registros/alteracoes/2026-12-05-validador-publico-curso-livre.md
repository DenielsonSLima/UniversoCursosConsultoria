# Dados do certificado de Curso Livre no validador público

## Escopo

Versão 4.8.386 e revisão 395. O validador por código exibe o nome completo, os dois dígitos finais do CPF e o início e término do curso para certificados de Curso Livre com autorização individual por documento. A data da emissão tem campo próprio.

A autorização fica em tabela privada, vinculada ao certificado, ao código original e à versão da política pública. A ativação inicial é uma operação auditada para os 65 certificados já emitidos da turma Velho Chico Run, com início em 23/11/2026 e término em 29/11/2026.

## Banco e testes

- Migração versionada em `20261205200842_validar_certificado_livre_publico_v2.sql`, aplicada primeiro e com a tabela de autorizações vazia. As 65 consultas iniciais retornaram a mesma resposta da RPC anterior. A ativação ocorre após o deploy oficial.
- Os testes isolados cobrem escopo da autorização, acessos à RPC e à tabela, revogação, expiração, dados inválidos e preservação do retorno anterior. Os testes de interface cobrem nome, CPF mascarado e datas no cartão do validador.
- A prova local em WebKit percorreu cinco consultas, incluindo leitura do código por QR e documentos de outros tipos. TypeScript, lint dos arquivos alterados e build passaram.

## Manifesto explícito

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-05-validador-publico-curso-livre.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/system-version.json`
- `modules/public/validator/certificado/livre-public-validation.test.ts`
- `modules/public/validator/certificado/livre-public-validation.ts`
- `modules/public/validator/shared/AcademicDocumentValidationCard.tsx`
- `modules/public/validator/validator.mapper.ts`
- `modules/public/validator/validator.service.ts`
- `modules/public/validator/validator.types.ts`
- `supabase/migrations/20261205200842_validar_certificado_livre_publico_v2.sql`
- `supabase/tests/validar_certificado_livre_publico_v2.isolated.test.mjs`

Total: 13 arquivos.
