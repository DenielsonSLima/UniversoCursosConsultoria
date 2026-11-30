import { asRecord } from "./providers/mercado-pago/shared.ts";
import type { GatewayEnvironment } from "./types.ts";

export const MERCADO_PAGO_ORDER_ID = /^ORD[A-Z0-9]{8,64}$/;
const ORDER_TOPIC = /^orders?$/i;
const ORDER_ACTION = /^orders?\.[a-z_]+$/i;
const REQUEST_ID = /^[a-z0-9_-]{1,128}$/i;

export const isMercadoPagoOrderNotice = (
  params: URLSearchParams,
  payload: unknown,
) => {
  const body = asRecord(payload);
  return ORDER_TOPIC.test(params.get("type") || "") ||
    /^ORD/i.test(params.get("data.id") || "") ||
    ORDER_TOPIC.test(String(body.type || "")) ||
    ORDER_ACTION.test(String(body.action || "")) ||
    /^ORD/i.test(String(asRecord(body.data).id || ""));
};

export const resolveMercadoPagoOrderNotice = (
  req: Request,
  payload: unknown,
) => {
  const params = new URL(req.url).searchParams;
  const ids = params.getAll("data.id");
  const environments = params.getAll("environment");
  const id = ids[0]?.toUpperCase() || "";
  const environment = environments[0];
  const requestId = req.headers.get("x-request-id")?.trim() || "";
  if (
    ids.length !== 1 || !MERCADO_PAGO_ORDER_ID.test(id) ||
    environments.length !== 1 ||
    (environment !== "production" && environment !== "sandbox") ||
    !REQUEST_ID.test(requestId)
  ) return null;

  const bodyId = asRecord(asRecord(payload).data).id;
  if (bodyId !== undefined && String(bodyId).toUpperCase() !== id) return null;
  return {
    id,
    environment: environment as GatewayEnvironment,
    // The resource and request IDs participate in the HMAC. Treat the
    // unsigned body only as a hint and never let it choose a journal ID.
    eventId: `order:${id}:${requestId}`,
  };
};
