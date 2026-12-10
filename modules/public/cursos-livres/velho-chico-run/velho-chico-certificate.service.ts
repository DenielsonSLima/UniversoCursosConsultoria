const noMatch = 'Não encontramos um certificado com esses dados. Confira o primeiro nome e o CPF.';
const unavailable = 'A consulta está indisponível no momento. Tente novamente em instantes.';

export async function fetchRaceCertificate(firstName: string, cpf: string, turnstileToken: string): Promise<Blob> {
  const baseUrl = import.meta.env.VITE_SUPABASE_URL || import.meta.env.REACT_APP_SUPABASE_URL;
  const apiKey = import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.REACT_APP_SUPABASE_ANON_KEY;
  if (!baseUrl || !apiKey) throw new Error(unavailable);

  const response = await fetch(new URL('/functions/v1/velho-chico-run-certificate', baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: apiKey },
    body: JSON.stringify({ firstName, cpf, turnstileToken }),
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(70_000),
  }).catch(() => { throw new Error(unavailable); });

  if (response.status === 404) {
    const isLookupResponse = response.headers.get('content-type')?.includes('application/json');
    if (isLookupResponse) {
      const payload = await response.json().catch(() => null);
      if (payload?.error === 'not_found') throw new Error(noMatch);
    }
    throw new Error(unavailable);
  }
  if (response.status === 403) throw new Error('A proteção da consulta precisa ser validada novamente.');
  if (response.status === 429) throw new Error('Muitas tentativas de consulta. Aguarde alguns minutos antes de tentar novamente.');
  if (!response.ok || !response.headers.get('content-type')?.startsWith('application/pdf')) throw new Error(unavailable);
  return response.blob();
}
