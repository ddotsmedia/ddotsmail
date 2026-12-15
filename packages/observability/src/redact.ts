const SECRET_KEY =
  /pass(word)?|secret|token|authorization|cookie|api[_-]?key|signature|credential|private|dkim|pepper|hash/i;
const EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KEYS = /\b(ddm_[0-9a-f]{12}_|whsec_|smtp_[0-9a-f]{12}|re_)[A-Za-z0-9_-]{6,}/g;

/** Masks credentials and recipient addresses inside free text (`a***@example.com`). */
export function redactString(s: string): string {
  return s
    .replace(BEARER, '$1 [redacted]')
    .replace(KEYS, (_m, p: string) => `${p}[redacted]`)
    .replace(EMAIL, (_m, first: string, domain: string) => `${first}***@${domain}`);
}

/** Deep copy for logging: secret-looking keys are dropped to "[redacted]", strings are scrubbed, depth and size are bounded. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[truncated]';
  if (typeof value === 'string')
    return redactString(value.length > 2000 ? value.slice(0, 2000) + '…' : value);
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 100)
        .map(([k, v]) => [k, SECRET_KEY.test(k) ? '[redacted]' : redact(v, depth + 1)]),
    );
  }
  return value;
}

/** One JSON line per event; fields pass through `redact`. */
export function logLine(event: string, fields: Record<string, unknown> = {}): string {
  return JSON.stringify({ ts: new Date().toISOString(), event, ...(redact(fields) as object) });
}
