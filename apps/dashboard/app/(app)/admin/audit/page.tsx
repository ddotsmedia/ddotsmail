'use client';
import { use, useState } from 'react';
import { useApi } from '../../../../lib/use-api';
import { fmtDate } from '../../../../components/admin/ui';

type Entry = {
  seq: number;
  orgId: string | null;
  orgName: string | null;
  actorType: string;
  actorEmail: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export default function AdminAudit({ searchParams }: { searchParams: Promise<{ org?: string }> }) {
  const { org } = use(searchParams);
  const [actor, setActor] = useState('');
  const [before, setBefore] = useState<string[]>([]);
  const p = new URLSearchParams({ limit: '50' });
  if (org) p.set('org', org);
  if (actor) p.set('actor_type', actor);
  const cursor = before[before.length - 1];
  if (cursor) p.set('before', cursor);
  const list = useApi<{ data: Entry[]; next: string | null }>(
    `/v1/admin/audit-log?${p.toString()}`,
  );
  return (
    <>
      <h1>Audit log</h1>
      <p className="muted">
        Every change across the platform, newest first.{org && ' Filtered to one organization.'}
      </p>
      <select
        aria-label="Actor"
        value={actor}
        onChange={(e) => {
          setBefore([]);
          setActor(e.target.value);
        }}
      >
        <option value="">all actors</option>
        <option value="admin">platform admins</option>
        <option value="user">users</option>
        <option value="api_key">API keys</option>
        <option value="system">system</option>
      </select>
      {list.error && <p className="error">{list.error}</p>}
      <table>
        <tbody>
          {(list.data?.data ?? []).map((e) => (
            <tr key={e.seq}>
              <td>{fmtDate(e.createdAt)}</td>
              <td>
                <code>{e.action}</code>
              </td>
              <td>
                {e.actorType}
                {e.actorEmail ? ` · ${e.actorEmail}` : ''}
              </td>
              <td>
                {e.orgId ? <a href={`/admin/orgs/${e.orgId}`}>{e.orgName ?? e.orgId}</a> : '-'}
              </td>
              <td>
                <small className="muted">
                  {e.targetType}{' '}
                  {Object.keys(e.metadata).length ? JSON.stringify(e.metadata).slice(0, 140) : ''}
                </small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="row">
        <button
          className="secondary"
          disabled={!before.length}
          onClick={() => setBefore(before.slice(0, -1))}
        >
          Newer
        </button>
        <button
          className="secondary"
          disabled={!list.data?.next}
          onClick={() => setBefore([...before, list.data!.next!])}
        >
          Older
        </button>
      </p>
    </>
  );
}
