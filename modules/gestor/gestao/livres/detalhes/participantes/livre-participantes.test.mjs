import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { lerListaParticipantes, ocultarCpf } from './livre-participantes.utils.ts';

test('accepts pasted spreadsheet rows and preserves source lines and duplicate candidates', () => {
  const parsed = lerListaParticipantes([
    'Nome completo\tCPF',
    'Participante Fictício\t000.000.000-00',
    '',
    'Participante Fictício\t000.000.000-00',
    'CPF Ausente\t',
  ].join('\r\n'));
  assert.equal(parsed.erro, '');
  assert.deepEqual(parsed.linhas.map(row => row.linhaOrigem), [2, 4, 5]);
  assert.deepEqual(parsed.linhas[0].participante, parsed.linhas[1].participante);
  assert.equal(parsed.linhas[2].participante.cpf, '');
  assert.equal(ocultarCpf(parsed.linhas[0].participante.cpf), '***.***.***-00');
});

test('accepts named semicolon columns and rejects ambiguous or oversized lists', () => {
  assert.equal(lerListaParticipantes('Nome;CPF\nPessoa Teste;00').linhas.length, 1);
  assert.match(lerListaParticipantes('Pessoa Teste').erro, /linha 1/);
  assert.match(lerListaParticipantes('Pessoa Teste;00;campo extra').erro, /linha 1/);
  assert.match(lerListaParticipantes('Nome;CPF').erro, /ao menos um/);
  assert.match(lerListaParticipantes(Array(101).fill('Pessoa Teste;00').join('\n')).erro, /até 100/);
  assert.equal(ocultarCpf(null), '');
});

test('keeps free enrollment behind the server context and legacy enrollment as fallback', async () => {
  const read = path => readFile(new URL(path, import.meta.url), 'utf8');
  const [wrapper, roster, form, service, certificateForm] = await Promise.all([
    read('../components/TurmaAlunos.tsx'),
    read('../../../presencial-financeiro-unico/components/TurmaPlanoFinanceiroUnicoAlunos.tsx'),
    read('./LivreParticipantesForm.tsx'),
    read('./livre-participantes.service.ts'),
    read('./LivreConclusaoEvidenciaForm.tsx'),
  ]);
  assert.match(wrapper, /contexto\.data\?\.canManage/);
  assert.match(wrapper, /enrollmentAction=\{administrativeContext \?/);
  assert.match(roster, /usesAdministrativeEnrollment \? enrollmentAction : <button[^>]+openEnrollmentSearch/);
  assert.match(form, /participante: \{ aluno_id: aluno.id \}/);
  assert.match(form, /participante: \{ nome: nome.trim\(\), cpf: cpf.trim\(\) \}/);
  assert.match(form, /revisao\.linhas\.map\(linha => linha\.participante\), revisao.requestId/);
  assert.match(service, /p_request_id: requestId/);
  assert.doesNotMatch(service, /p_frequencia|certificado|financeiro/);
  assert.match(wrapper, /student\.status === 'ATIVO'/);
  assert.match(certificateForm, /dados pessoais/);
  assert.match(certificateForm, /envio\.current\.referencia, envio\.current\.id/);
});
