# Matrícula administrativa e conclusão de Cursos Livres

## Escopo

- Alunos de turma Livre gratuita podem ser selecionados pelo cadastro existente ou cadastrados com nome e CPF. A lista em lote passa por prévia e retorna a situação de cada linha.
- A confirmação por Gestor respeita capacidade e polo. A execução reusa a mesma chave nas tentativas e mantém o registro acadêmico sem cobranças, inscrição pública ou provisionamento de portal.
- A Secretaria pode concluir matrícula ativa por evidência em turma previamente habilitada. O certificado conserva o código público, o modelo Livre, o período acadêmico aprovado e o quadro de encontros gravado na emissão.
- A instalação do código não habilita turmas nem certifica participantes. Ativação, conciliação de lista e emissão do lote são operações separadas.

## Manifesto explícito

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-05-curso-livre-conclusao-administrativa.md`
- `ai/operacao/registros/alteracoes/2026-12-05-matricula-administrativa-cursos-livres.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versoes-4-8-315-a-316.md`
- `internal/versioning/system-version.json`
- `modules/gestor/gestao/livres/detalhes/TurmaLivreDetalhes.tsx`
- `modules/gestor/gestao/livres/detalhes/components/TurmaAlunos.tsx`
- `modules/gestor/gestao/livres/detalhes/participantes/LivreConclusaoEvidenciaForm.tsx`
- `modules/gestor/gestao/livres/detalhes/participantes/LivreParticipantesForm.tsx`
- `modules/gestor/gestao/livres/detalhes/participantes/LivreParticipantesResultado.tsx`
- `modules/gestor/gestao/livres/detalhes/participantes/livre-conclusao-evidencia.service.ts`
- `modules/gestor/gestao/livres/detalhes/participantes/livre-participantes.service.ts`
- `modules/gestor/gestao/livres/detalhes/participantes/livre-participantes.test.mjs`
- `modules/gestor/gestao/livres/detalhes/participantes/livre-participantes.types.ts`
- `modules/gestor/gestao/livres/detalhes/participantes/livre-participantes.utils.ts`
- `modules/gestor/gestao/presencial-financeiro-unico/components/TurmaPlanoFinanceiroUnicoAlunos.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/alunos/TurmaAlunosTable.tsx`
- `modules/gestor/secretaria/certificados/SecretariaCertificadosPage.tsx`
- `modules/gestor/secretaria/certificados/certificados.types.ts`
- `modules/gestor/secretaria/certificados/components/CertificadoPreview.tsx`
- `modules/gestor/secretaria/certificados/components/CertificateProgrammaticTable.tsx`
- `modules/gestor/secretaria/certificados/components/certificado-preview.utils.ts`
- `modules/gestor/secretaria/certificados/components/livre-certificate-curriculum.ts`
- `modules/gestor/secretaria/certificados/components/livre-certificate-dates.test.mjs`
- `modules/gestor/secretaria/certificados/ead-certificate-pdf.ts`
- `modules/gestor/secretaria/certificados/livre-certificate-curriculum.test.mjs`
- `modules/gestor/secretaria/certificados/useEadCertificatePdf.tsx`
- `modules/gestor/secretaria/historico-emissoes/SecretariaHistoricoEmissoesPage.tsx`
- `modules/gestor/secretaria/historico-emissoes/components/EmissionDocumentPages.tsx`
- `modules/gestor/secretaria/historico-emissoes/ead-history-pdf.ts`
- `modules/gestor/secretaria/historico-emissoes/historico-emissoes.service.ts`
- `supabase/migrations/20261205165629_snapshot_livre_certificate_curriculum_opt_in.sql`
- `supabase/migrations/20261205165633_create_livre_administrative_enrollment.sql`
- `supabase/migrations/20261205165637_process_livre_administrative_enrollment_batches.sql`
- `supabase/migrations/20261205165640_curso_livre_conclusao_administrativa.sql`
- `supabase/tests/curso_livre_conclusao_administrativa.isolated.test.mjs`
- `supabase/tests/livre_administrative_enrollment.fixture.sql`
- `supabase/tests/livre_administrative_enrollment.isolated.test.mjs`

Total: 40 arquivos.

## Validação

- TypeScript, lint dos arquivos tocados e build local na base 4.8.384.
- Testes de matrícula com CPF sintético, limite de vagas, polo, deduplicação, repetição e reversão diante de cobrança indevida.
- Testes de conclusão por evidência, isolamento por polo, datas e grade congeladas e emissão normal pela prova.
- Ensaio de interface no WebKit e conferência de texto extraído do certificado sintético de frente e verso.

## Banco de produção

- Migration `20261205165629`, `snapshot_livre_certificate_curriculum_opt_in`.
- Migration `20261205165633`, `create_livre_administrative_enrollment`.
- Migration `20261205165637`, `process_livre_administrative_enrollment_batches`.
- Migration `20261205165640`, `curso_livre_conclusao_administrativa`.

As quatro migrations foram registradas. A habilitação por turma é tratada como operação de dados.
