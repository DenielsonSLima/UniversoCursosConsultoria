import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createProductionRelayHandler } from '../../../internal/integracoes/nfse-production-relay/handler.js';
import { createProductionRelayTransport } from '../../../internal/integracoes/nfse-production-relay/transport.js';
import { APPROVED_PRODUCTION_RELAY_URLS } from '../_shared/nfse-national/production-relay.ts';
import { syntheticProductionEvent, withProductionTestCertificate } from '../_shared/nfse-national/production.test-fixtures.ts';
import { pilotAccessKey, syntheticAuthorizedNote } from '../_shared/nfse-national/pilot-fixtures.ts';
import { decodeFiscalXml, encodeFiscalXml } from '../_shared/nfse-national/pilot-codec.ts';
import type { NationalDpsInput } from '../_shared/nfse-national/dps.types.ts';
import { reconcileSubmittedOperation } from '../nfse-reconciliation-worker/executor.ts';
import { reviewedDeclaredIbsFixture } from './adapter.fixture.ts';
import type { IndividualCommand } from './contract.ts';
import type { CancellationRow } from './handler.ts';
import { createIndividualRuntime } from './runtime.ts';

// Deliberately synthetic. The real SEFIN contract still requires a fresh authenticated read.
function simulatedSpecification() {
  const schema = (...names: string[]) => ({
    type: 'object', required: names,
    properties: Object.fromEntries(names.map(name => [name, { type: name === 'tipoAmbiente' ? 'integer' : 'string' }])),
  });
  const body = (name: string) => [{ in: 'body', required: true, schema: schema(name) }];
  const event = { schema: schema('tipoAmbiente', 'versaoAplicativo', 'dataHoraProcessamento', 'eventoXmlGZipB64') };
  return { swagger: '2.0', basePath: '/v2', paths: {
    '/nfse': { post: { parameters: body('dpsXmlGZipB64'), responses: {
      201: { schema: schema('tipoAmbiente', 'idDps', 'chaveAcesso', 'nfseXmlGZipB64') },
    } } },
    '/dps/{id}': { get: { responses: { 200: { schema: schema('tipoAmbiente', 'idDps', 'chaveAcesso') } } } },
    '/nfse/{chaveAcesso}': { get: { responses: { 200: { schema: schema('tipoAmbiente', 'nfseXmlGZipB64') } } } },
    '/nfse/{chaveAcesso}/eventos': { post: { parameters: body('pedidoRegistroEventoXmlGZipB64'), responses: { 201: event } } },
    '/nfse/{chaveAcesso}/eventos/{tipoEvento}/{numSeqEvento}': { get: { responses: { 200: event } } },
  } };
}

const accessKey = pilotAccessKey.slice(0, 40) + '49998AB9X0';
const eventPath = '/nfse/' + accessKey + '/eventos';
const eventMetadata = { tipoAmbiente: 1, versaoAplicativo: 'OFFLINE', dataHoraProcessamento: '2026-11-10T18:00:00Z' };

function simulatedSefin(credential: { certificatePem: string; privateKeyPem: string }, calls: string[]) {
  const base = 'https://sefin.nfse.gov.br/v2';
  let note = '', event = '';
  const fakeHttps = (url: string, options: { method: string }, callback: (res: EventEmitter) => void) => {
    assert(url.startsWith(base + '/'));
    const path = url.slice(base.length);
    const route = options.method + ' ' + path;
    calls.push(route);
    let body: Record<string, string> = {};
    const req = new EventEmitter();
    const reply = (statusCode: number, data: unknown) => {
      const res = Object.assign(new EventEmitter(), { statusCode });
      callback(res);
      res.emit('data', JSON.stringify(data));
      res.emit('end');
    };
    return Object.assign(req, {
      write(value: string) { body = JSON.parse(value); },
      end() {
        if (route === 'GET /swagger/docs/v1') return reply(200, simulatedSpecification());
        if (route.startsWith('GET /dps/')) {
          return note ? reply(200, { tipoAmbiente: 1, idDps: 'NFS' + accessKey, chaveAcesso: accessKey }) : reply(404, {});
        }
        if (route === 'POST /nfse') {
          const dps = decodeFiscalXml(body.dpsXmlGZipB64);
          assert(dps.includes('<IBSCBS>') && dps.includes('<cIndOp>030101</cIndOp>'));
          note = syntheticAuthorizedNote(dps, credential, accessKey, '1.02');
          req.emit('error', new Error('Simulated connection loss after processing'));
          return;
        }
        if (route === 'GET /nfse/' + accessKey) return reply(200, { tipoAmbiente: 1, nfseXmlGZipB64: encodeFiscalXml(note) });
        if (route === 'GET ' + eventPath + '/101101/1') {
          return event ? reply(200, { ...eventMetadata, eventoXmlGZipB64: encodeFiscalXml(event) }) : reply(404, eventMetadata);
        }
        if (route === 'POST ' + eventPath) {
          const request = decodeFiscalXml(body.pedidoRegistroEventoXmlGZipB64);
          event = syntheticProductionEvent(request, accessKey, '101101', credential, '1.02');
          // An acknowledgement alone must cause a GET of the registered event.
          return reply(201, eventMetadata);
        }
        throw new Error('Unexpected simulated route');
      },
    });
  };
  return createProductionRelayTransport(fakeHttps as unknown as Parameters<typeof createProductionRelayTransport>[0]);
}

Deno.test({
  name: 'NT009 offline: HMAC relay, response loss, GET-only reconciliation and cancellation after layout rollback',
  permissions: { net: false, read: 'inherit', write: 'inherit', run: 'inherit' },
  async fn() {
    await withProductionTestCertificate(async credential => {
      const row = reviewedDeclaredIbsFixture();
      row.nt009Ready = true;
      const issuer = { cnpj: '0'.repeat(14) };
      Object.assign(row.snapshot.issuer as object, issuer);
      row.expiresAt = '2099-01-01T00:00:00Z';
      const actor = 'synthetic-actor';
      const cmd: IndividualCommand = { scope: { contextKey: 'local', poloId: 'test', environment: 'PRODUCAO', month: '2026-11' },
        action: 'ISSUE', requestId: 'issue', previewId: row.previewId, confirmed: true };
      const relay = { url: APPROVED_PRODUCTION_RELAY_URLS[0], key: '31'.repeat(32) };
      const calls: string[] = [];
      const handler = createProductionRelayHandler({
        env: { VERCEL_ENV: 'preview', NFSE_PRODUCTION_RELAY_KEY: relay.key },
        transport: simulatedSefin(credential, calls),
      });
      const material = { ...credential, chainPem: '' };
      const runtime = (newIssueLayout: string) => createIndividualRuntime({
        newIssueLayout, authorize: async () => actor, respond: () => new Response(), rateLimited: () => false,
        rpc: async (name, args) => {
          if (name === 'nfse_individual_operation_internal') {
            assert.equal(args.p_action, 'READ');
            return { data: row, error: null };
          }
          if (name === 'get_nfse_production_relay_config_internal') return { data: relay, error: null };
          assert.equal(name, 'get_nfse_production_material_internal');
          return { data: { actorId: actor, ...cmd.scope, configurationVersion: row.configurationVersion, issuer,
            certificate: { notBefore: '2020-01-01', expiresAt: '2099-01-01', fingerprint: row.certificateFingerprint },
            material }, error: null };
        },
      });
      const issue = runtime('1.02'), cancel = runtime('1.01');
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        assert.equal(url, relay.url);
        return handler(new Request(url, init));
      };
      try {
        const ready = await issue.dependencies.capability(cmd, actor, row);
        assert(ready.available, ready.reason || 'Unavailable');
        const prepared = await issue.dependencies.prepare(cmd, actor, row);
        const input = prepared.fiscalInput as NationalDpsInput;
        assert.equal(input.schemaVersion, '1.02');
        assert.equal(input.review.ibscbs, 'DECLARED_CONFIRMED');
        Object.assign(row, prepared, { dispatch: true });
        const pending = await issue.dependencies.execute(cmd, actor, row, false);
        assert.equal(pending.state, 'AWAITING_CONFIRMATION');
        const result = await reconcileSubmittedOperation({
          targetKind: 'ISSUE', operation: { input, dpsId: prepared.dpsId, signedDpsXml: prepared.signedDpsXml },
          issuerCnpj: issuer.cnpj, credential: material, relay,
        });
        assert(result.state === 'AUTHORIZED');
        assert.equal(result.accessKey, accessKey);
        Object.assign(row, { state: result.state, result, authorizedXml: result.authorizedXml, dispatch: false });
        const eventRow: CancellationRow = {
          previewId: row.previewId, cancelPreviewId: 'cancel', state: 'PREVIEWED', dispatch: false, accessKey,
          number: result.number, reasonCode: '1', justification: 'Teste de cancelamento em ambiente simulado',
          eventReferenceId: 'PRE' + accessKey + '101101', occurredAt: '2026-11-10T15:00:00-03:00',
          issuerCnpj: issuer.cnpj, eventInput: null, signedEventXml: null, result: null, expiresAt: row.expiresAt,
        };
        const cancelCmd = { ...cmd, action: 'CANCEL' as const, cancelPreviewId: eventRow.cancelPreviewId };
        const preparedEvent = await cancel.dependencies.prepareCancellation(cancelCmd, actor, eventRow);
        assert.equal((preparedEvent.eventInput as { schemaVersion?: string }).schemaVersion, '1.02');
        Object.assign(eventRow, preparedEvent, { dispatch: true });
        const cancelled = await cancel.dependencies.executeCancellation(cancelCmd, actor, eventRow, false);
        assert.equal(cancelled.state, 'CANCELLED');
        assert.deepEqual(calls, [
          'GET /swagger/docs/v1', 'GET /dps/' + prepared.dpsId, 'POST /nfse',
          'GET /swagger/docs/v1', 'GET /dps/' + prepared.dpsId, 'GET /nfse/' + accessKey,
          'GET ' + eventPath + '/101101/1', 'POST ' + eventPath, 'GET ' + eventPath + '/101101/1',
        ]);
      } finally {
        globalThis.fetch = originalFetch;
        issue.close();
        cancel.close();
      }
    });
  },
});
