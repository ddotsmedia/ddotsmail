import { expect, test } from '@playwright/test';
import { PUBLIC_PAGES } from '../lib/public-pages';

test('every public page renders with a heading and the shared footer', async ({ page }) => {
  for (const p of PUBLIC_PAGES) {
    const res = await page.goto(p.path);
    expect(res?.status(), p.path).toBe(200);
    await expect(page.locator('h1')).toBeVisible();
    await expect(
      page.getByRole('contentinfo').getByRole('link', { name: 'Privacy policy' }),
    ).toBeVisible();
  }
  await page.goto('/status');
  await expect(page.getByText('Email API', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'All systems operational.' })).toBeVisible();
  const sitemap = await page.request.get('/sitemap.xml');
  expect(await sitemap.text()).toContain('/legal/terms');
});
