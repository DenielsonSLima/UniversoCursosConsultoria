import assert from "node:assert/strict";
import {
  isMercadoPagoOrderNotice,
  resolveMercadoPagoOrderNotice,
} from "./mercado-pago-order-notice.ts";

const orderId = "ORD01M28P44G5FG8RJPM579EH56FV";
const path = "https://example.com/payment-gateway-webhook/mercado_pago";
const request = (query: string, requestId = "mp-request-1") =>
  new Request(`${path}?${query}`, { headers: { "x-request-id": requestId } });

Deno.test("Orders usa identidade do recurso e entrega vinculadas à assinatura", () => {
  const req = request(`environment=production&type=order&data.id=${orderId}`);
  const payload = {
    id: "unsigned-notification",
    type: "order",
    data: { id: orderId },
  };
  assert.equal(
    isMercadoPagoOrderNotice(new URL(req.url).searchParams, payload),
    true,
  );
  assert.deepEqual(resolveMercadoPagoOrderNotice(req, payload), {
    id: orderId,
    environment: "production",
    eventId: `order:${orderId}:mp-request-1`,
  });
});

Deno.test("Orders recusa identidade ausente, divergente ou ambígua", () => {
  const payload = { type: "order", data: { id: orderId } };
  const query = `environment=sandbox&type=order&data.id=${orderId}`;
  for (
    const req of [
      request("environment=sandbox&type=order"),
      request(`type=order&data.id=${orderId}`),
      request(`${query}&environment=production`),
      request(`${query}&data.id=${orderId}`),
      request(query, ""),
      request(query.replace(orderId, `${orderId}B`)),
    ]
  ) {
    assert.equal(resolveMercadoPagoOrderNotice(req, payload), null);
  }
});

Deno.test("Orders não captura Payment ou Merchant Order existente", () => {
  for (const type of ["payment", "merchant_order"]) {
    const req = request(`type=${type}&data.id=11235`);
    assert.equal(
      isMercadoPagoOrderNotice(new URL(req.url).searchParams, { type }),
      false,
    );
  }
});
