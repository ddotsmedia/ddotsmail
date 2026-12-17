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
  // The e2e stack runs no worker, so the page must say so instead of claiming all is well.
  await expect(page.getByText('Delivery worker', { exact: true })).toBeVisible();
  await expect(page.getByText('Send queue', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Some systems need attention.' })).toBeVisible();
  await expect(page.locator('#content').getByText('Documentation', { exact: true })).toBeVisible();
  const sitemap = await page.request.get('/sitemap.xml');
  expect(await sitemap.text()).toContain('https://ddotsmail.com/legal/terms');
});

test('pages carry canonical, Open Graph and structured data; aliases redirect to the bare domain', async ({
  page,
}) => {
  await page.goto('/pricing');
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute(
    'href',
    'https://ddotsmail.com/pricing',
  );
  await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
  const ld = await page.locator('script[type="application/ld+json"]').textContent();
  expect(ld).toContain('"FAQPage"');
  const img = await page.request.get('/opengraph-image');
  expect(img.headers()['content-type']).toBe('image/png');
  const alias = await page.request.get('/features', {
    headers: { host: 'app.ddotsmail.com' },
    maxRedirects: 0,
  });
  expect(alias.status()).toBe(301);
  expect(alias.headers().location).toBe('https://ddotsmail.com/features');
  const docs = await page.request.get('/docs/quickstart.html');
  expect(await docs.text()).toContain(
    'rel="canonical" href="https://ddotsmail.com/docs/quickstart.html"',
  );
  expect((await page.request.get('/.well-known/security.txt')).status()).toBe(200);
});
