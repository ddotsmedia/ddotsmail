'use client';
import { use, useState, type FormEvent } from 'react';
import { api } from '../../../../../../../lib/api';
import { useApi } from '../../../../../../../lib/use-api';

type Tpl = {
  id: string;
  name: string;
  publishedVersion: number | null;
  versions?: { version: number }[];
};
type Version = {
  version: number;
  subject: string;
  html: string | null;
  text: string | null;
  variables: unknown;
};
type Preview = { subject: string; html?: string; text?: string };

export default function TemplatesPage({
  params,
}: {
  params: Promise<{ orgId: string; projectId: string }>;
}) {
  const { orgId, projectId } = use(params);
  const base = `/v1/orgs/${orgId}/projects/${projectId}/templates`;
  const list = useApi<{ data: Tpl[] }>(base);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<Tpl | null>(null);
  const [ver, setVer] = useState<Version | null>(null);
  const [vars, setVars] = useState('{}');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [form, setForm] = useState({ name: '', subject: '', html: '', text: '', variables: '{}' });

  const run = async (fn: () => Promise<void>) => {
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const open = (id: string) =>
    run(async () => {
      const t = (await api<{ data: Tpl }>(`${base}/${id}`)).data;
      setSel(t);
      setPreview(null);
      const latest = t.versions?.[0]?.version;
      if (latest) setVer((await api<{ data: Version }>(`${base}/${id}/versions/${latest}`)).data);
    });

  const create = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      await api(base, {
        method: 'POST',
        body: {
          name: form.name,
          subject: form.subject,
          html: form.html || undefined,
          text: form.text || undefined,
          variables: JSON.parse(form.variables || '{}'),
        },
      });
      setForm({ name: '', subject: '', html: '', text: '', variables: '{}' });
      await list.reload();
    });
  };

  const render = () =>
    run(async () => {
      if (!sel || !ver) return;
      const r = await api<{ data: Preview }>(`${base}/${sel.id}/versions/${ver.version}/render`, {
        method: 'POST',
        body: { variables: JSON.parse(vars || '{}') },
      });
      setPreview(r.data);
    });

  const publish = () =>
    run(async () => {
      if (!sel || !ver) return;
      await api(`${base}/${sel.id}/versions/${ver.version}/publish`, { method: 'POST', body: {} });
      await list.reload();
      await open(sel.id);
    });

  return (
    <>
      <p>
        <a href={`/orgs/${orgId}/projects/${projectId}`}>&larr; Project</a>
      </p>
      <h1>Email templates</h1>
      {(list.error || err) && <p className="error">{list.error ?? err}</p>}
      <section>
        <ul>
          {list.data?.data.map((t) => (
            <li key={t.id}>
              <a href="#" onClick={(e) => (e.preventDefault(), void open(t.id))}>
                {t.name}
              </a>{' '}
              <small>
                {t.publishedVersion ? `published v${t.publishedVersion}` : 'unpublished'}
              </small>
            </li>
          ))}
        </ul>
        {list.data?.data.length === 0 && <p>No templates yet.</p>}
      </section>
      {sel && ver && (
        <section>
          <h2>
            {sel.name} (v{ver.version})
          </h2>
          <p>
            Subject: <code>{ver.subject}</code>
          </p>
          <p>
            Variables as JSON, for example <code>{'{"name":"Ann"}'}</code>
          </p>
          <textarea value={vars} onChange={(e) => setVars(e.target.value)} rows={3} cols={60} />
          <div>
            <button onClick={render}>Preview</button>{' '}
            <button className="secondary" onClick={publish}>
              Publish v{ver.version}
            </button>
          </div>
          {preview && (
            <>
              <p>
                <strong>{preview.subject}</strong>
              </p>
              {/* Rendered customer HTML is never trusted: no scripts, no same-origin access. */}
              <iframe
                title="preview"
                sandbox=""
                referrerPolicy="no-referrer"
                srcDoc={preview.html ?? `<pre>${(preview.text ?? '').replace(/</g, '&lt;')}</pre>`}
                style={{ width: '100%', height: 360, border: '1px solid #ddd', background: '#fff' }}
              />
            </>
          )}
        </section>
      )}
      <section>
        <h2>New template</h2>
        <form onSubmit={create}>
          <input
            placeholder="name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />
          <input
            placeholder="subject, e.g. Welcome {{name}}"
            value={form.subject}
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
            required
          />
          <textarea
            placeholder="HTML with {{variables}}"
            value={form.html}
            onChange={(e) => setForm({ ...form, html: e.target.value })}
            rows={6}
            cols={60}
          />
          <textarea
            placeholder="Plain text"
            value={form.text}
            onChange={(e) => setForm({ ...form, text: e.target.value })}
            rows={3}
            cols={60}
          />
          <textarea
            placeholder='Variables schema, e.g. {"name":{"type":"string","required":true}}'
            value={form.variables}
            onChange={(e) => setForm({ ...form, variables: e.target.value })}
            rows={3}
            cols={60}
          />
          <button type="submit">Create template</button>
        </form>
      </section>
    </>
  );
}
