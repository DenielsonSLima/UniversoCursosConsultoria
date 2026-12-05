# Conclusão administrativa de Curso Livre

A Secretaria pode concluir uma matrícula ativa com evidência de aprovação segundo o critério registrado para a turma. A operação grava a decisão e emite o certificado oficial com o mesmo modelo, código `CERT-LIV` e validador público do Curso Livre. A prova final do portal continua disponível pelo fluxo de avaliações.

## Publicação e habilitação

1. Conferir o manifesto e o ledger do projeto Universo. Aplicar a migration de snapshot `20261205165629_snapshot_livre_certificate_curriculum_opt_in.sql` antes da `20261205165640_curso_livre_conclusao_administrativa.sql`. Publicar o adaptador de datas junto do PDF vetorial do certificado Livre.
2. Conferir se `public.turmas_livres_academico` possui a turma e se a grade está ordenada e soma a carga horária do curso. Para Corrida de Rua, conferir os dez encontros de 4 horas, o período de 23 a 29 de novembro de 2026 e o modelo `certificado_livre` em Modelos Documentos.
3. Registrar a autorização da coordenação, o critério exato, o protocolo documental e as datas acadêmicas comprovadas da turma. As duas datas devem coincidir com `turmas.data_inicio` e `turmas.data_previsao_termino`. A conclusão administrativa fica disponível após o encerramento desse período.
4. Habilitar a turma nas tabelas privadas com a operação autorizada. Gravar `turma_id` em `internal_academic.curso_livre_certificate_curriculum_opt_ins`. Gravar `turma_id`, `criterio`, `aprovacao_coordenacao_referencia`, `data_inicio_academica` e `data_conclusao_academica` em `internal_academic.curso_livre_conclusao_administrativa_opt_ins`. Cada migração estrutural deixa esses cadastros vazios.
5. Conferir a lista aprovada e sua correspondência com as matrículas ativas da turma. Usar a referência da evidência individual ou da lista aprovada que identifique cada linha. O campo guarda a referência documental. O material associado fica no acervo interno autorizado da Secretaria.

## Emissão

A Secretaria usa `public.get_curso_livre_conclusao_administrativa(p_turma_id)` para consultar a habilitação e `public.concluir_curso_livre_por_evidencia(p_matricula_id, p_evidencia_referencia, p_request_id)` para emitir. A operação exige permissão de certificados da Secretaria para o polo da turma. O retorno contém `matricula_id`, `certificado_id`, `codigo_validacao` e `reutilizado`.

Em uma operação autorizada pelo MCP do projeto, a sessão `postgres` sem identidade Auth pode chamar `internal_academic.concluir_curso_livre_por_evidencia(p_matricula_id, p_evidencia_referencia, p_request_id, 'OPERACAO_POSTGRES', p_aprovacao_coordenacao_referencia)`. O último argumento deve coincidir com o protocolo da coordenação registrado na turma. A trilha registra o papel de banco, a origem, o protocolo, a evidência, o critério e a data real da decisão. No portal, também registra o usuário da Secretaria.

Repetições usam o mesmo UUID, referência e autoria. A conclusão, a decisão, o certificado e o código pertencem à mesma transação. A data acadêmica aprovada aparece no certificado. A matrícula preserva sua data real de cadastro, e a emissão e a auditoria registram as datas reais das operações.

## Verificação

- Executar `node --test supabase/tests/curso_livre_conclusao_administrativa.isolated.test.mjs` com PGlite disponível. Para usar uma instalação externa, indicar o módulo em `PGLITE_MODULE_PATH`.
- Executar `node --test modules/gestor/secretaria/certificados/components/livre-certificate-dates.test.mjs`. Os dois testes aceitam `UNIVERSO_SOURCE_ROOT` quando o candidato está em diretório isolado.
- Conferir em produção o ledger das migrations, as permissões e a configuração da turma. Após uma emissão autorizada, comparar o mesmo código na Secretaria, na segunda via e no validador público. Conferir período acadêmico, carga, grade, assinatura e conteúdo do QR.
- Para suspender conclusões administrativas novas, remover o opt-in de conclusão administrativa da turma. A trilha e os certificados emitidos continuam disponíveis.
