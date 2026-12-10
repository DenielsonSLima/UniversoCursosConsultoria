const ticketPattern = /^[a-f0-9]{64}$/;
const callback = 'https://kfekgwyqozhicpfuunpo.supabase.co/functions/v1/velho-chico-run-certificate/render-payload';
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

async function readTicket(request) {
  if (request.headers.get('origin') || !request.headers.get('content-type')?.startsWith('application/json')) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf8', { fatal: true });
  let raw = '';
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 160) return null;
      raw += decoder.decode(value, { stream: true });
    }
    const { ticket } = JSON.parse(raw + decoder.decode());
    return typeof ticket === 'string' && ticket.length === 64 && ticketPattern.test(ticket) ? ticket : null;
  } catch {
    return null;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function createRaceRenderHandler({ renderPdf, fetcher = fetch }) {
  return async (request) => {
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST' } });
    const ticket = await readTicket(request);
    if (!ticket) return new Response(null, { status: 404, headers });

    try {
      const source = await fetcher(callback, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket }),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(12_000),
      });
      if (source.status === 404) return new Response(null, { status: 404, headers });
      if (!source.ok) return new Response(null, { status: 503, headers });

      const pdf = await renderPdf(await source.json());
      return new Response(pdf, { headers: { ...headers, 'Content-Type': 'application/pdf' } });
    } catch (error) {
      console.error('[velho-chico-render]', error?.renderStage || 'payload');
      return new Response(null, { status: 503, headers });
    }
  };
}
