'use client';
import { useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { useApi } from '../../lib/use-api';

export type Page<T> = { data: T[]; total?: number; limit: number; offset: number };

export const fmtDate = (v: string | null | undefined) =>
  v ? new Date(v).toISOString().replace('T', ' ').slice(0, 16) : '-';
export const fmtNum = (n: number | null | undefined) =>
  n === null || n === undefined ? 'unlimited' : n.toLocaleString('en-US');

export function Badge({ value }: { value: string }) {
  const cls = /^(active|verified|delivered|sent|ok|completed|reviewed)$/.test(value)
    ? 'ok'
    : /^(suspended|failed|disabled|bounced|complained|deleted|revoked)$/.test(value)
      ? 'bad'
      : /^(pending|warning|deferred|open|processing|queued|sending|unverified)$/.test(value)
        ? 'warn'
        : '';
  return <span className={`badge ${cls}`}>{value.replace(/_/g, ' ')}</span>;
}

/** Search box, filter select and offset paging around a list endpoint. */
export function useList<T>(base: string, extra: Record<string, string> = {}) {
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const [offset, setOffset] = useState(0);
  const params = new URLSearchParams({ ...extra, offset: String(offset), limit: '50' });
  if (applied) params.set('q', applied);
  const res = useApi<Page<T>>(`${base}?${params.toString()}`);
  const search = (
    <form
      className="row"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        setOffset(0);
        setApplied(q);
      }}
    >
      <input
        aria-label="Search"
        placeholder="Search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <button type="submit" className="secondary">
        Search
      </button>
    </form>
  );
  const rows = res.data?.data ?? [];
  const pager = (
    <p className="row">
      <button
        className="secondary"
        disabled={offset === 0}
        onClick={() => setOffset(Math.max(0, offset - 50))}
      >
        Previous
      </button>
      <span className="muted">
        {rows.length ? `${offset + 1}-${offset + rows.length}` : '0'}
        {res.data?.total !== undefined ? ` of ${res.data.total}` : ''}
      </span>
      <button
        className="secondary"
        disabled={rows.length < 50}
        onClick={() => setOffset(offset + 50)}
      >
        Next
      </button>
    </p>
  );
  return { ...res, rows, search, pager, setOffset };
}

/** Runs an admin action, shows its error, then calls onDone. */
export function useAction(onDone?: () => unknown) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown) {
    setErr(null);
    setBusy(true);
    try {
      const r = await api(path, { method, body: body ?? (method === 'DELETE' ? undefined : {}) });
      await onDone?.();
      return r;
    } catch (x) {
      setErr((x as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  const error = err ? (
    <p className="error" role="alert">
      {err}
    </p>
  ) : null;
  return { run, error, busy };
}

/** A destructive action that needs a word typed to confirm (slug or email). */
export function TypedConfirm({
  label,
  expect,
  onConfirm,
  children,
}: {
  label: string;
  expect: string;
  onConfirm: (typed: string) => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  if (!open)
    return (
      <button className="danger" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  return (
    <div>
      {children}
      <p>
        Type <code>{expect}</code> to confirm.
      </p>
      <div className="row">
        <input aria-label="Confirm" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <button
          className="danger"
          disabled={typed.trim().toLowerCase() !== expect.toLowerCase()}
          onClick={() => onConfirm(typed)}
        >
          {label}
        </button>
        <button className="secondary" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Asks for a reason, then runs the action. */
export function ReasonButton({
  label,
  onSubmit,
  danger,
}: {
  label: string;
  onSubmit: (reason: string) => void;
  danger?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open)
    return (
      <button className={danger ? 'danger' : undefined} onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(reason);
        setOpen(false);
        setReason('');
      }}
    >
      <input
        aria-label="Reason"
        placeholder="Reason (kept in the audit log)"
        value={reason}
        minLength={3}
        required
        onChange={(e) => setReason(e.target.value)}
        size={40}
      />
      <button type="submit" className={danger ? 'danger' : undefined}>
        {label}
      </button>
      <button type="button" className="secondary" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  );
}
