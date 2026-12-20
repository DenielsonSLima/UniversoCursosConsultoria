import assert from 'node:assert/strict';
import {TextDecoder} from 'node:util';
import {createNationalProductionRelayTransport,assertProductionRelayConfig,APPROVED_PRODUCTION_RELAY_URLS} from './production-relay.ts';
Deno.test('production relay permits only the configured recovery previews',()=>{
  assert.deepEqual(APPROVED_PRODUCTION_RELAY_URLS,[
    'https://universo-cursos-consultoria-git-5420cb-denielson-limas-projects.vercel.app/api/nfse-production-relay',
    'https://universo-cursos-consultoria-6w67gc985-denielson-limas-projects.vercel.app/api/nfse-production-relay',
    'https://universo-cursos-consultoria-qsnk8l1zn-denielson-limas-projects.vercel.app/api/nfse-production-relay',
  ]);
  for(const url of APPROVED_PRODUCTION_RELAY_URLS)assert.doesNotThrow(()=>assertProductionRelayConfig({url,key:'11'.repeat(32)}));
  assert.throws(()=>assertProductionRelayConfig({url:'https://universo-cursos-consultoria-arbitrary.vercel.app/api/nfse-production-relay',key:'11'.repeat(32)}));
  assert.throws(()=>assertProductionRelayConfig({url:APPROVED_PRODUCTION_RELAY_URLS[1]+'?target=other',key:'11'.repeat(32)}));
});
Deno.test('production relay permits numeric GET event sequence1 without widening POST or origins',async()=>{
  const url='https://universo-cursos-consultoria-test-fixture.vercel.app/api/nfse-production-relay';
  const key='2'.repeat(50);const requests:string[]=[];
  const transport=createNationalProductionRelayTransport({url,key:'11'.repeat(32)},
    {certificatePem:'SYNTHETIC_CERTIFICATE',chainPem:'SYNTHETIC_CHAIN',privateKeyPem:'SYNTHETIC_PRIVATE'},
    {approvedUrls:[url],fetch:(async(target,init)=>{
      assert.equal(target,url);const body=JSON.parse(new TextDecoder().decode(init?.body as Uint8Array));
      assert.equal(body.method,'GET');requests.push(body.path);
      return Response.json({status:404,bodyBase64:btoa('{}')});
    }) as typeof fetch});
  try{
    for(const sequence of ['1','001'])await transport.request('GET',`/nfse/${key}/eventos/101101/${sequence}`);
    assert.deepEqual(requests,[`/nfse/${key}/eventos/101101/1`,`/nfse/${key}/eventos/101101/001`]);
    for(const sequence of ['1000','-1','1?other=2']){
      await assert.rejects(transport.request('GET',`/nfse/${key}/eventos/101101/${sequence}`),/UNSUPPORTED_RELAY_ROUTE/);
    }
    await assert.rejects(transport.request('POST',`/nfse/${key}/eventos/101101/1`,'{}'),/UNSUPPORTED_RELAY_ROUTE/);
    await assert.rejects(transport.request('POST',`/nfse/${key}/eventos`,'{}'),/RELAY_POST_NOT_AUTHORIZED/);
    assert.equal(requests.length,2);
  }finally{transport.close();}
});

Deno.test('NT009 signs the selected layout in the request and rejects malformed keys or mixed routes before fetch', async () => {
  const url = APPROVED_PRODUCTION_RELAY_URLS[0], key = '1'.repeat(45) + 'Z1BC0';
  const calls: string[] = [];
  const client = (schemaVersion?: '1.01' | '1.02') => createNationalProductionRelayTransport({ url, key: '11'.repeat(32) },
    { certificatePem: 'SYNTHETIC', chainPem: '', privateKeyPem: 'SYNTHETIC' },
    { schemaVersion, fetch: (async (_target, init) => {
      const command = JSON.parse(new TextDecoder().decode(init?.body as Uint8Array));
      assert.equal(command.schemaVersion, '1.02');
      calls.push(command.path);
      return Response.json({ status: 200, bodyBase64: btoa('{}') });
    }) as typeof fetch });
  const legacy = client(), current = client('1.02');
  try {
    await current.request('GET', `/nfse/${key}`);
    await current.request('GET', `/nfse/${key}/eventos/101101/1`);
    await assert.rejects(legacy.request('GET', `/nfse/${key}`), /UNSUPPORTED_RELAY_ROUTE/);
    for (const path of ['/v2/nfse', '/swagger/v1/swaggerXjson', '/nfse/' + key.toLowerCase(), '/nfse/' + 'X'.repeat(50)]) {
      await assert.rejects(current.request('GET', path), /UNSUPPORTED_RELAY_ROUTE/);
    }
    await assert.rejects(current.request('POST', `/nfse/${key}/eventos`, '{}'), /RELAY_POST_NOT_AUTHORIZED/);
    assert.equal(calls.length, 2);
  } finally { legacy.close(); current.close(); }
});
