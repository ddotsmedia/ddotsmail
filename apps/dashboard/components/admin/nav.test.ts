import { describe, expect, it } from 'vitest';
import { ADMIN_TABS, activeTab } from './nav';

describe('admin nav', () => {
  it('maps paths to tabs', () => {
    expect(ADMIN_TABS[activeTab('/admin')]![1]).toBe('Overview');
    expect(ADMIN_TABS[activeTab('/admin/orgs/abc')]![1]).toBe('Organizations');
    expect(ADMIN_TABS[activeTab('/admin/api-keys')]![1]).toBe('API keys');
    expect(ADMIN_TABS[activeTab('/admin/audit')]![1]).toBe('Audit log');
  });
});
