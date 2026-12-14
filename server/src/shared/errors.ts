export function getErrorStatus(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null) {
    if ('status' in err && typeof err.status === 'number') return err.status;
    if ('statusCode' in err && typeof err.statusCode === 'number') return err.statusCode;
  }
  return undefined;
}

export function extractReadableErrorMessage(err: unknown, fallback = 'Unexpected server error.'): string {
  const raw = err instanceof Error ? err.message : fallback;
  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart)) as { error?: { message?: string } };
      if (parsed?.error?.message) {
        return parsed.error.message;
      }
    } catch {
      // Keep raw error string if embedded JSON is partial
    }
  }
  return raw;
}

export function getNetworkErrorMessage(err: unknown, fallback = 'Offline'): string {
  const cause = (err as Error & { cause?: { code?: string } })?.cause?.code;
  if (err instanceof Error) {
    return cause ? `${err.message} (${cause})` : err.message;
  }
  return fallback;
}

export function isTransientError(err: unknown): boolean {
  const status = getErrorStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = extractReadableErrorMessage(err).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('high demand') ||
    msg.includes('unavailable') ||
    msg.includes('overloaded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('timeout') ||
    msg.includes('try again')
  );
}
