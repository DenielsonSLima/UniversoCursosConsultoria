// deno-lint-ignore no-import-prefix
import { createClient } from "npm:@supabase/supabase-js@2.106.1";
import { createCertificateHandler } from "./handler.ts";

const url = Deno.env.get("SUPABASE_URL")?.trim();
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
const client = url && serviceKey
  ? createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  : null;
const BUCKET = "velho-chico-run-certificates";

Deno.serve(createCertificateHandler({
  turnstileSecret: Deno.env.get("TURNSTILE_SECRET_KEY")?.trim() ?? "",
  rateLimitSecret: Deno.env.get("VELHO_CHICO_RATE_LIMIT_SECRET")?.trim() ||
    serviceKey || "",
  async rateLimit(key, limit, windowSeconds, signal) {
    if (!client) throw new Error("service unavailable");
    const { data, error } = await client.rpc("consume_portal_auth_rate_limit", {
      p_bucket_key: key,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    }).retry(false).abortSignal(
      AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    );
    const row = Array.isArray(data) ? data[0] : data;
    if (error || typeof row?.allowed !== "boolean") {
      throw new Error("rate limit unavailable");
    }
    return {
      allowed: row.allowed,
      retryAfterSeconds: Number(row.retry_after_seconds),
    };
  },
  async findCertificate(firstName, cpf, signal) {
    if (!client) throw new Error("service unavailable");
    const { data, error } = await client.rpc(
      "find_velho_chico_run_certificate",
      {
        p_primeiro_nome: firstName,
        p_cpf: cpf,
      },
    ).retry(false).abortSignal(
      AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    );
    if (error || (data !== null && typeof data !== "string")) {
      throw new Error("lookup unavailable");
    }
    return data;
  },
  async downloadPdf(objectName, signal) {
    if (!client) throw new Error("service unavailable");
    const { data, error } = await client.storage.from(BUCKET).download(
      objectName,
      {},
      {
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      },
    );
    if (error || !data) throw new Error("document unavailable");
    return data;
  },
}));
