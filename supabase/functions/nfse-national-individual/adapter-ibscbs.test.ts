import assert from "node:assert/strict";
import {
  assessIndividualDps,
  buildIndividualDps,
  individualPublicPayload,
} from "./adapter.ts";
import { queueDeclaredIbsCbs } from "./adapter-ibscbs.ts";
import { reviewedDeclaredIbsFixture, reviewedIndividualFixture } from "./adapter.fixture.ts";
import { createProductionSchemaValidator } from "../_shared/nfse-national/production-schema.ts";
import { buildNationalDps } from "../_shared/nfse-national/dps.ts";
import { createProductionNumericSeriesCompatibilityValidator } from "../_shared/nfse-national/production-schema.ts";
import { createNationalProductionIssuer } from "../_shared/nfse-national/production.ts";
import { withProductionTestCertificate } from "../_shared/nfse-national/production.test-fixtures.ts";
import type { IndividualRow } from "./handler.ts";
const definition = (row: IndividualRow) =>
  (row.snapshot.model as { definition: Record<string, unknown> }).definition;

function scheduled(competence: string, regime: unknown, declared = false) {
  const row = declared ? reviewedDeclaredIbsFixture() : reviewedIndividualFixture();
  row.issuedAt = competence + "T12:00:00-03:00";
  Object.assign(row.snapshot.command as object, { competenceDate: competence, serviceDate: competence });
  Object.assign(definition(row).peopleOptions as object, { recipientIsDestination: true });
  if (regime !== undefined) Object.assign(row.snapshot.configuration as object, { ibsCbsRegime: regime });
  return row;
}

Deno.test("calendar evaluates each service competence and preserves voluntary disclosures on both layouts", async () => {
  const schema = createProductionSchemaValidator();
  const missing = "FISCAL_IBSCBS_REQUIRED_FOR_COMPETENCE";
  const pending = "FISCAL_IBSCBS_REGIME_REQUIRED";
  for (const regime of [undefined, null, "SIMPLES", "REGULAR"]) {
    const transition = regime === "SIMPLES" ? null : regime === "REGULAR" ? missing : pending;
    for (const [day, expected] of [
      ["2026-12-31", null], ["2027-01-01", transition], ["2027-02-28", transition],
      ["2027-03-01", missing], ["2028-01-01", missing],
    ] as const) {
      const row = scheduled(day, regime);
      for (const layout of ["1.01", "1.02"] as const) {
        const decision = assessIndividualDps(row, undefined, layout);
        assert.deepEqual(decision, { available: expected === null, reason: expected }, day + " " + regime);
        const declared = buildIndividualDps(scheduled(day, regime, true), undefined, layout);
        assert.equal(declared.ibscbs?.classificationCode, "000001");
      }
      const input = buildIndividualDps(scheduled(day, regime, true), undefined, "1.02");
      const { xml } = buildNationalDps(input);
      assert.match(xml, /<IBSCBS>/);
      assert.doesNotMatch(xml, /ibsCbsRegime|regApIBSCBSSN|gTribSN/);
      await schema.validate(xml, "DPS_v1.02.xsd", "PRODUCAO");
      if (expected === null) {
        const optional = buildNationalDps(buildIndividualDps(row, undefined, "1.02")).xml;
        assert.doesNotMatch(optional, /<IBSCBS>/);
        await schema.validate(optional, "DPS_v1.02.xsd", "PRODUCAO");
      }
    }
  }
});

Deno.test("a malformed regime or a browser/model override cannot grant a transition exception", () => {
  for (const invalid of ["", "simples", "1", 1, false, {}, []]) {
    const row = scheduled("2027-01-01", invalid);
    assert.equal(assessIndividualDps(row).reason, "FISCAL_IBSCBS_REGIME_REQUIRED");
  }
  const row = scheduled("2027-01-01", null);
  Object.assign(row.snapshot.command as object, { ibsCbsRegime: "SIMPLES" });
  definition(row).ibsCbsRegime = "SIMPLES";
  assert.equal(assessIndividualDps(row).reason, "FISCAL_IBSCBS_REGIME_REQUIRED");
  const invalidDay = scheduled("2027-02-29", "SIMPLES");
  Object.assign(definition(invalidDay).peopleOptions as object, { competenceMode: "FIXED_DATE", competenceDate: "2027-02-29" });
  assert.equal(assessIndividualDps(invalidDay).reason, "INVALID_DATE");
});

Deno.test("March issuance of a February academic receipt uses its frozen February competence", () => {
  const row = scheduled("2027-02-28", "SIMPLES");
  row.issuedAt = "2027-03-01T10:15:00-03:00";
  const command = row.snapshot.command as Record<string, unknown>;
  Object.assign(command.source as object, { kind: "ACADEMIC_QUEUE" });
  Object.assign(row.snapshot.source as object, {
    kind: "ACADEMIC_QUEUE", preparation: { payment_month: "2027-02" },
    reviewBasis: { basis: { financial: { currentReceipts: [{ paymentDate: "2027-02-28" }] } } },
  });
  assert.equal(assessIndividualDps(row, undefined, "1.02").available, true);
  const march = scheduled("2027-03-01", "SIMPLES");
  Object.assign(definition(march).peopleOptions as object, { competenceMode: "FIXED_DATE", competenceDate: "2027-03-01" });
  assert.equal(assessIndividualDps(march).reason, "FISCAL_IBSCBS_REQUIRED_FOR_COMPETENCE");
});

Deno.test("reviewed IBS declaration preserves all explicit model choices in the production layout", async () => {
  const row = reviewedDeclaredIbsFixture();
  const input = buildIndividualDps(row);
  assert.deepEqual(input.ibscbs, {
    personalUse: "1",
    operationCode: "030101",
    recipientIsAcquirer: true,
    cst: "000",
    classificationCode: "000001",
  });
  assert.equal(input.review.ibscbs, "DECLARED_CONFIRMED");
  assert.equal(input.values.issRate, undefined);
  const document = buildNationalDps(input);
  assert.equal(
    document.xml.includes(
      "<IBSCBS><finNFSe>0</finNFSe><indFinal>1</indFinal><cIndOp>030101</cIndOp><indDest>0</indDest>",
    ),
    true,
  );
  assert.equal(
    document.xml.includes(
      "<valores><trib><gIBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib></gIBSCBS></trib></valores></IBSCBS>",
    ),
    true,
  );
  assert.equal(document.xml.includes("<tpOper>"), false);
  assert.equal(document.xml.includes("<tpEnteGov>"), false);
  assert.equal((document.xml.match(/<finNFSe>/g) || []).length, 1);
  const schema = createProductionNumericSeriesCompatibilityValidator();
  await schema.validate(document.xml, "DPS_v1.01.xsd", "PRODUCAO");
  assert.deepEqual(individualPublicPayload(row).ibsCbs, {
    included: true,
    cst: "000",
    classificationCode: "000001",
    operationIndicatorCode: "030101",
    recipientSameAsAcquirer: true,
    personalUse: true,
    governmentPurchase: false,
  });
});

Deno.test("production prepares and signs the declared IBS group without omission or a network request", async () => {
  await withProductionTestCertificate(async (credential) => {
    const input = buildIndividualDps(reviewedDeclaredIbsFixture());
    const issuer = createNationalProductionIssuer({
      credential,
      signatureProfile: "RSA_SHA1_LEGACY",
      schema: createProductionNumericSeriesCompatibilityValidator(),
      assertLiveContract() {},
      transport: {
        async request() {
          throw new Error("No network during prepare");
        },
      },
    });
    const prepared = await issuer.prepare(
      input,
      buildNationalDps(input).referenceId,
    );
    assert.equal(
      prepared.signedDpsXml.includes(
        "<gIBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib></gIBSCBS>",
      ),
      true,
    );
    assert.equal(prepared.input.review.ibscbs, "DECLARED_CONFIRMED");
  });
});

Deno.test("IBS declaration rejects missing mandatory choices, unknown classification and contradictory dependent groups", () => {
  for (
    const mutate of [
      (d: Record<string, unknown>) => {
        d.operationIndicatorCode = "";
      },
      (d: Record<string, unknown>) => {
        (d.peopleOptions as Record<string, unknown>).recipientIsDestination =
          null;
      },
      (d: Record<string, unknown>) => {
        (d.additionalOptions as { people: Record<string, unknown> }).people
          .personalUse = null;
      },
      (d: Record<string, unknown>) => {
        (d.valuesOptions as { ibscbs: Record<string, unknown> }).ibscbs
          .classificationCode = "999999";
      },
      (d: Record<string, unknown>) => {
        (d.valuesOptions as { ibscbs: Record<string, unknown> }).ibscbs
          .regularTaxation = { cst: "000", classificationCode: "000001" };
      },
    ]
  ) {
    const row = reviewedDeclaredIbsFixture();
    mutate(definition(row));
    assert.equal(assessIndividualDps(row).available, false);
  }
  const row = reviewedDeclaredIbsFixture();
  assert.throws(
    () => queueDeclaredIbsCbs(definition(row), "2024-01-01"),
    /FISCAL_IBSCBS_CLASSIFICATION_REVIEW_REQUIRED/,
  );
});

Deno.test("a fixed profile cannot override the establishment in the public preview or the signed DPS", () => {
  for (const layout of ["1.01", "1.02"] as const) {
    for (const config of [
      { opSimpNac: "1", regApTribSN: null }, { opSimpNac: "2", regApTribSN: null },
      { regApTribSN: "2" }, { regApTribSN: "3" }, { regEspTrib: "6" },
    ]) {
      const row = scheduled("2027-01-01", "SIMPLES", true);
      const model = definition(row);
      Object.assign(model.peopleOptions as object, { simpleNationalOption: "3", simpleNationalAssessment: "1" });
      Object.assign((model.valuesOptions as { iss: object }).iss, { specialTaxRegime: "0" });
      assert.equal(assessIndividualDps(row, undefined, layout).available, true);
      Object.assign(row.snapshot.configuration as object, config);
      assert.equal(assessIndividualDps(row, undefined, layout).reason, "FISCAL_UNIT_PROFILE_MISMATCH");
      assert.throws(() => buildIndividualDps(row, undefined, layout));
      assert.equal(individualPublicPayload(row).opSimpNac, (row.snapshot.configuration as Record<string, unknown>).opSimpNac);
    }
  }
});
