import type { Metadata } from 'next';
import { pageMetadata } from '../../../lib/seo';
import { SitePage } from '../../../components/site-chrome';
import { checkStatus, type ComponentStatus } from '../../../lib/status';
import s from '../../landing.module.css';

export const metadata: Metadata = pageMetadata({
  path: '/status',
  title: 'Status',
  description:
    'Live status of the DdotsMail email API, delivery worker, send queue, webhooks, dashboard and documentation.',
});
export const dynamic = 'force-dynamic';

const label: Record<ComponentStatus['state'], string> = {
  up: 'Operational',
  degraded: 'Degraded',
  down: 'Unavailable',
  unknown: 'Unknown',
};

export default async function Status() {
  const components = await checkStatus();
  const allUp = components.every((c) => c.state === 'up');
  return (
    <SitePage
      path="/status"
      eyebrow="Status"
      title={allUp ? 'All systems operational.' : 'Some systems need attention.'}
      lede={`Checked live at ${new Date().toISOString().replace('T', ' ').slice(0, 16)} UTC. Reload to check again.`}
    >
      {components.map((c) => (
        <div key={c.name} className={s.statusRow}>
          <span className={s[c.state]} aria-hidden="true" />
          <strong>{c.name}</strong>
          <span>{label[c.state]}</span>
        </div>
      ))}
    </SitePage>
  );
}
