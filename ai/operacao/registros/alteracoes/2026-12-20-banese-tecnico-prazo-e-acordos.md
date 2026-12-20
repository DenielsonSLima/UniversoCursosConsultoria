# Técnico · prazo bancário, baixa manual e acordos

Versão 4.8.404 de 20/12/2026. A autorização de publicação cobre o sistema. A manutenção de títulos já impressos e qualquer lançamento financeiro exigem uma decisão operacional separada.

## Decisão e evidência

O saldo continua aberto até recebimento comprovado ou transferência para acordo autorizado. A passagem do tempo pode indisponibilizar o documento bancário. Sozinha, ela não liquida a parcela, não cancela a matrícula e não solicita outro boleto.

O texto padrão dos carnês técnicos indicava 60 dias. No recorte consultado em 20/12, os 468 recebíveis técnicos abertos de 43 alunos com solicitação de 30 dias tinham limite bancário de 30 dias. Nas três ocorrências investigadas, a data de baixa informada pelo Banese foi sete dias após o limite. Isso não amplia o prazo de pagamento. Os retornos preservados no sistema não substituem consulta nova ao banco.

- A tentativa de recebimento em revisão falhou antes do envio do cancelamento. O código bancário 4 já estava registrado. Encerrar a tentativa com motivo preserva o saldo. Um recebimento exige nova ação e comprovação.
- No ciclo com seis títulos, dois já tinham sido encerrados pelo banco. A retomada da emissão foi recusada. O catálogo juntava dois ciclos. Com a separação, só os quatro documentos disponíveis do primeiro ciclo entram na impressão. O ciclo seguinte fica à parte.

## Entrega em etapas

1. Na emissão técnica própria, solicitar 60 dias após o vencimento. Conferir o limite, identidade, valores e Pix. Na API, preservar a resposta da criação antes de confirmar. Retomar por consulta quando houver incerteza. A contingência CNAB solicita o prazo técnico e continua dependente do retorno bancário.
2. Separar emissão histórica, situação do saldo e disponibilidade do documento. Proteger extrato, Contas a Receber, portal do aluno, boleto, carnê e catálogo. Exibir vencimento e manter o histórico. Separar os ciclos da mesma matrícula.
3. Na baixa manual autorizada de título próprio, consultar o título e os pagamentos efetivados. Em situação 4 confirmada e sem pagamento, preservar o encerramento por prazo. Em situação 2, confirmar o cancelamento antes de lançar. Pagamento bancário, divergência e resposta inconclusiva impedem nova baixa. A revisão antiga só pode ser encerrada no caso determinístico, com motivo, autorização e versão atual.
4. Na renegociação técnica, confirmar a seleção e o plano. Conferir as origens encerradas e cancelar apenas as ativas selecionadas. Transferir saldo para as novas parcelas em uma transação local após comprovar cada origem. Liberar os boletos do acordo após ativação. Uma falha bancária pode exigir retomada ou conferência, pois o banco não participa da transação local.

## Carnês já entregues

A [seção 2.2 do manual Banese](https://www.banese.com.br/conteudo/uploads/2024/01/Manual-Homologacao-API.pdf#page=6) prevê alteração pelo convênio e Nosso Número. A aceitação do pedido mínimo e a preservação do Pix no convênio real ainda exigem validação.

| Situação observada | Quantidade | Tratamento |
| --- | ---: | --- |
| Dentro do prazo com vínculo de emissão do ciclo | 432 | Prévia individual e conferência bancária antes de qualquer decisão |
| Dentro do prazo sem toda a evidência nativa | 10 | Conferir origem, sem criar vínculos artificiais |
| Limite ultrapassado e ainda sem encerramento registrado | 14 | Reconsultar o banco e os pagamentos. Suspender a oferta do documento |
| Encerramento por prazo registrado | 12 | Preservar o saldo e tratar pelo recebimento ou pelo acordo |

Os dois próximos limites do primeiro grupo são de 30/12/2026. Recalcular a seleção antes de operar. Os números são uma triagem. Nenhum título recebeu autorização de alteração neste lote.

### Piloto condicionado a autorização operacional

- Confirmar com o Banese que alterar apenas `QuantidadeDiasBaixaDevolucao` preserva o documento e o Pix impressos. Escolher um título de menor risco e ter o carnê original para comparação.
- A ação interna `technical_printed_deadline` do reconciliador recebe um único `receivableId`. O modo padrão `preview` usa consultas e devolve a impressão digital da prévia se o título for elegível. Ausência de prova do mesmo Pix, divergências de cadastro ou pagamento impedem a alteração.
- Somente após aprovação específica, `apply` exige `operationId` único e `previewFingerprint` da prévia. O serviço relê o título e os pagamentos, registra a intenção e solicita só a alteração de prazo. Não há rotina agendada para isso.
- Confirmar em nova consulta o limite de 60 dias e comparar Nosso Número, linha, barras, Pix, valor, vencimento e condições. Diante de resposta incerta, usar apenas `verify` para reconsultar o mesmo título. Não repetir a alteração. Se o banco não confirmar os dados, interromper o piloto e conferir com a carteira.
- Antes de ampliar, conferir a leitura do código e do QR originais sem concluir pagamento. Sem aprovação do piloto, preservar as folhas enquanto o banco as aceitar. Tratar individualmente só o que exigir acordo ou recebimento.

## Validação e publicação

Passaram 353 testes do servidor, 30 dos ciclos técnicos, 36 de renegociação e portal do aluno, 46 do catálogo e extrato, mais 5 interações com DOM simulado. Quatro ensaios com PostgreSQL isolado exercitaram baixa, emissão, prazo, histórico, portal e ativação do acordo. O lint dos arquivos do lote, o TypeScript do portal, as verificações Deno dos onze pacotes e a compilação Vite passaram. Na revisão da integração, mais 39 testes de identidade e autorização dos três endpoints e 15 de correção de taxa passaram com os contratos atuais. Os testes usam dados sintéticos e simulam o transporte bancário.

As 12 migrations do manifesto estão registradas em produção na ordem do ledger. A reserva de manutenção de prazo precede os fluxos que consultam o diário. A baixa e o acordo verificam se há operação concorrente antes de pedir o cancelamento. A remessa CNAB lê o campo de UF existente.

As funções publicadas preservam o controle de acesso anterior. Os dois workers usam credenciais internas. A ativação exige JWT e autorização financeira para o polo.

- `asaas-api` v107
- `banese-reconciliation-worker` v127
- `financial-receivable-payment` v4
- `banese-boleto-document` v28
- `banese-carnet-document` v30
- `banese-student-payment` v15
- `secretaria-banese-document-groups` v9
- `technical-manual-cycle-issuance` v17
- `banese-cnab240-api` v14
- `technical-manual-cycle-recovery-worker` v20
- `receivable-renegotiation-activate` v1

A conferência de leitura em produção constatou 432 títulos com abertura permitida, 14 com limite ultrapassado e 12 com encerramento confirmado. Nos dois últimos grupos o saldo permanece em aberto, o boleto está indisponível e a permissão de receber segue sujeita à conferência. No ciclo de seis títulos, quatro podem ser abertos e dois estão encerrados. A tentativa antiga continua em revisão, sem recebimento registrado.

Conferir a Preview e a implantação da interface pelo SHA do GitHub. A verificação de tela com sessão autenticada e a homologação bancária de um impresso continuam separadas dos ensaios locais. Não executar piloto, reemissão, encerramento de revisão ou recebimento como teste de publicação. Em caso de resposta incerta, preservar a tentativa e reconciliar antes de uma nova operação.

## Manifesto explícito

Total: 117 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-20-banese-tecnico-prazo-e-acordos.md`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/system-version.json`
- `modules/aluno/financeiro/AlunoFinanceiroList.tsx`
- `modules/aluno/financeiro/FinanceiroCardItem.tsx`
- `modules/aluno/financeiro/FinanceiroPage.tsx`
- `modules/aluno/financeiro/banese/BanesePaymentStatePage.tsx`
- `modules/aluno/financeiro/financeiro.contract.ts`
- `modules/aluno/financeiro/financeiro.presentation.ts`
- `modules/aluno/financeiro/financeiro.types.ts`
- `modules/aluno/financeiro/payment-under-review.presentation.test.tsx`
- `modules/gestor/financeiro/financeiro.operation-capabilities.ts`
- `modules/gestor/financeiro/financeiro.receivable-issuance.ts`
- `modules/gestor/financeiro/financeiro.types.ts`
- `modules/gestor/financeiro/receber/components/modalidade-receber/ReceivableItemPresentation.tsx`
- `modules/gestor/financeiro/receber/components/modalidade-receber/modalidade-receber.utils.ts`
- `modules/gestor/financeiro/renegociacoes/RenegociacoesTab.tsx`
- `modules/gestor/financeiro/renegociacoes/components/ActivationPanel.tsx`
- `modules/gestor/financeiro/renegociacoes/components/CanonicalSummary.tsx`
- `modules/gestor/financeiro/renegociacoes/components/ProposalCards.tsx`
- `modules/gestor/financeiro/renegociacoes/components/ProposalDetail.tsx`
- `modules/gestor/financeiro/renegociacoes/components/RenegociacaoFilters.tsx`
- `modules/gestor/financeiro/renegociacoes/hooks/useRenegociacoesQueries.ts`
- `modules/gestor/financeiro/renegociacoes/renegociacoes.activation.ts`
- `modules/gestor/financeiro/renegociacoes/renegociacoes.contract.test.ts`
- `modules/gestor/financeiro/renegociacoes/renegociacoes.model.ts`
- `modules/gestor/financeiro/renegociacoes/renegociacoes.types.ts`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/FinanceiroAlunoCarneAction.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/FinanceiroCicloManualStatus.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/extrato/AlunoExtratoSettlementModal.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/extrato/AlunoFinanceiroExtrato.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/extrato/ExpiredReceiptReview.tsx`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/extrato/alunoExtrato.presentation.test.mjs`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/extrato/expiredReceiptReview.test.mjs`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/extrato/useAlunoExtratoSettlement.ts`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/financeiro-carne-ciclos.test.mjs`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/manual-technical-cycle-local-enrollment.test.ts`
- `modules/gestor/gestao/tecnicos/detalhes/components/financeiro/matricula-tecnica-ciclo-manual-destination.ts`
- `modules/gestor/secretaria/carnes-alunos/carnes-alunos.contract.ts`
- `modules/gestor/secretaria/carnes-alunos/carnes-alunos.diagnostics.test.ts`
- `modules/gestor/secretaria/carnes-alunos/carnes-alunos.diagnostics.ts`
- `modules/gestor/secretaria/carnes-alunos/carnes-alunos.types.ts`
- `modules/gestor/secretaria/carnes-alunos/components/BaneseDocumentGroupCard.tsx`
- `supabase/functions/asaas/api/manual-settlement-context.test.ts`
- `supabase/functions/asaas/api/manual-settlement-remote.ts`
- `supabase/functions/asaas/api/manual-settlement-technical.test.ts`
- `supabase/functions/asaas/api/manual-settlement-technical.ts`
- `supabase/functions/asaas/api/manual-settlement.repository.ts`
- `supabase/functions/asaas/api/manual-settlement.service.ts`
- `supabase/functions/asaas/api/manual-settlement.types.ts`
- `supabase/functions/banese-boleto-document/index.ts`
- `supabase/functions/banese-carnet-document/document-input.ts`
- `supabase/functions/banese-carnet-document/document-policy.ts`
- `supabase/functions/banese-carnet-document/index.ts`
- `supabase/functions/banese-carnet-document/manual-cycle-carnet.test.ts`
- `supabase/functions/banese-cnab240-api/remittance-preparation.ts`
- `supabase/functions/banese-cnab240-api/remittance-service.test.ts`
- `supabase/functions/banese-reconciliation-worker/printed-deadline-action.test.ts`
- `supabase/functions/banese-reconciliation-worker/printed-deadline-action.ts`
- `supabase/functions/banese-reconciliation-worker/technical-deadline-maintenance.test.ts`
- `supabase/functions/banese-reconciliation-worker/technical-deadline-maintenance.ts`
- `supabase/functions/banese-reconciliation-worker/worker-action.ts`
- `supabase/functions/banese-student-payment/index.ts`
- `supabase/functions/banese/core/adapter-technical-deadline.test.ts`
- `supabase/functions/banese/core/adapter/boleto-cancellation.ts`
- `supabase/functions/banese/core/adapter/boleto-payload.ts`
- `supabase/functions/banese/core/adapter/boleto-pix-response.ts`
- `supabase/functions/banese/core/adapter/boleto-query.ts`
- `supabase/functions/banese/core/adapter/boleto-response.ts`
- `supabase/functions/banese/core/adapter/boleto.ts`
- `supabase/functions/banese/internal/document-windows.ts`
- `supabase/functions/banese/internal/technical-billing-instructions.ts`
- `supabase/functions/banese/internal/technical-receipt-deadline.ts`
- `supabase/functions/financial-receivable-payment/bank.ts`
- `supabase/functions/financial-receivable-payment/processor.test.ts`
- `supabase/functions/financial-receivable-payment/processor.ts`
- `supabase/functions/financial-receivable-payment/store.ts`
- `supabase/functions/gateways/api/banese-cancellation.test.ts`
- `supabase/functions/gateways/api/banese-cancellation.ts`
- `supabase/functions/receivable-renegotiation-activate/activation.test.ts`
- `supabase/functions/receivable-renegotiation-activate/activation.ts`
- `supabase/functions/receivable-renegotiation-activate/bank-recovery.test.ts`
- `supabase/functions/receivable-renegotiation-activate/bank.ts`
- `supabase/functions/receivable-renegotiation-activate/index.ts`
- `supabase/functions/secretaria-banese-document-groups/document-diagnostics.ts`
- `supabase/functions/secretaria-banese-document-groups/document-groups.ts`
- `supabase/functions/secretaria-banese-document-groups/index.ts`
- `supabase/functions/technical-manual-cycle-issuance/contract.ts`
- `supabase/functions/technical-manual-cycle-issuance/creation-evidence.test.ts`
- `supabase/functions/technical-manual-cycle-issuance/creation-evidence.ts`
- `supabase/functions/technical-manual-cycle-issuance/orchestrator.test.ts`
- `supabase/functions/technical-manual-cycle-issuance/orchestrator.ts`
- `supabase/functions/technical-manual-cycle-issuance/receivable-issuance.ts`
- `supabase/functions/technical-manual-cycle-issuance/receivable-state.ts`
- `supabase/functions/technical-rejected-fee-correction/ambiguous-recovery.test.ts`
- `supabase/migrations/20261220142544_technical_banese_printed_deadline.sql`
- `supabase/migrations/20261220142554_technical_receipt_inspection.sql`
- `supabase/migrations/20261220142559_technical_receipt_completion.sql`
- `supabase/migrations/20261220142608_manual_technical_receipt_bank.sql`
- `supabase/migrations/20261220142613_finalize_manual_technical_receipt.sql`
- `supabase/migrations/20261220142625_review_expired_technical_receipt.sql`
- `supabase/migrations/20261220142638_technical_renegotiation_eligibility.sql`
- `supabase/migrations/20261220142644_technical_renegotiation_closure.sql`
- `supabase/migrations/20261220142652_technical_banese_payment_window.sql`
- `supabase/migrations/20261220142657_technical_banese_issued_history.sql`
- `supabase/migrations/20261220142703_technical_banese_creation_evidence.sql`
- `supabase/migrations/20261220142708_technical_student_payment_window.sql`
- `supabase/tests/banese_student_identity_handlers.fixture.mjs`
- `supabase/tests/banese_student_identity_handlers.test.mjs`
- `supabase/tests/receivable_payment.isolated.test.mjs`
- `supabase/tests/technical_banese_creation_evidence.isolated.test.mjs`
- `supabase/tests/technical_banese_printed_deadline.isolated.test.mjs`
- `supabase/tests/technical_banese_projection.fixture.mjs`
- `supabase/tests/technical_receipt.checks.mjs`
- `supabase/tests/technical_renegotiation_expired.isolated.test.mjs`
