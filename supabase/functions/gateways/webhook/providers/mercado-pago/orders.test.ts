import assert from "node:assert/strict";
import type { GatewayWebhookContext } from "../../types.ts";
import {
  getVerifiedMercadoPagoOrderSnapshot,
  MercadoPagoOrderRetryError,
  reconcileMercadoPagoOrder,
} from "./orders.ts";
import { normalizeMercadoPagoOrderSnapshot } from "./orders-validation.ts";

const ORDER = "ORD01M28P44G5FG8RJPM579EH56FV";
const PAYMENT = "PAY01M28P44GDSD4JYTSK5SYZT6BH";
const RECEIVABLE = "585201f5-45f9-43c4-89ca-79db5fa55830";
const binding = {
  environment: "production" as const,
  orderId: ORDER,
  receivableId: RECEIVABLE,
  merchantId: "123456789",
  applicationId: "12345678912345",
  paymentId: PAYMENT,
  amount: "99.90",
  installments: 3,
};
const orderFor = () => ({
  id: ORDER,
  type: "online",
  user_id: binding.merchantId,
  integration_data: { application_id: binding.applicationId },
  country_code: "BRA",
  external_reference: RECEIVABLE,
  total_amount: "99.90",
  total_paid_amount: "108.37" as string | null,
  last_updated_date: "2026-11-29T15:20:03.429237Z",
  status: "processed",
  status_detail: "accredited",
  payer: { email: "synthetic@example.com" },
  transactions: {
    payments: [{
      id: PAYMENT,
      amount: "99.90",
      paid_amount: "108.37" as string | null,
      status: "processed",
      status_detail: "accredited",
      payment_method: {
        id: "master",
        type: "credit_card",
        installments: 3,
        token: "synthetic-token",
      },
    }],
    refunds: [] as Array<{ amount: string }>,
    chargebacks: [] as Array<{ transaction_id: string; status: string }>,
  },
});

Deno.test("valida order e transação sem misturar juros e principal", () => {
  const normalized = normalizeMercadoPagoOrderSnapshot(orderFor(), binding);
  assert.equal(normalized.baseCents, 9990);
  assert.equal(normalized.paidCents, 10837);
  assert.equal(normalized.settledAt, "2026-11-29T15:20:03.429Z");
  assert.doesNotMatch(
    JSON.stringify(normalized),
    /synthetic-token|synthetic@example/,
  );
});

Deno.test("recusa divergência de identidade, ambiente, moeda, valor e parcelas", () => {
  const order = orderFor();
  for (
    const [field, value] of [
      ["id", "ORD000000000000"],
      ["external_reference", ORDER],
      ["user_id", "999999"],
      ["integration_data", { application_id: "000000" }],
      ["total_amount", "99.89"],
      ["country_code", "MEX"],
      ["currency_id", "ARS"],
      ["live_mode", false],
    ]
  ) {
    assert.throws(() =>
      normalizeMercadoPagoOrderSnapshot(
        { ...order, [field as string]: value },
        binding,
      )
    );
  }
  for (
    const [field, value] of [
      ["amount", "99.91"],
      ["id", "PAY000000000000"],
      ["payment_method", { type: "credit_card", installments: 12 }],
      ["payment_method", { type: "debit_card", installments: 3 }],
    ]
  ) {
    order.transactions.payments = [
      { ...orderFor().transactions.payments[0], [field as string]: value },
    ];
    assert.throws(() => normalizeMercadoPagoOrderSnapshot(order, binding));
  }
});

Deno.test("somente total creditado confirmado baixa, estornos e valores menores vão à revisão", () => {
  const order = orderFor();
  const payment = order.transactions.payments[0];
  payment.status_detail = "in_process";
  assert.throws(
    () => normalizeMercadoPagoOrderSnapshot(order, binding),
    /mesma baixa/,
  );
  payment.status_detail = "accredited";
  payment.paid_amount = "99.89";
  const underpaid = normalizeMercadoPagoOrderSnapshot(order, binding);
  assert.equal(underpaid.reviewReason, "order_paid_amount_inconsistent");
  assert.equal(underpaid.settledAt, null);
  order.transactions.refunds.push({ amount: "0.01" });
  assert.equal(
    normalizeMercadoPagoOrderSnapshot(order, binding).reviewReason,
    "order_partially_refunded",
  );
});

Deno.test("contestação dentro de transactions impede baixa mesmo com status creditados", () => {
  const order = orderFor();
  order.transactions.chargebacks.push({
    transaction_id: PAYMENT,
    status: "in_process",
  });
  const snapshot = normalizeMercadoPagoOrderSnapshot(order, binding);
  assert.equal(snapshot.reviewReason, "order_charged_back");
  assert.equal(snapshot.settledAt, null);
  assert.equal(snapshot.terminalNoCharge, false);
});

const rejectedOrder = (status = "failed") => {
  const order = orderFor();
  order.status = status;
  order.status_detail = status;
  order.total_paid_amount = "0.00";
  const payment = order.transactions.payments[0];
  payment.status = status;
  payment.status_detail = status;
  payment.paid_amount = "0.00";
  return order;
};

Deno.test("liberação exige dois estados terminais sem retry e os dois valores pagos iguais a zero", () => {
  for (const status of ["failed", "canceled", "expired"]) {
    assert.equal(
      normalizeMercadoPagoOrderSnapshot(rejectedOrder(status), binding)
        .terminalNoCharge,
      true,
    );
  }
  for (const value of [null, "0.01"]) {
    const orderWithoutTotal = rejectedOrder();
    orderWithoutTotal.total_paid_amount = value;
    assert.equal(
      normalizeMercadoPagoOrderSnapshot(orderWithoutTotal, binding)
        .terminalNoCharge,
      false,
    );
    const orderWithoutPayment = rejectedOrder();
    orderWithoutPayment.transactions.payments[0].paid_amount = value;
    assert.equal(
      normalizeMercadoPagoOrderSnapshot(orderWithoutPayment, binding)
        .terminalNoCharge,
      false,
    );
  }
  const order = rejectedOrder();
  order.transactions.payments[0].status_detail = "waiting_retry";
  assert.equal(
    normalizeMercadoPagoOrderSnapshot(order, binding).terminalNoCharge,
    false,
  );
  order.transactions.payments[0].status_detail = "failed";
  order.transactions.refunds.push({ amount: "0.01" });
  assert.equal(
    normalizeMercadoPagoOrderSnapshot(order, binding).terminalNoCharge,
    false,
  );
});

const webhookFixture = (
  order: unknown,
  projection: Record<string, unknown> = {
    projection: "settled",
    localStatus: "PAGO",
  },
) => {
  const settlementInputs: Array<Record<string, unknown>> = [];
  const query = (data: unknown) => {
    const operation = {
      select: () => operation,
      eq: () => operation,
      maybeSingle: () => Promise.resolve({ data, error: null }),
    };
    return operation;
  };
  const context: GatewayWebhookContext = {
    admin: {
      from: (table: string) => {
        if (table === "payment_gateway_credentials") {
          return query({
            metadata: {
              merchantId: binding.merchantId,
              applicationId: binding.applicationId,
            },
          });
        }
        assert.equal(table, "payment_gateway_transactions");
        return query({
          receivable_id: RECEIVABLE,
          payment_method: "CREDIT_CARD",
          amount: binding.amount,
          installments: binding.installments,
          raw_payload: {
            resourceType: "order",
            orderId: ORDER,
            externalReference: RECEIVABLE,
            merchantId: binding.merchantId,
            applicationId: binding.applicationId,
            paymentId: PAYMENT,
          },
        });
      },
      rpc: (name: string, params: Record<string, unknown>) => {
        if (name === "payment_gateway_get_secret") {
          assert.equal(
            params.p_secret_name,
            "payment_gateway_mercado_pago_production_access_token",
          );
          return Promise.resolve({ data: "authorized-fixture", error: null });
        }
        assert.equal(name, "mercado_pago_reconcile_order");
        settlementInputs.push(params);
        return Promise.resolve({ data: projection, error: null });
      },
    },
    supabaseUrl: "https://example.com",
    providerCode: "mercado_pago",
    environment: "production",
    eventId: "order-notification",
    payload: { status: "refunded" },
    remotePaymentId: ORDER,
    resourceKind: "order",
  };
  const request: typeof fetch = (input, init) => {
    assert.equal(
      String(input),
      `https://api.mercadopago.com/v1/orders/${ORDER}`,
    );
    assert.equal(init?.method, "GET");
    assert.equal(
      new Headers(init?.headers).get("Authorization"),
      "Bearer authorized-fixture",
    );
    return Promise.resolve(Response.json(order));
  };
  return { context, request, settlementInputs };
};

Deno.test("reconcilia somente estado do GET autenticado e repassa snapshot limitado à baixa", async () => {
  const { context, request, settlementInputs } = webhookFixture(orderFor());
  const result = await reconcileMercadoPagoOrder(context, ORDER, request);
  assert.equal(result.projection, "settled");
  assert.equal(settlementInputs.length, 1);
  assert.equal(settlementInputs[0].p_receivable_id, RECEIVABLE);
  assert.equal(settlementInputs[0].p_environment, "production");
  assert.doesNotMatch(
    JSON.stringify(settlementInputs),
    /synthetic-token|synthetic@example/,
  );
});

Deno.test("crédito técnico conciliado aguarda confirmação do cancelamento bancário", async () => {
  const { context, request, settlementInputs } = webhookFixture(orderFor(), {
    projection: "awaiting_banese_cancellation",
    localStatus: "PENDENTE",
  });
  const result = await reconcileMercadoPagoOrder(context, ORDER, request);
  assert.equal(result.projection, "awaiting_banese_cancellation");
  assert.equal(result.localStatus, "PENDENTE");
  assert.equal(result.terminalNoCharge, false);
  assert.equal(result.ignored, false);
  assert.equal(settlementInputs.length, 1);
});

Deno.test("não chama baixa se a identidade fornecida por Orders é diferente", async () => {
  const { context, request, settlementInputs } = webhookFixture({
    ...orderFor(),
    external_reference: ORDER,
  });
  await assert.rejects(
    () => reconcileMercadoPagoOrder(context, ORDER, request),
    /canônica/,
  );
  assert.equal(settlementInputs.length, 0);
});

Deno.test("pede reentrega se o webhook chegou antes do vínculo da order", async () => {
  const { context } = webhookFixture(orderFor());
  context.admin.from = (table: string) => {
    assert.equal(table, "payment_gateway_transactions");
    const operation = {
      select: () => operation,
      eq: () => operation,
      maybeSingle: () => Promise.resolve({ data: null, error: null }),
    };
    return operation;
  };
  await assert.rejects(
    () =>
      reconcileMercadoPagoOrder(context, ORDER, () => {
        assert.fail("Não consulta o provedor antes do vínculo local");
      }),
    (error: unknown) =>
      error instanceof MercadoPagoOrderRetryError && error.statusCode === 503,
  );
});

Deno.test("consulta verificada é leitura e só a baixa que aceitou o estado confirma liberação", async () => {
  const { context, request, settlementInputs } = webhookFixture(
    rejectedOrder(),
    {
      projection: "observed",
      terminalNoCharge: true,
    },
  );
  const verified = await getVerifiedMercadoPagoOrderSnapshot(
    context,
    ORDER,
    request,
  );
  assert.equal(verified.snapshot.terminalNoCharge, true);
  assert.equal(settlementInputs.length, 0);
  assert.equal(
    (await reconcileMercadoPagoOrder(context, ORDER, request)).terminalNoCharge,
    true,
  );

  const released = webhookFixture(rejectedOrder(), {
    projection: "released",
    terminalNoCharge: false,
  });
  assert.equal(
    (await reconcileMercadoPagoOrder(released.context, ORDER, released.request))
      .terminalNoCharge,
    false,
  );
});
