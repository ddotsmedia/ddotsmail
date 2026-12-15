'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

type A = { text: string; level: 'info' | 'warning' } | null;

/** Platform-wide banner set by an admin (public endpoint, fails silently). */
export function Announcement() {
  const [a, setA] = useState<A>(null);
  useEffect(() => {
    api<{ data: A }>('/v1/platform/announcement')
      .then((r) => setA(r.data))
      .catch(() => undefined);
  }, []);
  if (!a) return null;
  return (
    <div className={`announcement ${a.level}`} role="status">
      {a.text}
    </div>
  );
}
