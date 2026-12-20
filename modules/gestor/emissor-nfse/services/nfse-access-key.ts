import { NfseContractError } from './nfse.errors';

// TSChaveNFSe 1.02 includes numeric 1.01 keys. Only the federal registration
// and the four-character random code may contain uppercase letters.
const ACCESS_KEY = /^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$/;

export function isNfseAccessKey(value: unknown): value is string {
  return typeof value === 'string' && ACCESS_KEY.test(value);
}

export function parseNfseAccessKey(value: unknown): string {
  if (!isNfseAccessKey(value)) throw new NfseContractError();
  return value;
}
