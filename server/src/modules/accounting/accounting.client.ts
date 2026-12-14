import { env } from '../../config/env.ts';
import type { AccountingApiBody } from '../../shared/types.ts';

function getCandidateBaseUrls(baseUrl: string): string[] {
  const candidates = [baseUrl];
  if (baseUrl.includes('127.0.0.1')) {
    candidates.push(baseUrl.replace('127.0.0.1', '[::1]'));
  } else if (baseUrl.includes('localhost')) {
    candidates.push(
      baseUrl.replace('localhost', '127.0.0.1'),
      baseUrl.replace('localhost', '[::1]')
    );
  }
  return [...new Set(candidates)];
}

/** Sends a JSON request to the Python Accounting Ledger API with IPv4/IPv6 loopback fallback. */
export async function requestAccountingApi<T>(
  endpoint: string,
  init?: RequestInit,
  timeoutMs = 8000
): Promise<{ status: number; body: AccountingApiBody<T> | null; url: string }> {
  const candidates = getCandidateBaseUrls(env.accounting.getApiUrl());

  let lastErr: unknown;
  for (const base of candidates) {
    const url = `${base}${endpoint}`;
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'X-API-Key': env.accounting.getApiKey(),
          ...(init?.headers || {}),
        },
      });
      const text = await res.text();
      let body: AccountingApiBody<T> | null = null;
      try {
        body = JSON.parse(text) as AccountingApiBody<T>;
      } catch {
        body = null;
      }
      return { status: res.status, body, url };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}
