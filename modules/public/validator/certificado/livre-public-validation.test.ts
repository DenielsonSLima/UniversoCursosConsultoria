import assert from 'node:assert/strict';
import { mapCanonicalValidationRecord } from '../validator.mapper.ts';

declare const Deno: {
  readTextFile: (path: string | URL) => Promise<string>;
  test: (name: string, testFunction: () => void | Promise<void>) => void;
};

const code = 'CERTIFICADO-LIVRE-TESTE';
const canonical = {
  type: 'certificado_livre',
  code,
  status: 'ACTIVE',
  schemaVersion: 1,
  livreCertificateProfileVersion: 1,
  visibleFields: [
    'institutionName', 'issuedAt', 'studentName', 'maskedStudentCpf',
    'academicPeriodStart', 'academicPeriodEnd', 'academicWorkloadHours',
  ],
  studentName: 'Pessoa Fictícia d’Ávila-Teste',
  maskedStudentCpf: '***.***.***-00',
  academicPeriodStart: '2026-11-23',
  academicPeriodEnd: '2026-11-29',
  academicWorkloadHours: 40,
  issuedAt: '2026-12-05T02:00:00Z',
};

const map = (overrides: Record<string, unknown> = {}) => {
  const value = mapCanonicalValidationRecord({ ...canonical, ...overrides }, code);
  assert.ok(value && 'studentName' in value);
  return value;
};

const projection = (value: ReturnType<typeof map>) => (
  'livreCertificate' in value ? value.livreCertificate : undefined
);

Deno.test('Livre ativo exibe nome integral autorizado, CPF mínimo e datas civis separadas da emissão', () => {
  const result = map();
  assert.equal(result.studentName, canonical.studentName);
  assert.equal(result.maskedCpf, '***.***.***-00');
  assert.deepEqual(projection(result)?.academicPeriod, { start: '23/11/2026', end: '29/11/2026' });
  assert.equal(result.issuedAt, '04/12/2026');
  assert.equal(result.schemaVersion, 1);
  assert.equal(projection(result)?.academicWorkloadHours, 40);
});

Deno.test('projeção Livre exige cada campo no perfil público e nunca usa CPF legado como fallback', () => {
  const result = map({
    visibleFields: ['institutionName', 'issuedAt', 'studentCpf', 'academicPeriodStart'],
    studentCpf: '000.000.000-00',
  });
  assert.equal(result.visibleFields.includes('studentName'), false);
  assert.equal(result.visibleFields.includes('studentCpf'), false);
  assert.equal(result.maskedCpf, '***.***.***-**');
  assert.deepEqual(projection(result), {
    studentName: null, maskedStudentCpf: null, academicPeriod: null,
    academicWorkloadHours: null,
  });
});

Deno.test('carga horária exige inteiro positivo e permanece opcional no perfil Livre', () => {
  assert.equal(projection(map({ academicWorkloadHours: 2_147_483_647 }))?.academicWorkloadHours, 2_147_483_647);
  for (const academicWorkloadHours of [undefined, null, '40', 0, -1, 3.5, NaN, Infinity, 2_147_483_648]) {
    const result = map({ academicWorkloadHours });
    assert.equal(projection(result)?.academicWorkloadHours, null);
    assert.equal(result.studentName, canonical.studentName);
    assert.equal(result.maskedCpf, canonical.maskedStudentCpf);
  }
});

Deno.test('projeção Livre suprime PII inesperada, datas inválidas, invertidas ou sem par', () => {
  const result = map({
    studentName: 'Participante Teste 00000000000',
    maskedStudentCpf: '000.000.000-00',
    academicPeriodStart: '2026-02-30',
  });
  assert.equal(result.studentName, 'Aluno não identificado');
  assert.equal(result.maskedCpf, '***.***.***-**');
  assert.equal(result.visibleFields.includes('studentName'), false);
  assert.equal(projection(result)?.academicPeriod, null);

  for (const dates of [
    { academicPeriodStart: '2026-11-30' },
    { academicPeriodEnd: null },
    { academicPeriodStart: '2026-11-23T02:00:00Z' },
  ]) {
    assert.equal(projection(map(dates))?.academicPeriod, null);
  }
});

Deno.test('marcador diferente, Livre legado e outros estados mantêm o tratamento mascarado', () => {
  const visibleFields = ['institutionName', 'issuedAt', 'studentName'];
  const old = map({ livreCertificateProfileVersion: undefined, visibleFields });
  assert.equal(old.studentName, 'Pessoa F***');
  assert.equal(projection(old), undefined);

  const revoked = map({ status: 'REVOKED', visibleFields });
  assert.equal(revoked.studentName, 'Pessoa F***');
  assert.equal(projection(revoked), undefined);
  const expired = map({ status: 'EXPIRED', visibleFields });
  assert.equal(expired.studentName, 'Pessoa F***');
  assert.equal(projection(expired), undefined);
  const other = map({ type: 'certificado_ead', visibleFields });
  assert.equal(other.studentName, 'Pessoa F***');
  assert.equal(projection(other), undefined);

  assert.equal(mapCanonicalValidationRecord({ ...canonical, livreCertificateProfileVersion: 2 }, code), null);
  assert.equal(mapCanonicalValidationRecord({ ...canonical, type: 'certificado_ead' }, code), null);
  assert.equal(mapCanonicalValidationRecord({ ...canonical, status: 'REVOKED' }, code), null);
});

Deno.test('cartão apresenta carga horária, as três datas e consulta o endpoint público uma vez', async () => {
  const [card, service] = await Promise.all([
    Deno.readTextFile(new URL('../shared/AcademicDocumentValidationCard.tsx', import.meta.url)),
    Deno.readTextFile(new URL('../validator.service.ts', import.meta.url)),
  ]);
  assert.match(card, /Emitido em:[^\n]+result\.issuedAt/);
  assert.match(card, /Início do curso:[^\n]+academicPeriod\.start/);
  assert.match(card, /Término do curso:[^\n]+academicPeriod\.end/);
  assert.match(card, /Carga horária:[^\n]+academicWorkloadHours\.toLocaleString/);
  assert.match(card, /result\.type === 'certificado_livre' && result\.status === 'valid'/);
  assert.match(service, /supabase\.rpc\(\s*'validar_documento_por_codigo_v3'/);
  assert.equal(service.match(/validar_documento_por_codigo_v3/g)?.length, 1);
});
