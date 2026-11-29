# Abertura de Configurações e Secretaria

Data de trabalho · 29/11/2026  
Versão · 4.8.377, revisão 386

Configurações aguarda as consultas iniciais do Banese e da NFS-e quando aplicáveis. A Secretaria da Matriz aguarda a disponibilidade de Cupons EAD antes de apresentar as operações em ordem alfabética. A reabertura imediata da Secretaria reutiliza a disponibilidade recente por contexto.

Os 23 testes locais passaram. O smoke em Safari desktop e a 375 px usou respostas simuladas com atraso. Os testes cobriram a abertura, a atualização em segundo plano e a reabertura com cache.

## Manifesto explícito

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-11-29-catalogos-gestor-estaveis.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-11-12-versao-4-8-307.md`
- `internal/versioning/system-version.json`
- `modules/ead/cupons/hooks/useEadCouponsAvailability.ts`
- `modules/gestor/configuracoes/ConfiguracoesPage.tsx`
- `modules/gestor/configuracoes/configuracoes-catalog.interaction.test.mjs`
- `modules/gestor/secretaria/SecretariaPage.tsx`
- `modules/gestor/secretaria/cupons-access.interaction.test.mjs`
- `scripts/test-configuracoes-ui.mjs`

Total: 12 arquivos.
