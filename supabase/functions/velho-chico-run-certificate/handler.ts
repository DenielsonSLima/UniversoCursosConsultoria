import { isIP } from "node:net";
import { normalizeCpf } from "../_shared/whatsapp-flow/format.ts";
import {
  loadRenderPayload,
  renderCertificate,
  validRenderTicket,
} from "./render.ts";

const ALLOWED_ORIGINS = new Set([
  "https://www.universocc.com.br",
  "https://universocc.com.br",
]);
const ACTION = "velhochicorun26";
const TURNSTILE_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const BODY_LIMIT = 4096;
const PDF_LIMIT = 16 * 1024 * 1024;
const FIRST_NAME = /^\p{L}[\p{L}\p{M}'’-]{0,79}$/u;
const CPF = /^(?:[0-9]{11}|[0-9]{3}\.[0-9]{3}\.[0-9]{3}-[0-9]{2})$/;
const VERSIONED_PDF =
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{32}\.pdf$/;
const VERSIONED_PDF_LENGTH = 73;
const TEST_TURNSTILE_SECRET = /^[123]x0{31}AA$/;
const WINDOW_SECONDS = 900;
const encoder = new TextEncoder();

type RateLimit = { allowed: boolean; retryAfterSeconds: number };

export type CertificateServices = {
  cachePdf?: (objectName: string, pdf: Blob, signal: AbortSignal) => Promise<void>;
  turnstileSecret: string;
  rateLimitSecret: string;
  rateLimit: (
    key: string,
    limit: number,
    windowSeconds: number,
    signal: AbortSignal,
  ) => Promise<RateLimit>;
  findCertificate: (
    firstName: string,
    cpf: string,
    signal: AbortSignal,
  ) => Promise<string | null>;
  downloadPdf: (
    objectName: string,
    signal: AbortSignal,
  ) => Promise<Blob | null>;
  startRender: (objectName: string, signal: AbortSignal) => Promise<string>;
  claimRender: (ticket: string, signal: AbortSignal) => Promise<unknown>;
  downloadSignature: (path: string, signal: AbortSignal) => Promise<Blob>;
  fetch?: typeof fetch;
};

function responseHeaders(origin: string) {
  const headers = new Headers({
    "Cache-Control": "private, no-store, max-age=0",
    "Referrer-Policy": "no-referrer",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  });
  if (ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Expose-Headers", "Retry-After");
  }
  return headers;
}

function clientIp(request: Request) {
  const candidates = [
    request.headers.get("cf-connecting-ip"),
    request.headers.get("x-real-ip"),
    request.headers.get("x-forwarded-for")?.split(",").at(-1),
  ];
  return candidates.map((candidate) => candidate?.trim()).find((ip) =>
    ip && isIP(ip)
  ) ?? "unknown";
}

async function readJsonObject(
  request: Request,
): Promise<Record<string, unknown> | null> {
  const type = request.headers.get("content-type")?.split(";")[0].trim()
    .toLowerCase();
  if (
    type !== "application/json" || !request.body ||
    Number(request.headers.get("content-length")) > BODY_LIMIT
  ) {
    return null;
  }

  const reader = request.body.getReader();
  const decoder = new globalThis.TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > BODY_LIMIT) return null;
      raw += decoder.decode(value, { stream: true });
    }

    const input = JSON.parse(raw + decoder.decode());
    return input !== null && typeof input === "object" && !Array.isArray(input)
      ? input
      : null;
  } catch {
    return null;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function readInput(request: Request) {
  const input = await readJsonObject(request);
  if (
    typeof input?.firstName !== "string" || typeof input.cpf !== "string" ||
    typeof input.turnstileToken !== "string"
  ) return null;

  const firstName = input.firstName.normalize("NFC").trim();
  const rawCpf = input.cpf.trim();
  const cpf = CPF.test(rawCpf) ? normalizeCpf(rawCpf) : "";
  const turnstileToken = input.turnstileToken.trim();
  return FIRST_NAME.test(firstName) && cpf && turnstileToken &&
      turnstileToken.length <= 2048
    ? { firstName, cpf, turnstileToken }
    : null;
}

async function verifyChallenge(
  fetcher: typeof fetch,
  secret: string,
  token: string,
  origin: string,
  ip: string,
  signal: AbortSignal,
) {
  const body = new URLSearchParams({ secret, response: token });
  if (ip !== "unknown") body.set("remoteip", ip);
  const result = await fetcher(TURNSTILE_URL, {
    method: "POST",
    body,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!result.ok) throw new Error("challenge unavailable");

  const verification = await result.json();
  return verification?.success === true && verification.action === ACTION &&
    verification.hostname === new URL(origin).hostname;
}

export function createCertificateHandler(services: CertificateServices) {
  const fetcher = services.fetch ?? fetch;
  const rateLimitKey = services.rateLimitSecret
    ? crypto.subtle.importKey(
      "raw",
      encoder.encode(services.rateLimitSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    )
    : null;

  async function limit(
    scope: "ip" | "cpf" | "global" | "render-ip",
    identifier: string,
    maxAttempts: number,
    signal: AbortSignal,
  ) {
    if (!rateLimitKey) throw new Error("rate limit unavailable");
    const digest = await crypto.subtle.sign(
      "HMAC",
      await rateLimitKey,
      encoder.encode(`${ACTION}:${scope}:${identifier}`),
    );
    const hash = Array.from(
      new Uint8Array(digest),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    return services.rateLimit(
      `${ACTION}:${scope}:${hash}`,
      maxAttempts,
      WINDOW_SECONDS,
      signal,
    );
  }

  async function serveRenderPayload(request: Request) {
    const headers = responseHeaders("");
    const error = (status: number, code: string) =>
      Response.json({ error: code }, { status, headers });
    if (request.headers.has("origin")) return error(403, "forbidden");
    if (request.method !== "POST") {
      headers.set("Allow", "POST");
      return error(405, "method_not_allowed");
    }

    try {
      const input = await readJsonObject(request);
      if (
        !input || !validRenderTicket(input.ticket) ||
        Object.keys(input).length !== 1
      ) {
        return error(400, "invalid_input");
      }
      const signal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(12_000),
      ]);
      const rate = await limit("render-ip", clientIp(request), 600, signal);
      if (!rate.allowed) return error(429, "rate_limited");

      const payload = await services.claimRender(input.ticket, signal);
      if (payload === null) return error(404, "not_found");
      return Response.json(
        await loadRenderPayload(payload, services.downloadSignature, signal),
        { headers },
      );
    } catch {
      return error(503, "service_unavailable");
    }
  }

  return async (request: Request) => {
    if (new URL(request.url).pathname.split("/").at(-1) === "render-payload") {
      return serveRenderPayload(request);
    }

    const origin = request.headers.get("origin") ?? "";
    const headers = responseHeaders(origin);
    const error = (status: number, code: string) =>
      Response.json({ error: code }, { status, headers });
    const limited = (rate: RateLimit) => {
      const seconds = Math.ceil(rate.retryAfterSeconds);
      headers.set(
        "Retry-After",
        String(
          seconds > 0 && seconds <= WINDOW_SECONDS ? seconds : WINDOW_SECONDS,
        ),
      );
      return error(429, "rate_limited");
    };

    if (!ALLOWED_ORIGINS.has(origin)) return error(403, "forbidden");
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
      headers.set(
        "Access-Control-Allow-Headers",
        "apikey, authorization, content-type, x-client-info",
      );
      headers.set("Access-Control-Max-Age", "600");
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "POST") {
      headers.set("Allow", "POST, OPTIONS");
      return error(405, "method_not_allowed");
    }
    if (
      !services.turnstileSecret ||
      TEST_TURNSTILE_SECRET.test(services.turnstileSecret) || !rateLimitKey
    ) {
      return error(503, "service_unavailable");
    }

    try {
      const input = await readInput(request);
      if (!input) return error(400, "invalid_input");

      const signal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(60_000),
      ]);
      const ip = clientIp(request);
      const ipRate = await limit("ip", ip, 120, signal);
      if (!ipRate.allowed) return limited(ipRate);

      if (
        !await verifyChallenge(
          fetcher,
          services.turnstileSecret,
          input.turnstileToken,
          origin,
          ip,
          signal,
        )
      ) {
        return error(403, "challenge_failed");
      }

      const cpfRate = await limit("cpf", input.cpf, 6, signal);
      if (!cpfRate.allowed) return limited(cpfRate);
      const globalRate = await limit("global", ACTION, 500, signal);
      if (!globalRate.allowed) return limited(globalRate);

      const objectName = await services.findCertificate(
        input.firstName,
        input.cpf,
        signal,
      );
      if (objectName === null) return error(404, "not_found");
      if (
        objectName.length !== VERSIONED_PDF_LENGTH ||
        !VERSIONED_PDF.test(objectName)
      ) {
        return error(503, "service_unavailable");
      }

      const cachedPdf = await services.downloadPdf(objectName, signal);
      const pdf = cachedPdf ??
        await renderCertificate(
          fetcher,
          await services.startRender(objectName, signal),
          signal,
        );
      if (
        pdf.size < 6 || pdf.size > PDF_LIMIT ||
        await pdf.slice(0, 5).text() !== "%PDF-"
      ) {
        return error(503, "service_unavailable");
      }
      const currentObjectName = await services.findCertificate(
        input.firstName,
        input.cpf,
        signal,
      );
      if (currentObjectName !== objectName) return error(404, "not_found");
      if (!cachedPdf && services.cachePdf) {
        await services.cachePdf(objectName, pdf, signal).catch(() => {});
      }

      headers.set("Content-Type", "application/pdf");
      headers.set(
        "Content-Disposition",
        'attachment; filename="velho-chico-run-2026-certificado.pdf"',
      );
      return new Response(pdf, { headers });
    } catch {
      return error(503, "service_unavailable");
    }
  };
}
