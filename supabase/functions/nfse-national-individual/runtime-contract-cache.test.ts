import assert from 'node:assert/strict';
import { createIndividualRuntime } from './runtime.ts';
import { buildIndividualDps } from './adapter.ts';
import { reviewedIndividualFixture } from './adapter.fixture.ts';
import type { IndividualCommand } from './contract.ts';
import type { CancellationRow } from './handler.ts';
import type { ProductionContractEvidence } from '../_shared/nfse-national/production-live-contract.ts';
import { APPROVED_PRODUCTION_RELAY_URLS } from '../_shared/nfse-national/production-relay.ts';
const object = (types: Record<string, string>, required: string[] = []) => ({ type: 'object', required,
  properties: Object.fromEntries(Object.entries(types).map(([name, type]) => [name, { type }])) });
function evidence(): ProductionContractEvidence {
  const schemas = {
    IssueRequest: object({ dpsXmlGZipB64: 'string' }, ['dpsXmlGZipB64']),
    IssueResponse: object({ tipoAmbiente: 'integer', idDps: 'string', chaveAcesso: 'string', nfseXmlGZipB64: 'string' }),
    NoteResponse: object({ tipoAmbiente: 'integer', nfseXmlGZipB64: 'string' }),
    DpsResponse: object({ tipoAmbiente: 'integer', idDps: 'string', chaveAcesso: 'string' }),
    EventRequest: object({ pedidoRegistroEventoXmlGZipB64: 'string' }, ['pedidoRegistroEventoXmlGZipB64']),
    EventItem: object({ idEvento: 'string', eventoXmlGZipB64: 'string' }),
    EventsResponse: { type: 'object', properties: { tipoAmbiente: { type: 'integer' },
      eventos: { type: 'array', items: { $ref: '#/definitions/EventItem' } } } },
  };
  const response = (name: string) => ({ schema: { $ref: `#/definitions/${name}` } });
  const body = (name: string) => [{ in: 'body', required: true, schema: { $ref: `#/definitions/${name}` } }];
  return { environment: 'PRODUCAO', checkedAt: '2026-11-11T01:00:00Z', status: 200,
    url: 'https://sefin.nfse.gov.br/SefinNacional/swagger/docs/v1', tlsVerified: true, certificateValid: true,
    specification: { swagger: '2.0', definitions: schemas, paths: {
      '/nfse': { post: { parameters: body('IssueRequest'), responses: { 201: response('IssueResponse') } } },
      '/dps/{id}': { get: { responses: { 200: response('DpsResponse') } } },
      '/nfse/{chaveAcesso}': { get: { responses: { 200: response('NoteResponse') } } },
      '/nfse/{chaveAcesso}/eventos': {
        get: { responses: { 200: response('EventsResponse') } },
        post: { parameters: body('EventRequest'), responses: {} },
      },
    } } };
}

Deno.test('new issue configuration, prepared snapshots and cancellation keep their own Swagger evidence', async () => {
  const oldFetch = globalThis.fetch;
  const layouts: unknown[] = [];
  const actor = 'layout-test-actor', row = reviewedIndividualFixture();
  row.expiresAt = '2099-12-10T00:00:00Z';
  const model = row.snapshot.model as { definition: { peopleOptions: Record<string, unknown> } };
  model.definition.peopleOptions.recipientIsDestination = true;
  const command: IndividualCommand = { scope: { contextKey: 'layout-test', poloId: 'polo', environment: 'PRODUCAO',
    month: '2026-11' }, action: 'PREVIEW', requestId: 'request', partnerId: 'partner', modelId: 'model',
    modelVersion: 1, amount: '1.00', competenceDate: '2026-11-10', serviceDate: '2026-11-10' };
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(new globalThis.TextDecoder().decode(init?.body as Uint8Array));
    assert.equal(body.method, 'GET');
    assert.equal(body.path, '/swagger/docs/v1');
    layouts.push(body.schemaVersion);
    return Response.json({ status: 200, bodyBase64: btoa(JSON.stringify(evidence().specification)) });
  };
  const accessKey = '1'.repeat(50);
  const cancel: CancellationRow = {
    previewId: row.previewId, cancelPreviewId: 'cancel', expiresAt: row.expiresAt, state: 'PREVIEWED',
    dispatch: false, accessKey, number: '1', reasonCode: '1', justification: 'Justificativa de teste sintético',
    eventReferenceId: 'PRE' + accessKey + '101101', occurredAt: row.issuedAt, issuerCnpj: '00000000000100',
    eventInput: null, signedEventXml: null, result: null,
  };
  let ownerLayout: string | undefined;
  async function check(newIssueLayout?: string, cancellation = false) {
    const runtime = createIndividualRuntime({
      newIssueLayout, authorize: async () => actor, respond: (_r, body, status) => Response.json(body, { status }),
      rateLimited: () => false,
      rpc: async name => {
        if (name === 'nfse_individual_operation_internal') return { error: null, data: {
          ...row, state: 'AUTHORIZED', result: { accessKey }, authorizedXml: '<synthetic/>',
          fiscalInput: ownerLayout === undefined ? {} : { schemaVersion: ownerLayout },
        } };
        if (name === 'get_nfse_production_material_internal') return { error: null, data: {
          actorId: actor, ...command.scope, configurationVersion: row.configurationVersion, issuer: { cnpj: cancel.issuerCnpj },
          certificate: { fingerprint: row.certificateFingerprint, notBefore: '2020-01-01', expiresAt: '2099-12-10' },
          material: { privateKeyPem: 'SYNTHETIC', certificatePem: 'SYNTHETIC', chainPem: '' },
        } };
        assert.equal(name, 'get_nfse_production_relay_config_internal');
        return { error: null, data: { url: APPROVED_PRODUCTION_RELAY_URLS[0], key: '12'.repeat(32) } };
      },
    });
    try { return await runtime.dependencies.capability(command, actor, cancellation ? cancel : row); }
    finally { runtime.close(); }
  }
  try {
    assert.equal((await check('invalid')).reason, 'UNSUPPORTED_PRODUCTION_LAYOUT');
    assert.equal((await check()).reason, 'PRODUCTION_NT009_STORAGE_UNAVAILABLE');
    assert.equal((await check('1.01')).available, true);
    assert.equal((await check('1.02')).reason, 'PRODUCTION_NT009_STORAGE_UNAVAILABLE');
    assert.deepEqual(layouts, [undefined]);
    row.nt009Ready = true;
    assert.equal((await check()).available, true);
    assert.equal((await check('1.02')).available, true);
    assert.deepEqual(layouts, [undefined, '1.02']);
    row.fiscalInput = buildIndividualDps(row);
    row.signedDpsXml = '<synthetic/>';
    assert.equal((await check()).available, true);
    assert.equal((await check('invalid')).available, true);
    row.fiscalInput = buildIndividualDps(row, undefined, '1.02');
    assert.equal((await check('invalid')).available, true);
    assert.equal((await check('invalid', true)).available, true);
    ownerLayout = '1.02';
    assert.equal((await check('1.01', true)).available, true);
    cancel.eventInput = {};
    assert.equal((await check('1.01', true)).reason, 'PRODUCTION_EVENT_LAYOUT_MISMATCH');
    assert.deepEqual(layouts, [undefined, '1.02']);
  } finally { globalThis.fetch = oldFetch; }
});

Deno.test('runtime cache skips Swagger only: revalidates material/config each request and isolates rotations/scopes', async () => {
  const originalFetch = globalThis.fetch;
  const paths: string[] = [], rpcs: string[] = [];
  let fingerprint = 'b'.repeat(64), version = 3, relay = APPROVED_PRODUCTION_RELAY_URLS[0];
  let failFirst = false, failBoth = false, invalidCertificate = false;
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(new globalThis.TextDecoder().decode(init?.body as Uint8Array));
    assert.equal(body.method, 'GET');
    assert.match(body.path, /^\/swagger\//);
    paths.push(body.path);
    const unavailable = failBoth || (failFirst && body.path === '/swagger/docs/v1');
    return Response.json({status: unavailable ? 503 : 200,
      bodyBase64: btoa(JSON.stringify(unavailable ? {} : evidence().specification))});
  };
  const cmd: IndividualCommand = {scope:{contextKey:'cache-test-context',poloId:'cache-test-polo',
    environment:'PRODUCAO',month:'2026-11'}, action:'PREVIEW',requestId:'cache-test-request',
    partnerId:'cache-test-partner',modelId:'cache-test-model',modelVersion:1,amount:'1.00',
    competenceDate:'2026-11-10',serviceDate:'2026-11-10'};
  async function check(actor = 'cache-test-actor', command = cmd) {
    const row = reviewedIndividualFixture(); row.certificateFingerprint = fingerprint; row.configurationVersion = version;
    const runtime = createIndividualRuntime({
      newIssueLayout: '1.01',
      rpc: async (name,args) => {
        rpcs.push(name);
        if(name === 'get_nfse_production_material_internal') return {error:null,data:{
          actorId:args.p_actor_id,...command.scope,configurationVersion:version,
          issuer:{cnpj:'00000000000100'},certificate:{fingerprint,
            notBefore:'2020-01-01T00:00:00Z',expiresAt:invalidCertificate?'2020-02-01T00:00:00Z':'2030-01-01T00:00:00Z'},
          material:{certificatePem:'SYNTHETIC',chainPem:'SYNTHETIC',privateKeyPem:'SYNTHETIC'}}};
        if(name === 'get_nfse_production_relay_config_internal') return {error:null,data:{url:relay,key:'ab'.repeat(32)}};
        throw new Error('Unexpected RPC '+name);
      },authorize:async()=>actor,respond:(_r,body,status)=>Response.json(body,{status}),rateLimited:()=>false,
    });
    try { return await runtime.dependencies.capability(command,actor,row); }
    finally { runtime.close(); }
  }
  try {
    assert.equal((await check()).available,true); assert.equal(paths.length,1);
    assert.equal((await check()).available,true); assert.equal(paths.length,1);
    assert.deepEqual(rpcs, Array(2).fill(['get_nfse_production_material_internal','get_nfse_production_relay_config_internal']).flat());
    fingerprint='c'.repeat(64); assert.equal((await check()).available,true); assert.equal(paths.length,2);
    version++; assert.equal((await check()).available,true); assert.equal(paths.length,3);
    assert.equal((await check('cache-test-other-actor')).available,true); assert.equal(paths.length,4);
    assert.equal((await check('cache-test-actor',{...cmd,scope:{...cmd.scope,poloId:'other-polo'}})).available,true);
    assert.equal(paths.length,5);
    relay=APPROVED_PRODUCTION_RELAY_URLS[1]; assert.equal((await check()).available,true); assert.equal(paths.length,6);
    invalidCertificate=true; assert.equal((await check()).reason,'PRODUCTION_CERTIFICATE_EXPIRED');
    assert.equal(paths.length,6); invalidCertificate=false;
    version++; failFirst=true;
    assert.equal((await check()).available,true); assert.deepEqual(paths.slice(-2),['/swagger/docs/v1','/swagger/v1/swagger.json']);
    assert.equal(paths.length,8);
    version++; failBoth=true;
    assert.equal((await check()).reason,'PRODUCTION_MTLS_SPEC_UNVERIFIED'); assert.equal(paths.length,10);
    assert.equal((await check()).reason,'PRODUCTION_MTLS_SPEC_UNVERIFIED'); assert.equal(paths.length,12);
  } finally { globalThis.fetch = originalFetch; }
});
