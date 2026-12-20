# Prazos do EAD e do Técnico

Versão 4.8.405. O portal usa dias corridos a partir do vencimento de cada parcela no horário de Maceió. Limites bancários anteriores prevalecem.

O vencimento original, os carnês impressos e as obrigações técnicas são preservados. A passagem do tempo não comprova pagamento nem encerramento bancário.

## Regras e alcance

- Compra opcional EAD pelo BolePix. A emissão pede sete dias. A retomada reutiliza o título até o sétimo dia inclusive. A partir do oitavo, o portal fecha a janela. O worker confere título e pagamentos antes de cancelar e a recompra depende de prova de encerramento sem pagamento. Compras em uso, duplicidade e compensação conservam suas proteções.
- Técnico. O portal limita o instrumento ao fim do sexagésimo dia após o vencimento de cada parcela. O saldo permanece no extrato. Baixa e renegociação dependem das permissões, da origem e das verificações bancárias. Os títulos importados em atraso sem prova de origem própria vão para conferência. A renegociação direciona ao módulo financeiro sem preencher ou aceitar uma proposta.
- Links privados, seleção do carnê e avisos de cobrança consultam as mesmas janelas. O bloqueio do portal não revoga cópias impressas ou PDFs baixados. Não há alteração em lote dos títulos existentes.

## Validação

A prévia transacional com reversão e a conferência após as cinco migrations preservaram os 453 documentos futuros emitidos há mais de 60 dias e bloquearam os 25 importados além do limite que ainda ofereciam abertura. Nenhum título técnico em aberto com mais de 60 dias de atraso manteve a permissão de abertura no recorte verificado. A compra opcional de dezembro passou a respeitar o limite de sete dias.

Publicação dos serviços com a autenticação anterior preservada. O worker compatível precedeu a mudança do agendamento. Versões conferidas por leitura do conteúdo remoto.

- payment-checkout 39, banese-ead-checkout-expiration-worker 3, banese-student-payment 16, banese-boleto-document 29 e banese-carnet-document 31.
- Passaram 98 testes Deno, 44 testes de autorização e respostas de documentos, 10 suítes PostgreSQL isoladas, testes do extrato e do aluno, compilação do portal e checagem TypeScript. Houve simulação de cliques com dados sintéticos.
- Não foi realizada emissão bancária real para testar a nova instrução de sete dias. A confirmação pelo Banese depende do retorno de uma emissão legítima. A sessão autenticada do gestor não foi usada para realizar recebimento, renegociação ou validação visual em produção.

## Manifesto explícito

Total: 42 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-20-prazos-ead-e-tecnico.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-20-versao-4-8-332.md`
- `internal/versioning/system-version.json`
- `modules/aluno/financeiro/FinanceiroPage.tsx`
- `modules/aluno/financeiro/banese/hooks/useBanesePaymentDetails.ts`
- `modules/aluno/financeiro/financeiro.presentation.ts`
- `modules/aluno/financeiro/payment-under-review.presentation.test.tsx`
- `modules/gestor/financeiro/financeiro.operation-capabilities.ts`
- `modules/gestor/financeiro/financeiro.receivable-issuance.ts`
- `modules/gestor/financeiro/receber/banese/gestor-banese-payment.service.ts`
- `modules/gestor/financeiro/receber/components/modalidade-receber/ReceivableItemPresentation.tsx`
- `modules/gestor/financeiro/receber/components/modalidade-receber/useModalidadeReceberOperations.ts`
- `modules/gestor/gestao/tecnicos/detalhes/TurmaTecnicoDetalhes.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/TurmaFinanceiro.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/FinanceiroAlunosList.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/extrato/AlunoFinanceiroExtrato.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/extrato/alunoExtrato.presentation.ts`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/extrato/expiredReceiptReview.test.mjs`
- `modules/shared/banese-document-error.ts`
- `supabase/functions/banese-boleto-document/index.ts`
- `supabase/functions/banese-carnet-document/index.ts`
- `supabase/functions/banese-reconciliation-worker/ead-checkout-expiration.test.ts`
- `supabase/functions/banese-reconciliation-worker/ead-checkout-expiration.ts`
- `supabase/functions/banese-student-payment/index.ts`
- `supabase/functions/banese/internal/document-windows.test.ts`
- `supabase/functions/banese/internal/document-windows.ts`
- `supabase/functions/gateways/checkout/providers/gateway-charge-input.test.ts`
- `supabase/functions/gateways/checkout/providers/gateway-charge-input.ts`
- `supabase/migrations/20261220154311_ead_optional_banese_payment_window.sql`
- `supabase/migrations/20261220154316_ead_due_plus_seven_expiration.sql`
- `supabase/migrations/20261220154321_ead_optional_document_guard.sql`
- `supabase/migrations/20261220154325_technical_banese_portal_cutoff.sql`
- `supabase/migrations/20261220154330_whatsapp_banese_payment_windows.sql`
- `supabase/tests/banese_payment_reminder_verification.isolated.test.mjs`
- `supabase/tests/banese_student_identity_handlers.fixture.mjs`
- `supabase/tests/banese_student_identity_handlers.test.mjs`
- `supabase/tests/ead_optional_banese_window.isolated.test.mjs`
- `supabase/tests/technical_portal_cutoff.checks.mjs`
- `supabase/tests/technical_renegotiation_expired.isolated.test.mjs`
