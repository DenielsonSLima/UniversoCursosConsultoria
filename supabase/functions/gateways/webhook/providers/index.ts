import type { GatewayWebhookContext } from "../types.ts";
import { processMercadoPagoWebhook } from "./mercado-pago.ts";
import { processMercadoPagoOrderWebhook } from "./mercado-pago/orders.ts";

export const processGatewayWebhook = async (context: GatewayWebhookContext) => {
  if (context.providerCode === "mercado_pago") {
    if (context.resourceKind === "order") {
      return processMercadoPagoOrderWebhook(context);
    }
    return processMercadoPagoWebhook(context);
  }

  return {
    processed: true,
    ignored: true,
    reason: "provider_not_implemented",
  };
};
