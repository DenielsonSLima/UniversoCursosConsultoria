import assert from "node:assert/strict";
import { adminForBaneseReservation, makeBaneseTitleResponse, validInput } from "../banese/core/adapter-test-fixtures.ts";
import { BANESE_DOCUMENT_FIXTURE as sample } from "../banese/internal/testing/document-fixture.ts";
import { normalizeBanesePixFromResponse } from "../banese/core/adapter/boleto-pix-response.ts";
import { buildBanesePixPayloadFixture } from "../banese/internal/testing/pix-fixture.ts";
import { createBank } from "./bank.ts";
import { type Context, type Intent, ReviewRequired } from "./activation.ts";

Deno.test("retomada do acordo compara o Pix com os dois retornos originais sem repetir emissão", async () => {
  const amount = 149.9;
  const dueDate = "2031-08-15";
  const identity = makeBaneseTitleResponse(amount, dueDate);
  const pixPayload = buildBanesePixPayloadFixture("ACORDO", amount);
  const otherPix = buildBanesePixPayloadFixture("OUTRO", amount);
  const { pixEncodedImage } = await normalizeBanesePixFromResponse({ QrCode: pixPayload }, amount);
  const context = { runtime: { convenio:sample.beneficiary.agreement, agency:sample.beneficiary.agency,
    account:sample.beneficiary.account, issuerPoloId:sample.receivableId },
    payerDocument:validInput.payer.document } as Context;
  const intent: Intent = { mode:"GET_ONLY",
    receivable: { id:sample.receivableId, valor:amount, data_vencimento:dueDate,
      gateway_financial_terms:{nominalAmount:amount,dueDate}, gateway_boleto_nosso_numero:sample.ourNumber,
      gateway_boleto_convenio:context.runtime.convenio, gateway_submission_status:"API_AMBIGUOUS",
      gateway_submission_channel:"API" },
    creationResponse:{response:{request:{ ...identity, QuantidadeDiasBaixaDevolucao:60 },
      creationResponse:identity,pixPayload,pixEncodedImage}} };
  const bank = createBank(adminForBaneseReservation(true) as never, "https://test.invalid/");
  const original = globalThis.fetch;
  let operations = 0;
  try {
    for (const mode of ["omitted", "different", "no-identity", "short"]) {
      globalThis.fetch = (async (input, init) => {
        const url = String(input);
        if (url.includes("/autenticacao/")) return Response.json({ access_token:"test",token_type:"Bearer" });
        if (init?.method && init.method !== "GET") operations++;
        if (url.endsWith("/pagamentos/efetivados")) return Response.json({
          ...(mode === "no-identity" ? {} : identity), PagamentosEfetivados:[],
          ...(mode === "different" ? { QrCode:otherPix } : {}),
        });
        return Response.json({ ...identity, DataLimitePagamento:mode === "short" ? "2031-09-14" : "2031-10-14",
          ...(mode === "different" ? { QrCode:pixPayload } : {}) });
      }) as typeof fetch;
      const result = bank.issue(context, intent, async () => { operations++; });
      if (mode === "omitted") assert.equal((await result).pixPayload, pixPayload);
      else await assert.rejects(result, ReviewRequired);
    }
    assert.equal(operations, 0);
  } finally { globalThis.fetch = original; }
});
