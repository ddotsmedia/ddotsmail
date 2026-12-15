/** Trailing-window sending health. Pure so the thresholds are testable without a database. */
export const ABUSE_WINDOW_DAYS = 7;
export const MIN_SAMPLE = 100;
export const THRESHOLDS = {
  bounce: { warn: 0.05, suspend: 0.1 },
  complaint: { warn: 0.001, suspend: 0.003 },
} as const;

export type Health = { sent: number; bounced: number; complained: number };
export type Finding = {
  kind: 'bounce_rate' | 'complaint_rate';
  level: 'warning' | 'suspend';
  value: number;
  sample: number;
};

/** Findings for one organization. Below MIN_SAMPLE sent nothing is flagged: small samples are noise. */
export function evaluateHealth(h: Health): Finding[] {
  if (h.sent < MIN_SAMPLE) return [];
  const out: Finding[] = [];
  const check = (kind: Finding['kind'], n: number, t: { warn: number; suspend: number }) => {
    const value = n / h.sent;
    if (value >= t.suspend) out.push({ kind, level: 'suspend', value, sample: h.sent });
    else if (value >= t.warn) out.push({ kind, level: 'warning', value, sample: h.sent });
  };
  check('bounce_rate', h.bounced, THRESHOLDS.bounce);
  check('complaint_rate', h.complained, THRESHOLDS.complaint);
  return out;
}
