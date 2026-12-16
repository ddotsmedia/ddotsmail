'use client';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';

/** "Admin" in the top bar, only for platform admins (their own standing, from /v1/me/admin). */
export function AdminLink() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    api<{ data: { platformAdmin: boolean } }>('/v1/me/admin')
      .then((r) => setShow(r.data.platformAdmin))
      .catch(() => undefined);
  }, []);
  return show ? <a href="/admin">Admin</a> : null;
}
