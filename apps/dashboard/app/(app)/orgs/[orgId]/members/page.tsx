'use client';
import { use } from 'react';
import { useApi } from '../../../../../lib/use-api';
import { OrgNav } from '../../../../../components/org-nav';

type Member = { userId: string; role: string; email: string; name: string | null };

export default function MembersPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = use(params);
  const members = useApi<{ data: Member[] }>(`/v1/orgs/${orgId}/members`);
  return (
    <>
      <h1>Members</h1>
      <OrgNav orgId={orgId} current="/members" />
      {members.error && <p className="error">{members.error}</p>}
      <section>
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
            </tr>
          </thead>
          <tbody>
            {members.data?.data.map((m) => (
              <tr key={m.userId}>
                <td>{m.name || '—'}</td>
                <td>{m.email}</td>
                <td>{m.role}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          <small>
            Roles: owner and admin manage everything, developer manages projects and keys, billing
            sees plans and invoices, viewer has read-only access.
          </small>
        </p>
      </section>
    </>
  );
}
