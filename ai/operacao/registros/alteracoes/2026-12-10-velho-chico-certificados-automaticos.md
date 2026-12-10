# Geração automática dos certificados da Velho Chico Run

A consulta de `/velhochicorun26` usa o modelo oficial e a grade congelada da emissão. O servidor valida a identidade, usa ticket de resgate único e entrega apenas o PDF. O mesmo arquivo alimenta a prévia e o download. O Histórico perde a ação de preparo manual da corrida e mantém o fluxo de segundas vias. A migration `20261210030546` instala as funções privadas de busca e resgate. A migration `20261210031237` mantém a origem e o período acadêmico da emissão no DTO. A transição usa a função Supabase com `verify_jwt=false` e desafio próprio.

## Manifesto explícito

- `package.json`
- `package-lock.json`
- `vercel.json`
- `api/velho-chico-render.js`
- `internal/integracoes/velho-chico-render/handler.js`
- `internal/integracoes/velho-chico-render/handler.test.mjs`
- `internal/integracoes/velho-chico-render/assets.js`
- `internal/integracoes/velho-chico-render/render-pdf.js`
- `scripts/build-race-certificate-renderer.mjs`
- `modules/gestor/secretaria/certificados/components/CertificadoPreview.tsx`
- `modules/gestor/secretaria/certificados/server-render/race-certificate-renderer.tsx`
- `modules/public/cursos-livres/velho-chico-run/velho-chico-certificate.service.ts`
- `modules/gestor/secretaria/historico-emissoes/components/LivreHistoryBatch.tsx`
- `modules/gestor/secretaria/historico-emissoes/ead-history-print.fixture.mjs`
- `modules/gestor/secretaria/historico-emissoes/velho-chico-run-pdfs.test.mjs`
- `supabase/functions/velho-chico-run-certificate/handler.ts`
- `supabase/functions/velho-chico-run-certificate/handler.test.ts`
- `supabase/functions/velho-chico-run-certificate/index.ts`
- `supabase/functions/velho-chico-run-certificate/render.ts`
- `supabase/migrations/20261210030546_velho_chico_auto_render.sql`
- `internal/versioning/system-version.json`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4.8.326.md`
- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/qualidade/limite-linhas-retired-paths.json`
- `ai/operacao/registros/alteracoes/2026-12-10-velho-chico-certificados-automaticos.md`
- `supabase/migrations/20261210031237_velho_chico_preserve_emission_period.sql`
- `scripts/check-node-security.test.mjs`

Total: 29 arquivos.

## Retirada

`modules/gestor/secretaria/historico-emissoes/velho-chico-run-pdfs.ts`, substituído pela composição automática no servidor.

## Validação antes da publicação

Tipagem, lint focado, bundle privado do compositor, testes HTTP/Edge com mocks e consulta real ao Supabase. A consulta SQL comprovou 77 emissões elegíveis, uso único do ticket, modelo oficial, preservação do código e grade congelada sem devolver dados pessoais.
