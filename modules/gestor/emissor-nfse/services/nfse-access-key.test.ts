import assert from 'node:assert/strict';
import test from 'node:test';
import { operationReference } from '../emissao/nfse-operation.contract';
import { assertNfseDownloadSelection } from '../emitidas/nfse-download.core';
import { accessKey as modelAccessKey } from '../modelos/services/nfse-model-additional.schema';
import { accountingFixture } from '../../relatorios/nfse/nfse-accounting.fixture';
import { parseNfseAccountingReport } from '../../relatorios/nfse/nfse-accounting.types';
import { danfseConsultationUrl } from '../visualizador/danfse.types';
import { isNfseAccessKey, parseNfseAccessKey } from './nfse-access-key';

const key = '280340122' + 'AB123456000100' + '0000000000025' + '2612' + '00900' + 'A7Z1' + '0';
const id = '00000000-0000-4000-8000-000000000001';
const operation = { operationId: id, requestId: id, state: 'AUTHORIZED', number: '25' };
const selection = { id, status: 'EMITIDA' as const, number: '25' };

test('TSChaveNFSe preserves legacy and NT009 keys across documents, downloads, models and accounting', () => {
  for (const accessKey of ['1'.repeat(50), key, key.replace('AB', '12'), key.replace('A7Z1', '3333')]) {
    assert.equal(parseNfseAccessKey(accessKey), accessKey);
    assert.equal(operationReference({ ...operation, accessKey }).accessKey, accessKey);
    assert.equal(modelAccessKey(accessKey), accessKey);
    assert.equal(danfseConsultationUrl(accessKey), `https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=${accessKey}`);
    const report = accountingFixture();
    report.pages[0][0].accessKey = accessKey;
    assert.equal(parseNfseAccountingReport(report, report.scope).pages[0][0].accessKey, accessKey);
    for (const format of ['xml', 'pdf'] as const) {
      assertNfseDownloadSelection(report.scope, [{ ...selection, accessKey }], format);
    }
  }
});

test('only the 14 registration characters and four random characters may be uppercase letters', () => {
  for (let i = 0; i < key.length; i++) {
    const edited = key.slice(0, i) + 'X' + key.slice(i + 1);
    assert.equal(isNfseAccessKey(edited), (i >= 9 && i < 23) || (i >= 45 && i < 49), `position ${i + 1}`);
  }
  for (const accessKey of [key.toLowerCase(), key.slice(1), key + '1', 'NFS' + key, key + '\n',
    key.replace('Z', '/'), key.replace('A7Z1', 'A 71'), key.slice(0, -1) + 'A']) {
    assert.equal(isNfseAccessKey(accessKey), false);
    assert.throws(() => operationReference({ ...operation, accessKey }));
    assert.throws(() => modelAccessKey(accessKey));
    assert.throws(() => danfseConsultationUrl(accessKey));
    const report = accountingFixture();
    report.pages[0][0].accessKey = accessKey;
    assert.throws(() => parseNfseAccountingReport(report, report.scope));
    assert.throws(() => assertNfseDownloadSelection(report.scope, [{ ...selection, accessKey }], 'xml'));
  }
  for (const value of [null, undefined, 123, [key], { key }]) assert.throws(() => parseNfseAccessKey(value));
});
