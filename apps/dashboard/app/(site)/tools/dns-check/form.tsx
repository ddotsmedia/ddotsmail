'use client';
import { useState } from 'react';
import type { Check, DnsReport } from '../../../../lib/dns-check';

const LABELS: Record<Check['status'], string> = {
  pass: 'Pass',
  warn: 'Needs attention',
  fail: 'Missing or invalid',
};

function Row({ name, c }: { name: string; c: Check }) {
  return (
    <section style={{ margin: '1.25rem 0' }}>
      <h3>
        {name}: {LABELS[c.status]}
      </h3>
      {c.records.map((r) => (
        <pre key={r} style={{ overflowX: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
          <code>{r}</code>
        </pre>
      ))}
      <ul>
        {c.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </section>
  );
}

export function DnsCheckForm() {
  const [domain, setDomain] = useState('');
  const [selector, setSelector] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [rep, setRep] = useState<DnsReport | null>(null);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setRep(null);
    try {
      const q = new URLSearchParams({ domain });
      if (selector.trim()) q.set('selector', selector);
      const res = await fetch(`/tools/dns-check/lookup?${q}`);
      const body = await res.json();
      if (!res.ok)
        setErr(
          body.error === 'rate_limited'
            ? 'Too many checks. Wait a minute and try again.'
            : body.error === 'invalid_domain'
              ? 'Enter a domain such as example.com.'
              : body.error === 'invalid_selector'
                ? 'The DKIM selector looks invalid.'
                : 'The lookup failed. Try again.',
        );
      else setRep(body);
    } catch {
      setErr('The lookup failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <form onSubmit={run} style={{ display: 'grid', gap: '0.75rem', maxWidth: '32rem' }}>
        <label>
          Domain
          <input
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="example.com"
            required
            style={{ display: 'block', width: '100%', padding: '0.6rem' }}
          />
        </label>
        <label>
          DKIM selector (optional)
          <input
            value={selector}
            onChange={(e) => setSelector(e.target.value)}
            placeholder="from your domain settings"
            style={{ display: 'block', width: '100%', padding: '0.6rem' }}
          />
        </label>
        <button type="submit" disabled={busy} style={{ padding: '0.6rem 1rem' }}>
          {busy ? 'Checking…' : 'Check domain'}
        </button>
      </form>
      <div aria-live="polite">
        {err && <p role="alert">{err}</p>}
        {rep && (
          <div>
            <h2>Results for {rep.domain}</h2>
            <Row name="SPF" c={rep.spf} />
            <Row name="DMARC" c={rep.dmarc} />
            <Row name="MX" c={rep.mx} />
            {rep.dkim && <Row name="DKIM" c={rep.dkim} />}
          </div>
        )}
      </div>
    </div>
  );
}
