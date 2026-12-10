const sourceUrl = 'https://kfekgwyqozhicpfuunpo.supabase.co';
const siteUrl = 'https://www.universocc.com.br';
const allowedImageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);
const maxImageBytes = 6 * 1024 * 1024;

function isAllowedImage(url) {
  if (url.username || url.password) return false;
  if (url.origin === sourceUrl) return url.pathname.startsWith('/storage/v1/object/public/documentos/');
  return url.origin === siteUrl && ['/LogoUniverso.png', '/android-chrome-512x512.png'].includes(url.pathname);
}

async function readImage(response) {
  if (Number(response.headers.get('content-length')) > maxImageBytes) return null;
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return size ? Buffer.concat(chunks, size) : null;
      size += value.length;
      if (size > maxImageBytes) return null;
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function routeRenderAsset(request, fetcher = fetch) {
  try {
    const url = new URL(request.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:' || url.href === 'about:blank') {
      await request.continue();
      return;
    }
    const isImageRead = ['image', 'fetch'].includes(request.resourceType());
    if (request.method() === 'GET' && isImageRead && isAllowedImage(url)) {
      const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(7000) });
      const mime = response.headers.get('content-type')?.split(';')[0];
      if (response.ok && allowedImageTypes.has(mime)) {
        const body = await readImage(response);
        if (body) {
          await request.respond({ status: 200, contentType: mime, headers: { 'Access-Control-Allow-Origin': '*' }, body });
          return;
        }
      }
    }
  } catch {
    // The compositor verifies the readiness of configured resources before export.
  }
  await request.abort();
}
