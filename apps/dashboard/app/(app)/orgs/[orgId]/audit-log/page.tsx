'use client';
import { use } from 'react';
import { useApi } from '../../../../../lib/use-api';
import { OrgNav } from '../../../../../components/org-nav';

type Entry = {
  id: string;
  actorType: string;
  actorUserId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export default function AuditLogPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = use(params);
  const log = useApi<{ data: Entry[] }>(`/v1/orgs/${orgId}/audit-logs?limit=200`);
  return (
    <>
      <h1>Audit log</h1>
      <OrgNav orgId={orgId} current="/audit-log" />
      {log.error && <p className="error">{log.error}</p>}
      <section>
        <p>The latest 200 changes in this organization. Entries cannot be edited or deleted.</p>
        {log.data?.data.length === 0 && <p>No entries yet.</p>}
        <table>
          <thead>
            <tr>
              <th>When (UTC)</th>
              <th>Action</th>
              <th>Target</th>
              <th>By</th>
            </tr>
          </thead>
          <tbody>
            {log.data?.data.map((e) => (
              <tr key={e.id}>
                <td>
                  <small>{e.createdAt.replace('T', ' ').slice(0, 19)}</small>
                </td>
                <td>
                  <code>{e.action}</code>
                </td>
                <td>
                  <small>
                    {e.targetType ?? ''} {e.targetId ? e.targetId.slice(0, 8) : ''}
                  </small>
                </td>
                <td>
                  <small>{e.actorType === 'user' ? 'user' : e.actorType}</small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
