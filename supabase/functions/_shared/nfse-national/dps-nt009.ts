import type { NationalDpsInput } from './dps.types.ts';
import { NATIONAL_IBSCBS_CLASSIFICATIONS } from './ibscbs-classifications.generated.ts';
import { digits, requireContract } from './xml.ts';

// Anexo VII v1.03.00, columns indNFSe and NFSeLocIncidIBS, SHA-256
// 95f30a44ee94adeea57fb92f3a0337b1e62fdc106f393e73894087889be9e5aa.
// The provisional service/NBS correlation (Anexo VIII) is not a validation rule.
const acquirerAddress = new Set(['010106', '100101', '100301', '100501']);
const destinationAddress = new Set(['010103', '100102', '100201', '100302', '100401', '100502', '100601']);
const nfseOperations = new Set([
  ...acquirerAddress, ...destinationAddress, '010101', '010102', '020101', '020102', '020201', '020202',
  '020301', '020401', '030101', '030102', '040101', '050101', '050102', '050201', '060101', '070101', '070102',
]);

// NT009 §2.16 and SVRS CST indicators (IndExigeTrib) for the pinned NFS-e catalog.
// Credit transfers and adjustment notes do not belong to the regular domestic profile.
const withTaxDetails = new Set(['000', '010', '011', '200', '221', '515', '550']);
const withoutTaxDetails = new Set(['400', '410', '820']);

/** The snapshot supplies every fiscal choice. Never replace a conflicting operation code. */
export function requiresNt009TaxDetails(input: NationalDpsInput, ibs: NonNullable<NationalDpsInput['ibscbs']>): boolean {
  requireContract(input.competence >= '2026-01-01', 'E0850');
  const cst = digits(ibs.cst, 3);
  requireContract(digits(ibs.classificationCode, 6).startsWith(cst), 'E0959');
  const classification = NATIONAL_IBSCBS_CLASSIFICATIONS.find(row =>
    row.nfse && row.cst === cst && row.classificationCode === ibs.classificationCode &&
    [row.cstValidFrom, row.validFrom].every((start: string | null) => !start || start.slice(0, 10) <= input.competence) &&
    [row.cstValidUntil, row.validUntil].every((end: string | null) => !end || end.slice(0, 10) >= input.competence));
  requireContract(classification, 'FISCAL_IBSCBS_CLASSIFICATION_REVIEW_REQUIRED');
  requireContract(!classification.regularTaxationRequired && !classification.deferralRequired,
    'FISCAL_IBSCBS_DEPENDENT_GROUP_UNSUPPORTED');
  if (withoutTaxDetails.has(cst)) {
    requireContract(ibs.operationCode === undefined, 'E0859');
    return false;
  }
  requireContract(withTaxDetails.has(cst), 'UNSUPPORTED_IBSCBS_SCENARIO');
  const code = ibs.operationCode;
  requireContract(typeof code === 'string' && code.length > 0, 'E0860');
  requireContract(nfseOperations.has(code), 'E0901');
  if (acquirerAddress.has(code)) requireContract(Boolean(input.recipient.address), 'E0239');
  // The only supported scenario has indDest=0, so both addresses are the same.
  if (destinationAddress.has(code)) requireContract(Boolean(input.recipient.address), 'E0243');
  return true;
}
