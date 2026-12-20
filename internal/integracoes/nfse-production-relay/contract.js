import { Buffer } from 'node:buffer';
import { RELAY_LIMITS, RelayError, parseRelayCommand } from '../nfse-relay/contract.js';

export { RELAY_LIMITS, RelayError };
export const SEFIN_PRODUCTION_BASE = 'https://sefin.nfse.gov.br/SefinNacional';
export const SEFIN_PRODUCTION_V2_BASE = 'https://sefin.nfse.gov.br/v2';
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);

/** Production has its own endpoint/key. The caller cannot supply an origin or headers. */
export function parseProductionRelayCommand(value) {
  if (!object(value) || Object.keys(value).some(key => !['method', 'path', 'fiscalBody', 'credential', 'schemaVersion'].includes(key))
    || (Object.hasOwn(value, 'schemaVersion') && !['1.01', '1.02'].includes(value.schemaVersion))
    || !['GET', 'POST'].includes(value.method) || typeof value.path !== 'string') {
    throw new RelayError('RELAY_INVALID_COMMAND');
  }
  const v2 = value.schemaVersion === '1.02';
  const note = /^\/nfse\/([^/]+)(\/eventos(?:\/\d{6}(?:\/\d{1,3})?)?)?$/.exec(value.path);
  const validNote = note && (v2
    ? /^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$/.test(note[1])
    : /^\d{50}$/.test(note[1]));
  const read = ['/swagger/docs/v1', '/swagger/v1/swagger.json'].includes(value.path)
    || (v2 ? /^\/dps\/DPS\d{7}(?:1\d{14}|2[0-9A-Z]{14})\d{20}$/ : /^\/dps\/DPS\d{42}$/).test(value.path)
    || validNote;
  const write = value.path === '/nfse' || (validNote && note[2] === '/eventos');
  if (!(value.method === 'GET' && read) && !(value.method === 'POST' && write)) {
    throw new RelayError('RELAY_ROUTE_DENIED');
  }
  if ((value.method === 'GET' && Object.hasOwn(value, 'fiscalBody')) || (value.method === 'POST'
    && (typeof value.fiscalBody !== 'string' || !value.fiscalBody.length
      || Buffer.byteLength(value.fiscalBody) > RELAY_LIMITS.requestBytes))) {
    throw new RelayError('RELAY_INVALID_FISCAL_BODY');
  }
  const { credential } = parseRelayCommand({ method: 'GET', path: '/swagger/docs/v1', credential: value.credential });
  return { method: value.method, path: value.path, credential,
    ...(v2 ? { schemaVersion: '1.02' } : {}),
    ...(value.method === 'POST' ? { fiscalBody: value.fiscalBody } : {}) };
}
