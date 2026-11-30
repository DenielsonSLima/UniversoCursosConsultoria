import assert from "node:assert/strict";
import {
  duplicateWebhookEventAction,
  duplicateWebhookHttpStatus,
  finishGatewayWebhookEvent,
  GATEWAY_WEBHOOK_PROCESSING_LEASE_MS,
  webhookReviewMarker,
} from "./event-idempotency.ts";

Deno.test("duplicata em processamento recebe status retentavel", () => {
  assert.equal(duplicateWebhookHttpStatus(true), 503);
  assert.equal(duplicateWebhookHttpStatus(false), 200);
});

const NOW_MS = Date.UTC(2026, 6, 21, 12, 0, 0);

Deno.test("evento de webhook ja processado recebe apenas confirmacao", () => {
  assert.equal(
    duplicateWebhookEventAction({ processed: true }, NOW_MS),
    "acknowledge",
  );
});

Deno.test("evento de webhook anteriormente falho permanece retentavel", () => {
  assert.equal(
    duplicateWebhookEventAction({
      processed: false,
      processing_error: "timeout",
      processed_at: new Date(NOW_MS - 1000).toISOString(),
      received_at: new Date(NOW_MS - 2000).toISOString(),
    }, NOW_MS),
    "retry",
  );
});

Deno.test("duplicata nao reprocessa evento que ainda esta em andamento", () => {
  assert.equal(
    duplicateWebhookEventAction({
      processed: false,
      processing_error: null,
      processed_at: null,
      received_at: new Date(NOW_MS - 1000).toISOString(),
    }, NOW_MS),
    "processing",
  );
});

Deno.test("evento abandonado pode repetir depois da janela de processamento", () => {
  assert.equal(
    duplicateWebhookEventAction({
      processed: false,
      processing_error: null,
      processed_at: null,
      received_at: new Date(
        NOW_MS - GATEWAY_WEBHOOK_PROCESSING_LEASE_MS,
      ).toISOString(),
    }, NOW_MS),
    "retry",
  );
});

Deno.test("resultado que exige revisao deixa marcador duravel no journal", () => {
  assert.equal(
    webhookReviewMarker({
      reviewRequired: true,
      reviewReason: "payment_partially_refunded",
      receivableId: "receivable-1",
    }),
    "REVIEW_REQUIRED | payment_partially_refunded | receivable_id=receivable-1",
  );
  assert.equal(webhookReviewMarker({ reviewRequired: false }), null);
  assert.equal(webhookReviewMarker(null), null);
});

Deno.test("finalização depende do mesmo lease do evento", async () => {
  const leaseAt = new Date(NOW_MS).toISOString();
  const claim = {
    providerCode: "mercado_pago",
    environment: "sandbox",
    eventId: "order:event",
    leaseAt,
  };
  let heldLease = leaseAt;
  let recorded: unknown = null;
  const admin = {
    from(table: string) {
      assert.equal(table, "payment_gateway_webhook_events");
      return {
        update(result: unknown) {
          const filters = new Map<string, unknown>();
          const query = {
            eq(field: string, value: unknown) {
              filters.set(field, value);
              return query;
            },
            select: () => query,
            maybeSingle() {
              assert.deepEqual(Object.fromEntries(filters), {
                provider_code: "mercado_pago",
                environment: "sandbox",
                event_id: "order:event",
                received_at: leaseAt,
                processed: false,
              });
              const ownsLease = filters.get("received_at") === heldLease;
              if (ownsLease) recorded = result;
              return Promise.resolve({
                data: ownsLease ? { id: "event-row" } : null,
                error: null,
              });
            },
          };
          return query;
        },
      };
    },
  };
  assert.equal(
    await finishGatewayWebhookEvent(admin, claim, {
      processed: true,
      processingError: null,
    }),
    true,
  );
  const completed = recorded;
  heldLease = new Date(NOW_MS + 1000).toISOString();
  assert.equal(
    await finishGatewayWebhookEvent(admin, claim, {
      processed: false,
      processingError: "original request timed out",
    }),
    false,
  );
  assert.equal(recorded, completed);
});
