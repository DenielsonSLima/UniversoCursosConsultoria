# Conciliação de pagamentos BolePix

## Incidente de 12/12/2026

Em produção, a conferência individual de 125 mensalidades Banese abertas com vencimento até dezembro encontrou 11 pagamentos de nove alunos, totalizando R$ 2.996,87. Cinco pagamentos antecipados ainda esperavam a consulta próxima do vencimento. Seis títulos estavam em revisão. A relação nominal fica no relatório privado do financeiro.

## Etapas

1. Comparar a ronda horária dos títulos futuros com uma fila por vencimento, distribuída ao longo do dia. Usar o mesmo perfil de carga e verificar a retomada após indisponibilidade.
2. Reconsultar o título existente e seus pagamentos efetivados. Tratar o retorno de pagamento dentro da faixa pelo reconciliador canônico. Registrar desde a primeira observação confiável os valores divergentes que exigem revisão.
3. Conferir a prova de ausência de pagamento antes de criar e enviar lembretes. Apresentar ao aluno e ao financeiro o estado de revisão comprovado pelo banco.
4. Testar separadamente cadastro próprio, importação verificada, concorrência, nova tentativa, descontos e juros. Conferir a autorização de produção antes de publicar e antes de aplicar as baixas individuais.

## Resultado da comparação local

O contrato público do Banese apresenta dois GETs pelo convênio e Nosso Número, para o título e para os pagamentos efetivados. O reconciliador faz essas consultas por título em lotes concorrentes e reutiliza OAuth. O limite contratual do convênio não foi aferido. [Manual Banese, seção 2.5](https://www.banese.com.br/conteudo/uploads/2024/01/Manual-Homologacao-API.pdf#page=10)

O simulador executou a função SQL da nova fila em PostgreSQL local, com 642 títulos sintéticos e a distribuição observada em produção em 12/12. Havia 523 títulos a mais de sete dias do vencimento, 38 a três–sete dias, 13 entre dois dias antes e dois dias depois do vencimento e 68 com atraso superior a dois dias. O modelo usou quatro consultas concorrentes, duas requisições por título e o pico observado de 25 títulos por minuto como limite do ensaio. Datas individuais, latências e pagamentos são simulados.

| Medida em um dia | A · futuros consultados de hora em hora | B · fila por vencimento |
| --- | ---: | ---: |
| Títulos distintos consultados | 642 | 642 |
| Consultas de títulos (inclui repetições) | 16.628 | 5.211 |
| GETs estimados | 33.256 | 10.422 |
| Maior lote por minuto | 23 | 11 |
| Tempo de detecção de 95% das antecipações, 3–7 dias antes | 58 min | 49 min |
| Tempo de detecção de 95% das antecipações, mais de 7 dias antes | 58 min | 20h15 |
| Escoamento da fila acumulada após uma hora de pausa | 23 min | 3 min |

Implementada a opção B. A diferença é de 22.834 GETs por dia no ensaio. A mais de sete dias do vencimento a consulta recorrente ocorre em 18–24h. Na semana do vencimento passa a 30–60min, e entre dois dias antes e dois dias depois mantém o ciclo de cinco minutos. A fila antiga é redistribuída, preservando consultas já marcadas para mais cedo. Os limites atuais do worker, as retentativas de rede e o regime específico do EAD permanecem em vigor.

## Regularização das mensalidades

O período da conferência individual e os valores dos 11 títulos estão no relatório privado do financeiro. Para os seis pagamentos dentro da faixa, quatro emissões próprias seguem o reconciliador normal e dois boletos importados do portal seguem a validação específica da origem. Para os cinco pagamentos com diferença, a revisão exige data e total oficialmente confirmados, uma única transação e comparação com os dados bancários do título. Em um desses cinco, a emissão pertence ao histórico importado do Banese. A verificação adicional da proveniência e do beneficiário antecede a aprovação individual. Ao finalizar, confrontar Caixa, parcela, transação, data, valor e ausência de duplicidade.

## Validação e entrega

Ensaios em PostgreSQL isolado verificaram a reserva e a liberação de títulos, dispersão do estoque, limites de data, privilégios, revisão atômica e repetição idempotente. Um teste integrado aplicou as migrations de prova bancária, cadência e lembretes juntas. A interrupção sem registro e a falha de rede impediram o envio. Apenas uma nova consulta válida liberou um lembrete por canal. O reenvio da tentativa anterior continuou bloqueado.

A página Financeiro foi exercitada com a rota direta do boleto e cache antigo de um título pagável. A projeção atual em revisão prevaleceu no cartão, na tabela, na Home e na segunda via do aluno. Em WebKit nativo do macOS, com dados fictícios e rede bloqueada, tabela e cartões impediram uma segunda cobrança e permitiram o clique na parcela em aberto. A tela do gestor exibiu a revisão e respondeu à navegação entre páginas. O teste da rota direta usou componentes reais, roteador e cache em DOM de teste. O Safari instalado recusou a sessão WebDriver por estar com automação remota desativada.

O build completo passou com Node 24.22.3. A consulta bancária, o registro da revisão, as rotas de documento e o dispatcher de push passaram em testes locais.

O checkout de cartão da mensalidade técnica também verifica a confirmação antes de reservar uma tentativa. Os testes cobriram título com pagamento em revisão, parcela com data de baixa, pagamento efetivado no banco, retorno bancário incompleto e título apto para pagamento.

Na implantação autorizada, aplicar as quatro migrations na ordem do manifesto, publicar os serviços e o portal e acompanhar a primeira volta completa da fila. Conferir a idade da última consulta dos títulos elegíveis, respostas 429, revisões em aberto e lembretes retidos. Para os onze casos já identificados, usar o fluxo de regularização individual descrito acima e conferir a soma no Caixa.

O verificador global de linhas acusa 16 caminhos de lotes históricos ausentes do checkout, incluindo arquivos do Caixa, dashboard e changelogs anteriores. O manifesto deste lote foi verificado separadamente. O responsável autorizou a produção e as baixas. Às 14h44 de 12/12 as onze parcelas ainda estavam pendentes. Após nova consulta bancária individual, os onze recebíveis ficaram pagos, cada qual com uma transação e um lançamento no Caixa. O total conferido foi de R$ 2.996,87. As cinco divergências foram registradas com o total oficial e composição não discriminada pelo Banese.

## Produção em 12/12/2026

As quatro migrations estão registradas no histórico remoto com os mesmos prefixos listados no manifesto. Após a redistribuição, a quantidade de títulos prontos com consulta marcada para além de 24 horas caiu de 528 para zero. Os títulos prontos entre três e sete dias do vencimento passaram a ter consulta dentro de uma hora.

O fechamento individual entre 15h09 e 15h10 conferiu data e valor, uma única transação original e uma entrada de Caixa por parcela. As onze filas estão encerradas. Quinze avisos de vencimento vinculados foram arquivados e nenhum deles permaneceu ativo.

O reconciliador v113, o dispatcher de push v17, a consulta do aluno v14, o documento de boleto v27, o carnê v29 e o checkout v38 ficaram ativos. A conferência dos seis pacotes baixados após publicação encontrou 308 arquivos correspondentes aos pacotes preparados. A primeira execução do reconciliador consultou 17 títulos, com quatro pagamentos e zero falhas. Os quatro pertenciam ao grupo dos onze. O reconciliador passou à v114 após unificar o tratamento de falhas na gravação da auditoria. Os 111 arquivos dessa versão foram comparados após o deploy.

A versão do portal é 4.8.401. O workflow do financeiro executa as regressões de banco, integração, apresentação e rota direta com dados fictícios.

## Manifesto explícito

Total: 50 arquivos

- `ai/operacao/LOTE_ATIVO.md`
- `ai/operacao/qualidade/limite-linhas-manifestos.json`
- `ai/operacao/registros/alteracoes/2026-12-12-banese-conciliacao-pagamentos.md`
- `scripts/test-banese-reconciliation-control.mjs`
- `modules/gestor/configuracoes/consulta-api-banese/BaneseAttemptsTable.tsx`
- `modules/gestor/configuracoes/consulta-api-banese/BaneseAttemptsTable.test.tsx`
- `modules/aluno/inicio/useAlunoHomeData.ts`
- `modules/aluno/financeiro/FinanceiroCardItem.tsx`
- `modules/aluno/financeiro/AlunoFinanceiroList.tsx`
- `supabase/functions/banese/internal/payment-under-review.ts`
- `supabase/functions/banese-boleto-document/index.ts`
- `supabase/functions/banese-carnet-document/document-policy.ts`
- `supabase/functions/banese-carnet-document/document-policy.test.ts`
- `supabase/functions/banese-carnet-document/index.ts`
- `supabase/functions/banese-carnet-document/service-carnet.ts`
- `supabase/functions/banese-student-payment/index.ts`
- `supabase/functions/banese-student-payment/payment-dto.ts`
- `supabase/functions/banese-student-payment/payment-dto.test.ts`
- `supabase/functions/push-notification-dispatcher/handler.ts`
- `supabase/functions/banese-reconciliation-worker/handler.ts`
- `supabase/functions/banese-reconciliation-worker/queued-payment-observation.ts`
- `supabase/functions/banese-reconciliation-worker/portal-pdf-reconciliation.ts`
- `supabase/functions/banese-reconciliation-worker/portal-pdf-reconciliation.test.ts`
- `supabase/functions/banese-reconciliation-worker/reviewed-payment.ts`
- `supabase/functions/banese-reconciliation-worker/reviewed-payment.test.ts`
- `supabase/functions/gateways/api/banese.ts`
- `supabase/migrations/20261212180716_banese_payment_observations.sql`
- `supabase/migrations/20261212180730_banese_future_receivable_polling.sql`
- `supabase/migrations/20261212180742_banese_payment_reminder_verification.sql`
- `supabase/migrations/20261212180753_banese_student_payment_under_review.sql`
- `supabase/tests/banese_future_receivable_polling.isolated.test.mjs`
- `supabase/tests/banese_payment_observations.isolated.test.mjs`
- `supabase/tests/banese_payment_reminder_verification.isolated.test.mjs`
- `supabase/tests/banese_polling_strategies.simulation.mjs`
- `supabase/tests/student_banese_discount.isolated.test.mjs`
- `ai/operacao/rag/index.json`
- `modules/aluno/financeiro/payment-under-review.presentation.test.tsx`
- `modules/aluno/inicio/home-finance-summary.ts`
- `modules/aluno/inicio/components/AlunoHomePanels.tsx`
- `supabase/functions/banese-reconciliation-worker/portal-pdf-evidence.ts`
- `supabase/functions/banese-reconciliation-worker/diagnostic.test.ts`
- `modules/aluno/financeiro/FinanceiroPage.tsx`
- `modules/aluno/financeiro/banese/BanesePaymentStatePage.tsx`
- `supabase/functions/gateways/checkout/mercado-pago-banese-card.ts`
- `supabase/functions/gateways/checkout/mercado-pago-banese-card.test.ts`
- `modules/aluno/financeiro/banese/payment-under-review-deep-link.interaction.test.mjs`
- `internal/versioning/system-version.json`
- `internal/versioning/CHANGELOG.md`
- `internal/versioning/changelog/2026-12-12-versao-4-8-330.md`
- `.github/workflows/student-banese-finance.yml`
