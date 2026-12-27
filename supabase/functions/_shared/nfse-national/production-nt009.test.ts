import assert from 'node:assert/strict';
import { createNationalProductionIssuer } from './production.ts';
import { createNationalProductionCancellation } from './production-cancellation.ts';
import { createProductionNumericSeriesCompatibilityValidator } from './production-schema.ts';
import { productionFixture, cancellationFixture, syntheticProductionEvent,
  withProductionTestCertificate } from './production.test-fixtures.ts';
import { pilotAccessKey, syntheticAuthorizedNote } from './pilot-fixtures.ts';
import { isNationalAccessKey, productionLayout } from './layout.ts';
import { buildNationalDps } from './dps.ts';
import { decodeFiscalXml, encodeFiscalXml } from './pilot-codec.ts';
import { buildIndividualDps, assessIndividualDps } from '../../nfse-national-individual/adapter.ts';
import { reviewedDeclaredIbsFixture, reviewedIndividualFixture } from '../../nfse-national-individual/adapter.fixture.ts';

const layout = '1.02';
const key = pilotAccessKey.slice(0, 40) + '49998A0Z19';
const schema = createProductionNumericSeriesCompatibilityValidator();
const json = (value: unknown, status = 200) => ({ status, body: new TextEncoder().encode(JSON.stringify(value)) });
const input = () => ({ ...productionFixture(), schemaVersion: layout, recipientIsDestination: true } as const);

Deno.test('NT009 accepts letters only in prescribed positions and never guesses a layout', () => {
  assert.equal(productionLayout(undefined), '1.01');
  for (const value of [null, '1.03', 'v2', 1.02, '']) assert.throws(() => productionLayout(value));
  assert(isNationalAccessKey(key, layout));
  assert.equal(isNationalAccessKey(key, '1.01'), false);
  assert(isNationalAccessKey(pilotAccessKey, layout));
  for (const bad of [key.toLowerCase(), key + '\n', 'X' + key.slice(1), key.slice(0, 49) + 'A',
    key.slice(0, 44) + 'Z' + key.slice(45), 'A'.repeat(50)]) assert(!isNationalAccessKey(bad));
});

Deno.test('adapter requires explicit destination and preserves approved service and tax codes', async () => {
  const row = reviewedDeclaredIbsFixture();
  const old = buildIndividualDps(row);
  const updated = buildIndividualDps(row, undefined, layout);
  assert.equal(old.schemaVersion, undefined);
  assert.deepEqual(updated.ibscbs, old.ibscbs);
  assert.deepEqual(updated.service, old.service);
  assert.equal(updated.recipientIsDestination, true);
  await schema.validate(buildNationalDps(updated).xml, 'DPS_v1.02.xsd', 'PRODUCAO');
  const noTax = reviewedIndividualFixture();
  assert.equal(assessIndividualDps(noTax, undefined, layout).reason, 'FISCAL_IBSCBS_DESTINATION_REVIEW_REQUIRED');
  const model = noTax.snapshot.model as {definition: {peopleOptions: Record<string, unknown>}};
  model.definition.peopleOptions.recipientIsDestination = true;
  assert.equal(assessIndividualDps(noTax, undefined, layout).available, true);
  noTax.issuedAt = '2027-01-01T12:00:00-03:00';
  Object.assign(noTax.snapshot.command as object, { competenceDate: '2027-01-01', serviceDate: '2027-01-01' });
  assert.equal(assessIndividualDps(noTax, undefined, layout).reason, 'FISCAL_IBSCBS_REGIME_REQUIRED');
  Object.assign(noTax.snapshot.configuration as object, { ibsCbsRegime: 'SIMPLES' });
  assert.equal(assessIndividualDps(noTax, undefined, layout).available, true);
});

Deno.test('NT009 signs and reads a matching authorization, recovers an existing DPS and never repeats POST', async () => {
  await withProductionTestCertificate(async credential => {
    const data = input();
    const id = buildNationalDps(data).referenceId;
    for (const mode of ['authorized', 'timeout', 'duplicate', 'wrong series', 'numeric', 'wrong version']) {
      const calls: string[] = [];
      const accessKey = mode === 'wrong series' ? key.slice(0, 40) + '12345A0Z19'
        : mode === 'numeric' ? key.slice(0, 45) + '12349' : key;
      const reference = { tipoAmbiente: 1, chaveAcesso: accessKey, idDps: 'NFS' + accessKey };
      let xml = '';
      const issuer = createNationalProductionIssuer({
        schemaVersion: layout, schema, credential, signatureProfile: 'RSA_SHA1_LEGACY', assertLiveContract() {},
        transport: { async request(method, path, body) {
          calls.push(method + ' ' + path);
          if (method === 'GET' && path === '/dps/' + id) return xml ? json(reference) : json({}, 404);
          if (method === 'GET') {
            assert.equal(path, '/nfse/' + accessKey);
            return json({ tipoAmbiente: 1, nfseXmlGZipB64: encodeFiscalXml(xml) });
          }
          const signed = decodeFiscalXml(JSON.parse(body!).dpsXmlGZipB64);
          xml = syntheticAuthorizedNote(signed, credential, accessKey, mode === 'wrong version' ? '1.01' : layout);
          if (mode === 'timeout') throw new Error('Offline simulated timeout');
          if (mode === 'duplicate') return json({ tipoAmbiente: 1, idDps: id, erros: [{ Codigo: 'E0014' }] }, 400);
          return json({ ...reference, nfseXmlGZipB64: encodeFiscalXml(xml) }, 201);
        } },
      });
      const prepared = await issuer.prepare(data, id);
      const first = await issuer.issue(prepared);
      const mismatch = mode.startsWith('wrong');
      assert.equal(first.state, mismatch || mode === 'timeout' ? 'AWAITING_CONFIRMATION' : 'AUTHORIZED',
        mode + ': ' + ('code' in first ? first.code : first.state));
      const recovered = await issuer.reconcile(prepared);
      assert.equal(recovered.state, mismatch ? 'AWAITING_CONFIRMATION' : 'AUTHORIZED');
      if (recovered.state === 'AUTHORIZED') assert.equal(recovered.accessKey, accessKey);
      assert.equal(calls.filter(call => call.startsWith('POST')).length, 1);
      assert.deepEqual(calls.slice(-2), ['GET /dps/' + id, 'GET /nfse/' + accessKey]);
      const count = calls.length;
      assert.equal((await issuer.issue({ ...prepared, input: productionFixture() })).state, 'BLOCKED');
      assert.equal(calls.length, count);
    }
  });
});

Deno.test('NT009 cancellation enforces signed PRE, registered EVT and GET-only reconciliation', async () => {
  await withProductionTestCertificate(async credential => {
    let xml = '';
    const calls: string[] = [];
    const metadata = { tipoAmbiente: 1, versaoAplicativo: 'TEST', dataHoraProcessamento: '2026-11-10T18:00:00Z' };
    const executor = createNationalProductionCancellation({
      credential, schema, schemaVersion: layout, signatureProfile: 'RSA_SHA1_LEGACY',
      assertLiveContract() {}, assertCancellationAllowed() {},
      eventContract: { requestProperty: 'pedidoRegistroEventoXmlGZipB64', listProperty: null,
        xmlProperty: 'eventoXmlGZipB64', eventIdProperty: null, responseMode: 'SINGLE_EVENT', lookupSequence: '001' },
      transport: { async request(method, path, body) {
        calls.push(method + ' ' + path);
        if (method === 'POST') {
          const signed = decodeFiscalXml(JSON.parse(body!).pedidoRegistroEventoXmlGZipB64);
          xml = syntheticProductionEvent(signed, key, '101101', credential, layout);
        }
        return xml ? json({ ...metadata, eventoXmlGZipB64: encodeFiscalXml(xml) }, method === 'POST' ? 201 : 200)
          : json(metadata, 404);
      } },
    });
    const prepared = await executor.prepare({ ...cancellationFixture(key), schemaVersion: layout });
    assert.equal(prepared.eventReferenceId, 'PRE' + key + '101101');
    const result = await executor.cancel(prepared);
    assert.equal(result.state, 'CONFIRMED', 'code' in result ? result.code : result.state);
    if (result.state === 'CONFIRMED') assert.equal(result.eventId, 'EVT' + key + '101101001');
    assert.equal((await executor.reconcile(prepared)).state, 'CONFIRMED');
    xml = xml.replace('versao="1.02"', 'versao="1.01"');
    assert.equal((await executor.reconcile(prepared)).state, 'AWAITING_CONFIRMATION');
    assert.deepEqual(calls.filter(call => call.startsWith('POST')), ['POST /nfse/' + key + '/eventos']);
  });
});
