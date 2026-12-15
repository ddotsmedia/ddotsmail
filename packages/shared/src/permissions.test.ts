import { describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS, can } from './index.js';

describe('permission matrix', () => {
  it('owner can do everything', () => {
    for (const p of PERMISSIONS) expect(can('owner', p)).toBe(true);
  });
  it('admin cannot delete the org or manage billing', () => {
    expect(can('admin', 'org:delete')).toBe(false);
    expect(can('admin', 'billing:manage')).toBe(false);
    expect(can('admin', 'member:manage')).toBe(true);
  });
  it('viewer is read-only', () => {
    for (const p of ROLE_PERMISSIONS.viewer) expect(p.endsWith(':read')).toBe(true);
    expect(can('viewer', 'apikey:create')).toBe(false);
  });
  it('billing cannot touch projects or keys', () => {
    expect(can('billing', 'project:read')).toBe(false);
    expect(can('billing', 'apikey:read')).toBe(false);
  });
  it('unknown roles are denied', () => {
    expect(can('superuser', 'org:read')).toBe(false);
    expect(can('', 'org:read')).toBe(false);
  });
  it('every role lists only known permissions', () => {
    for (const r of ROLES) for (const p of ROLE_PERMISSIONS[r]) expect(PERMISSIONS).toContain(p);
  });
});
