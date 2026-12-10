import { Buffer } from "node:buffer";

const RENDER_URL = "https://www.universocc.com.br/api/velho-chico-render";
const TICKET_PATTERN = /^[a-f0-9]{64}$/;
const SIGNATURE_LIMIT = 2 * 1024 * 1024;
const SIGNATURE_SLOTS = [
  "diretoriaGeral",
  "secretaria",
  "coordenacao",
  "financeiro",
] as const;

type RenderRecord = Record<string, unknown>;
type LoadSignature = (path: string, signal: AbortSignal) => Promise<Blob>;

const asRecord = (value: unknown): RenderRecord | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as RenderRecord
    : null;

export function validRenderTicket(value: unknown): value is string {
  return typeof value === "string" && value.length === 64 &&
    TICKET_PATTERN.test(value);
}

export async function renderCertificate(
  fetcher: typeof fetch,
  ticket: string,
  signal: AbortSignal,
) {
  if (!validRenderTicket(ticket)) throw new Error("render ticket unavailable");
  const response = await fetcher(RENDER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticket }),
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (
    !response.ok ||
    response.headers.get("content-type")?.split(";")[0] !== "application/pdf"
  ) {
    throw new Error("render unavailable");
  }
  return response.blob();
}

function validSignaturePath(path: unknown): path is string {
  return typeof path === "string" && path.length <= 1024 &&
    path.split("/").every((part) =>
      /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part)
    );
}

async function signatureAsDataUrl(blob: Blob) {
  if (blob.size === 0 || blob.size > SIGNATURE_LIMIT) {
    throw new Error("signature unavailable");
  }
  const bytes = Buffer.from(await blob.arrayBuffer());
  let mime: string;
  if (
    bytes.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    )
  ) {
    mime = "image/png";
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    mime = "image/jpeg";
  } else if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    mime = "image/webp";
  } else {
    throw new Error("signature unavailable");
  }
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

/** Resolves private media only for the configured institutional signature slots. */
export async function loadRenderPayload(
  raw: unknown,
  loadSignature: LoadSignature,
  signal: AbortSignal,
) {
  const payload = asRecord(raw);
  const certificate = asRecord(payload?.certificate);
  const template = asRecord(payload?.template);
  const livreCurriculum = asRecord(payload?.livreCurriculum);
  if (
    !payload || !certificate || !template || !livreCurriculum ||
    typeof payload.validationPublic !== "boolean" ||
    typeof payload.code !== "string" ||
    !/^[A-Z0-9-]{8,128}$/.test(payload.code)
  ) {
    throw new Error("render payload unavailable");
  }

  const storedSignatures = asRecord(payload.signatures) ?? {};
  const signaturePaths = asRecord(payload.signaturePaths) ?? {};
  const signatures: Record<string, string> = {};
  await Promise.all(SIGNATURE_SLOTS.map(async (slot) => {
    for (const key of [slot, `${slot}Nome`, `${slot}Cargo`]) {
      const value = storedSignatures[key];
      if (typeof value === "string") signatures[key] = value;
    }

    const path = signaturePaths[slot];
    if (path == null || path === "") return;
    if (!validSignaturePath(path)) throw new Error("signature unavailable");
    signatures[slot] = await signatureAsDataUrl(
      await loadSignature(path, signal),
    );
  }));

  return {
    certificate,
    template,
    signatures,
    validationPublic: payload.validationPublic,
    code: payload.code,
    livreCurriculum,
  };
}
