import { requireContract } from './xml.ts';

export type ProductionLayout = '1.01' | '1.02';

/** Historical fiscal snapshots predate this field. Invalid explicit values must never select a route. */
export function productionLayout(value: unknown): ProductionLayout {
  if (value === undefined) return '1.01';
  requireContract(value === '1.01' || value === '1.02', 'UNSUPPORTED_PRODUCTION_LAYOUT');
  return value;
}

/** TSChaveNFSe, not an arbitrary sequence of 50 letters and digits. */
export function isNationalAccessKey(value: unknown, layout?: ProductionLayout): value is string {
  if (typeof value !== 'string' || value.length !== 50) return false;
  return layout === '1.01' ? /^\d{50}$/.test(value)
    : /^\d{9}[0-9A-Z]{14}\d{22}[0-9A-Z]{4}\d$/.test(value);
}
