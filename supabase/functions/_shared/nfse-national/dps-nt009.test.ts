import assert from 'node:assert/strict';
import { buildNationalDps } from './dps.ts';
import type { NationalDpsInput } from './dps.types.ts';
import { productionFixture, withProductionTestCertificate } from './production.test-fixtures.ts';
import { createProductionNumericSeriesCompatibilityValidator, createProductionSchemaValidator } from './production-schema.ts';
import { signNationalXml, verifyNationalXml } from './signature.ts';

const official = createProductionSchemaValidator();
const compatibility = createProductionNumericSeriesCompatibilityValidator();

function student(): NationalDpsInput {
  const input = productionFixture();
  input.schemaVersion = '1.02';
  input.recipient.taxId = { type: 'CPF', value: '00000000000' };
  input.review.ibscbs = 'DECLARED_CONFIRMED';
  input.ibscbs = { personalUse: '1', operationCode: '030101', recipientIsAcquirer: true,
    cst: '000', classificationCode: '000001' };
  return input;
}

Deno.test('NT009 places purpose, destination, NBS and confirmed IBS/CBS in the official production sequence', async () => {
  const input = student();
  const before = globalThis.structuredClone(input);
  const dps = buildNationalDps(input);
  assert.deepEqual(input, before);
  assert.equal(dps.schemaVersion, '1.02');
  assert.match(dps.xml, /<DPS [^>]*versao="1\.02">/);
  assert(dps.xml.includes('<tpEmit>1</tpEmit><finNFSe>0</finNFSe><cLocEmi>'));
  assert(dps.xml.includes('</toma><indDest>0</indDest><serv>'));
  assert(dps.xml.includes('<cNBS>122020000</cNBS><xDescServ>'));
  assert(dps.xml.includes('<IBSCBS><indFinal>1</indFinal><cIndOp>030101</cIndOp><valores><trib>' +
    '<CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS/></trib></valores></IBSCBS>'));
  assert(!dps.xml.includes('<gIBSCBS>'));
  await official.validate(dps.xml, 'DPS_v1.02.xsd', 'PRODUCAO');
  await compatibility.validate(dps.xml, 'DPS_v1.02.xsd', 'PRODUCAO');
  const legacy = buildNationalDps({ ...input, schemaVersion: '1.01' });
  assert.equal(dps.referenceId, legacy.referenceId);
  assert.deepEqual(legacy, buildNationalDps({ ...input, schemaVersion: undefined }));
  await compatibility.validate(legacy.xml, 'DPS_v1.01.xsd', 'PRODUCAO');
  await assert.rejects(official.validate(legacy.xml.replace('versao="1.01"', 'versao="1.02"'),
    'DPS_v1.02.xsd', 'PRODUCAO'), /OFFICIAL_XSD_VALIDATION_FAILED/);
  await assert.rejects(compatibility.validate(dps.xml, 'DPS_v1.01.xsd', 'PRODUCAO'), /OFFICIAL_XSD_VALIDATION_FAILED/);
});

Deno.test('NT009 checks the reviewed CST, class, detail indicator and competence without inferring a tax choice', async () => {
  const input = student();
  input.ibscbs!.classificationCode = '200001';
  assert.throws(() => buildNationalDps(input), /E0959/);
  input.ibscbs!.cst = '200';
  const reduced = buildNationalDps(input);
  assert(reduced.xml.includes('<CST>200</CST><cClassTrib>200001</cClassTrib><gIBSCBS/>'));
  await official.validate(reduced.xml, 'DPS_v1.02.xsd', 'PRODUCAO');
  delete input.ibscbs!.operationCode;
  assert.throws(() => buildNationalDps(input), /E0860/);
  input.ibscbs!.cst = '400';
  input.ibscbs!.classificationCode = '400001';
  const exempt = buildNationalDps(input);
  assert(exempt.xml.includes('<CST>400</CST><cClassTrib>400001</cClassTrib></trib>'));
  assert(!exempt.xml.includes('cIndOp') && !exempt.xml.includes('gIBSCBS'));
  await official.validate(exempt.xml, 'DPS_v1.02.xsd', 'PRODUCAO');
  input.ibscbs!.operationCode = '030101';
  assert.throws(() => buildNationalDps(input), /E0859/);
  input.ibscbs!.cst = '515';
  input.ibscbs!.classificationCode = '515001';
  assert.throws(() => buildNationalDps(input), /DEPENDENT_GROUP_UNSUPPORTED/);
  input.ibscbs!.classificationCode = '515987';
  assert.throws(() => buildNationalDps(input), /CLASSIFICATION_REVIEW_REQUIRED/);
  assert.throws(() => buildNationalDps({ ...student(), competence: '2025-12-31' }), /E0850/);
});

Deno.test('NT009 uses Anexo VII v1.03 only for operation validity and required addresses', async () => {
  const input = student();
  for (const code of ['030103', '030104', '080101', '999999']) {
    input.ibscbs!.operationCode = code;
    assert.throws(() => buildNationalDps(input), /E0901/);
  }
  input.ibscbs!.operationCode = '100401';
  assert.throws(() => buildNationalDps(input), /E0243/);
  input.ibscbs!.operationCode = '100301';
  assert.throws(() => buildNationalDps(input), /E0239/);
  input.recipient.address = { municipalityCode: '3550308', postalCode: '00000000',
    street: 'Rua Sintetica', number: '1', district: 'Centro' };
  const dps = buildNationalDps(input);
  assert(dps.xml.includes('<cMun>3550308</cMun>'));
  assert(dps.xml.includes('<cIndOp>100301</cIndOp>'));
  await official.validate(dps.xml, 'DPS_v1.02.xsd', 'PRODUCAO');
});

Deno.test('NT009 requires a reviewed destination even when IBS/CBS is explicitly omitted', async () => {
  const input: NationalDpsInput = { ...productionFixture(), schemaVersion: '1.02' };
  assert.throws(() => buildNationalDps(input), /FISCAL_IBSCBS_DESTINATION_REVIEW_REQUIRED/);
  input.recipientIsDestination = true;
  const { xml } = buildNationalDps(input);
  assert(xml.includes('</toma><indDest>0</indDest><serv>'));
  assert(!xml.includes('<IBSCBS>'));
  await official.validate(xml, 'DPS_v1.02.xsd', 'PRODUCAO');
  for (const malformed of [xml.replace('<indDest>0</indDest>', ''), xml.replace('49998</serie>', '^1$</serie>'),
    xml.replace('1.00</vServ>', '1e3</vServ>'), xml.replace('versao="1.02"', 'versao="1.01"')]) {
    await assert.rejects(compatibility.validate(malformed, 'DPS_v1.02.xsd', 'PRODUCAO'), /OFFICIAL_XSD_VALIDATION_FAILED/);
  }
});

Deno.test('NT009 refuses unsupported layouts, environments, destinations and out-of-range API series', async () => {
  const input = student();
  assert.throws(() => buildNationalDps({ ...input, environment: 'HOMOLOGACAO' }), /UNSUPPORTED_DPS_SCHEMA/);
  for (const version of ['1.03', '', null, 1.02]) {
    assert.throws(() => buildNationalDps({ ...input, schemaVersion: version } as NationalDpsInput),
      /UNSUPPORTED_PRODUCTION_LAYOUT/);
  }
  assert.throws(() => buildNationalDps({ ...input, recipientIsDestination: false } as unknown as NationalDpsInput),
    /UNSUPPORTED_DPS_DESTINATION/);
  assert.throws(() => buildNationalDps({ ...input, recipientIsDestination: true, ibscbs: null } as unknown as NationalDpsInput),
    /IBSCBS_REVIEW_REQUIRED/);
  assert.throws(() => buildNationalDps({ ...input, series: '50000' }), /PRODUCTION_API_SERIES_REQUIRED/);
  await assert.rejects(official.validate(buildNationalDps(input).xml, 'DPS_v1.02.xsd', 'HOMOLOGACAO'),
    /SCHEMA_PRODUCTION_ONLY/);
});

Deno.test('NT009 preserves a substitution reference with letters only in the official access-key positions', async () => {
  const input = student();
  const originalAccessKey = '0'.repeat(45) + 'AB42' + '0';
  input.substitution = { originalAccessKey, reasonCode: '99', reason: 'Documento sintetico para validacao local' };
  const dps = buildNationalDps(input);
  assert(dps.xml.includes(`<chSubstda>${originalAccessKey}</chSubstda>`));
  await official.validate(dps.xml, 'DPS_v1.02.xsd', 'PRODUCAO');
  assert.throws(() => buildNationalDps({ ...input, schemaVersion: '1.01' }), /INVALID_SUBSTITUTION_ACCESS_KEY/);
  input.substitution.originalAccessKey = 'X' + originalAccessKey.slice(1);
  assert.throws(() => buildNationalDps(input), /INVALID_SUBSTITUTION_ACCESS_KEY/);
});

Deno.test('NT009 validates signed student and municipal lecture DPS with an ephemeral offline certificate', async () => {
  await withProductionTestCertificate(async credential => {
    const municipal = student();
    municipal.recipient.taxId = { type: 'CNPJ', value: '00000000000000' };
    municipal.recipient.address = { municipalityCode: municipal.service.municipalityCode,
      postalCode: '00000000', street: 'Rua Sintetica', number: '1', district: 'Centro' };
    municipal.service.nbs = '122051900';
    municipal.values.totalTaxes = { mode: 'SIMPLE_NATIONAL_PERCENTAGE', percentage: '12.00' };
    for (const operationType of ['1', '4'] as const) {
      municipal.ibscbs = { ...municipal.ibscbs!, personalUse: '0', operationCode: '030102',
        governmentPurchase: { entityType: '4', operationType } };
      const dps = buildNationalDps(municipal);
      assert(dps.xml.includes(`<tpOper>${operationType}</tpOper><tpEnteGov>4</tpEnteGov><valores><trib><CST>`));
      await official.validate(dps.xml, 'DPS_v1.02.xsd', 'PRODUCAO');
      const signed = signNationalXml(dps, credential, 'RSA_SHA1_LEGACY');
      await official.validate(signed, 'DPS_v1.02.xsd', 'PRODUCAO');
      assert(verifyNationalXml(dps, signed, credential.certificatePem, 'RSA_SHA1_LEGACY'));
    }
    const dps = buildNationalDps(student());
    const signed = signNationalXml(dps, credential, 'RSA_SHA256');
    await official.validate(signed, 'DPS_v1.02.xsd', 'PRODUCAO');
    assert(verifyNationalXml(dps, signed, credential.certificatePem, 'RSA_SHA256'));
    const tampered = signed.replace('<vServ>1.00', '<vServ>2.00');
    assert(!verifyNationalXml(dps, tampered, credential.certificatePem, 'RSA_SHA256'));
  });
});
