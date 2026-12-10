import assert from 'node:assert/strict';
import test from 'node:test';
import { getLivreSignatureY } from './livre-signature-position.ts';

const course = { modalidade: 'LIVRE', polo_id: 'polo', curso_id: 'curso' };
const offsets = { 'polo:curso': 6.5 };
const front = { page: 'frente', type: 'signature', y: 82 };

test('desloca linha, rótulo e imagem juntos apenas na frente do curso e polo configurados', () => {
  assert.equal(getLivreSignatureY(front, course, offsets), 88.5);
  assert.equal(getLivreSignatureY({ ...front, type: 'signatureImage', y: 74 }, course, offsets), 80.5);
  for (const block of [{ ...front, type: 'text' }, { ...front, page: 'verso' }]) {
    assert.equal(getLivreSignatureY(block, course, offsets), 82);
  }
  for (const other of [{ ...course, polo_id: 'outro' }, { ...course, curso_id: 'outro' }, { ...course, modalidade: 'EAD' }]) {
    assert.equal(getLivreSignatureY(front, other, offsets), 82);
  }
});

test('usa a posição original quando o modelo não tem um deslocamento aplicável', () => {
  for (const invalid of [undefined, {}, { 'polo:curso': NaN }, { 'polo:curso': 24 }]) {
    assert.equal(getLivreSignatureY(front, course, invalid), front.y);
  }
});
