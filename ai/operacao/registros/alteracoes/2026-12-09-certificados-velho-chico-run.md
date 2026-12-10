# Certificados da Velho Chico Run 2026

A página `/velhochicorun26` da versão 4.8.395 atende a turma de extensão do Polo Propriá. A Secretaria prepara o Blob com o compositor oficial e armazena somente os artefatos pendentes em bucket privado. A função pública valida o desafio Turnstile, limita tentativas, verifica a identidade congelada e o certificado ativo da turma e entrega o PDF sem cache. A prévia e o download usam o mesmo Blob. A função `velho-chico-run-certificate` usa verificação de desafio própria e é implantada pelo MCP com `verify_jwt=false`.

## Manifesto explícito

- `App.tsx`
- `modules/public/components/SeoManager.tsx`
- `modules/shared/auth/TurnstileWidget.tsx`
- `modules/public/cursos-livres/velho-chico-run/VelhoChicoRunPage.tsx`
- `modules/public/cursos-livres/velho-chico-run/velho-chico-run.css`
- `modules/public/cursos-livres/velho-chico-run/velho-chico-certificate.service.ts`
- `modules/public/cursos-livres/velho-chico-run/velho-chico-demo-pdf.ts`
- `modules/public/cursos-livres/velho-chico-run/velho-chico-marca.png`
- `modules/public/cursos-livres/velho-chico-run/velho-chico-pelotao.webp`
- `modules/public/cursos-livres/velho-chico-run/rio-sao-francisco-propria.webp`
- `modules/gestor/secretaria/historico-emissoes/components/LivreHistoryBatch.tsx`
- `modules/gestor/secretaria/historico-emissoes/velho-chico-run-pdfs.ts`
- `modules/gestor/secretaria/historico-emissoes/velho-chico-run-pdfs.test.mjs`
- `supabase/functions/velho-chico-run-certificate/handler.ts`
- `supabase/functions/velho-chico-run-certificate/index.ts`
- `supabase/functions/velho-chico-run-certificate/handler.test.ts`
- `supabase/migrations/20261210023751_velho_chico_run_public_certificates.sql`
- `internal/versioning/system-version.json`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4.8.325.md`
- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-09-certificados-velho-chico-run.md`
- `modules/gestor/secretaria/historico-emissoes/ead-history-print.fixture.mjs`

Total: 24 arquivos.

## Validação antes da publicação

TypeScript, build Vite e testes focados da Secretaria e da função pública. Os PDFs são preparados no Histórico de Emissões, com o Polo Propriá selecionado. A consulta usa somente a turma e o polo confirmados no Supabase autorizado.
