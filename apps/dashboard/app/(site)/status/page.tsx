import type { Metadata } from 'next';
import { SitePage } from '../../../components/site-chrome';
import { checkStatus, type ComponentStatus } from '../../../lib/status';
import s from '../../landing.module.css';

export const metadata: Metadata = {
  title: 'Status · DdotsMail',
  description: 'Live status of the DdotsMail API and dashboard.',
};
export const dynamic = 'force-dynamic';

const label: Record<ComponentStatus['state'], string> = {
  up: 'Operational',
  down: 'Unavailable',
  unknown: 'Unknown',
};

export default async function Status() {
  const components = await checkStatus();
  const allUp = components.every((c) => c.state === 'up');
  return (
    <SitePage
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
