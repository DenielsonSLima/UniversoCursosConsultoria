import type { NationalHttpResponse } from '../_shared/nfse-national/mtls.ts';
import { parseFiscalJson } from '../_shared/nfse-national/pilot-codec.ts';
import { assertNationalEnvelope, readAccessKey } from '../_shared/nfse-national/pilot-response.ts';
import { NfseContractError } from '../_shared/nfse-national/xml.ts';
import { productionDpsJsonIdentityMatches } from '../_shared/nfse-national/production-json-identity.ts';
import { isNationalAccessKey, type ProductionLayout } from '../_shared/nfse-national/layout.ts';
import { validProductionDpsId } from '../_shared/nfse-national/production-relay.ts';
interface Transport { request(method: 'GET' | 'POST', path: string, body?: string): Promise<NationalHttpResponse> }
/** Independent hard gate: the background worker cannot mutate fiscal state remotely. */
export function fiscalReadOnlyTransport(transport: Transport, dpsId: string, accessKey?: string,
  schemaVersion: ProductionLayout = '1.01') {
  if (!validProductionDpsId(dpsId, schemaVersion) || accessKey !== undefined && !isNationalAccessKey(accessKey, schemaVersion)) {
    throw new NfseContractError('WORKER_IDENTITY_INVALID');
  }
  let resolvedKey = accessKey;
  return {
    async request(method: 'GET' | 'POST', path: string, body?: string): Promise<NationalHttpResponse> {
      const specification = path === '/swagger/docs/v1' || path === '/swagger/v1/swagger.json';
      const ownDps = path === `/dps/${dpsId}`;
      const ownNote = resolvedKey !== undefined && (path === `/nfse/${resolvedKey}` ||
        path === `/nfse/${resolvedKey}/eventos/101101/1` || path === `/nfse/${resolvedKey}/eventos`);
      if (method !== 'GET' || body !== undefined || !(specification || ownDps || ownNote)) throw new NfseContractError('WORKER_READ_ONLY_ROUTE');
      const response = await transport.request('GET', path);
      // Diagnostic only: status, layout and standard error-code shape; no identifiers or raw response.
      if (ownDps && response.status !== 200) {
        let codes: string[] = [];
        if (response.body.byteLength <= 65536) {
          try {
            const envelope = parseFiscalJson(response.body);
            if (Array.isArray(envelope.erros)) codes = envelope.erros
              .map(error => error?.Codigo ?? error?.codigo)
              .filter((value): value is string => typeof value === 'string' && /^E[0-9]{4}$/.test(value))
              .slice(0, 10);
          } catch { /* non-JSON responses remain identifiable by HTTP status */ }
        }
        console.info(JSON.stringify({ event: 'nfse_dps_query_diagnostic', schemaVersion, status: response.status, codes }));
      }
      if (response.status === 429) throw new NfseContractError('WORKER_RATE_LIMITED');
      if (ownDps && response.status === 200) {
        const envelope = parseFiscalJson(response.body);
        assertNationalEnvelope(envelope, 'PRODUCAO');
        if (!productionDpsJsonIdentityMatches(envelope,dpsId,schemaVersion)) throw new NfseContractError('WORKER_DPS_MISMATCH');
        const key = readAccessKey(envelope, schemaVersion);
        if (resolvedKey !== undefined && resolvedKey !== key) throw new NfseContractError('WORKER_KEY_MISMATCH');
        resolvedKey = key;
      }
      return response;
    },
  };
}
