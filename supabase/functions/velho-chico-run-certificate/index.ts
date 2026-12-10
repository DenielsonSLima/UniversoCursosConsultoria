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
const SIGNATURE_BUCKET = "assinaturas";
const OBJECT_NOT_FOUND = new Set([
  "404",
  "notfound",
  "not_found",
  "nosuchkey",
  "objectnotfound",
]);

function requireClient() {
  if (!client) throw new Error("service unavailable");
  return client;
}

function storageDownload(bucket: string, path: string, signal: AbortSignal) {
  return requireClient().storage.from(bucket).download(path, {}, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
}

Deno.serve(createCertificateHandler({
  turnstileSecret: Deno.env.get("TURNSTILE_SECRET_KEY")?.trim() ?? "",
  rateLimitSecret: Deno.env.get("VELHO_CHICO_RATE_LIMIT_SECRET")?.trim() ||
    serviceKey || "",
  async rateLimit(key, limit, windowSeconds, signal) {
    const { data, error } = await requireClient().rpc(
      "consume_portal_auth_rate_limit",
      {
        p_bucket_key: key,
        p_limit: limit,
        p_window_seconds: windowSeconds,
      },
    ).retry(false).abortSignal(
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
    const { data, error } = await requireClient().rpc(
      "resolve_velho_chico_run_certificate",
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
    const { data, error } = await storageDownload(BUCKET, objectName, signal);
    if (error) {
      const statusCode = String(error.statusCode ?? "").toLowerCase();
      if (error.status === 404 || OBJECT_NOT_FOUND.has(statusCode)) return null;
      throw new Error("document unavailable");
    }
    if (!data) throw new Error("document unavailable");
    return data;
  },
  async cachePdf(objectName, pdf, signal) {
    if (!url || !serviceKey) return;
    await fetch(new URL(`/storage/v1/object/${BUCKET}/${objectName}`, url), {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/pdf',
        'cache-control': 'no-store',
        'x-upsert': 'false',
      },
      body: pdf,
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    });
  },
  async startRender(objectName, signal) {
    const { data, error } = await requireClient().rpc(
      "start_velho_chico_certificate_render",
      {
        p_object_name: objectName,
      },
    ).retry(false).abortSignal(
      AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    );
    if (error || typeof data !== "string") {
      throw new Error("render unavailable");
    }
    return data;
  },
  async claimRender(ticket, signal) {
    const { data, error } = await requireClient().rpc(
      "claim_velho_chico_certificate_render",
      {
        p_ticket: ticket,
      },
    ).retry(false).abortSignal(
      AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    );
    if (error) throw new Error("render payload unavailable");
    return data;
  },
  async downloadSignature(path, signal) {
    const { data, error } = await storageDownload(
      SIGNATURE_BUCKET,
      path,
      signal,
    );
    if (error || !data) throw new Error("signature unavailable");
    return data;
  },
}));
