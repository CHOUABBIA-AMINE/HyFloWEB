import { expect, test, type Page } from '@playwright/test';

async function enter(page: Page, path = '/') {
  await page.goto(path);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.getByRole('button', { name: 'Enter demo workspace' }).click();
}

test('restores a deep link after entry and closes it after sign-out', async ({ page }) => {
  await enter(page, '/operations?source=demo');
  await expect(page).toHaveURL(/\/operations\?source=demo$/);
  await expect(page.getByRole('heading', { name: 'Operations', exact: true })).toBeVisible();
  await expect(page.getByText('62.4 bar')).toBeVisible();
  await page.getByRole('button', { name: 'Account' }).click();
  await expect(page.getByRole('dialog')).toContainText('Version 0.1.0');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/operations');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('navigation')).toHaveCount(0);
});

test('filters assets, restores inspector focus and clears an old-scope record', async ({ page }) => {
  await enter(page, '/network');
  const table = page.getByRole('table');
  await page.getByRole('searchbox', { name: 'Search assets' }).fill('N-S02');
  await expect(table.getByRole('row')).toHaveCount(2);
  const station = table.getByRole('button', { name: 'Cedar Station' });
  await station.click();
  const inspector = page.getByRole('dialog', { name: 'Asset details' });
  await expect(inspector).toContainText('R02');
  await page.keyboard.press('Escape');
  await expect(inspector).toHaveCount(0);
  await expect(station).toBeFocused();
  await station.click();
  await inspector.getByRole('link', { name: 'Open asset record' }).click();
  await expect(page).toHaveURL(/\/network\/assets\/N-S02$/);
  await page.getByRole('combobox', { name: 'Operating scope' }).selectOption('south');
  await expect(page).toHaveURL(/\/network$/);
  await expect(page.getByRole('main')).toContainText('South Corridor');
  await expect(page.getByRole('main')).not.toContainText('Cedar Station');
  await page.goto('/network/assets/N-S02');
  await expect(page.getByRole('heading', { name: 'Page unavailable' })).toBeVisible();
});

test('switches languages and navigates from a mobile RTL drawer', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await enter(page);
  await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
  await expect(page.getByRole('heading', { name: 'Vue d’ensemble', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Langue' }).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const toggle = page.getByRole('button', { name: 'تبديل قائمة التنقل' });
  await toggle.click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('link', { name: 'الشبكة', exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'الشبكة', exact: true })).toBeVisible();
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    body: document.documentElement.scrollWidth,
  }));
  expect(dimensions.body).toBe(dimensions.viewport);
});

test('collapses desktop navigation and opens tasks and notifications', async ({ page }) => {
  const calls: string[] = [];
  page.on('request', (request) => {
    if (['fetch', 'xhr', 'websocket'].includes(request.resourceType())) calls.push(request.url());
  });
  await enter(page);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  const menu = page.getByRole('button', { name: 'Toggle navigation' });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('navigation').getByRole('link', { name: 'My Work' }).click();
  await expect(page.getByRole('heading', { name: 'My Work', exact: true })).toBeVisible();
  await page.getByRole('banner').getByRole('link', { name: 'Notifications' }).click();
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  expect(calls).toEqual([]);
});

test('switches scope while navigation to an asset record is pending', async ({ page }) => {
  await enter(page, '/network');
  await page.getByRole('table').getByRole('button', { name: 'Cedar Station' }).click();
  const record = page.getByRole('dialog').getByRole('link', { name: 'Open asset record' });

  // Dispatch both actions in one browser task so the router has not committed the new view.
  const pendingPath = await record.evaluate((link) => {
    const scope = document.querySelector<HTMLSelectElement>('.scope-picker select');
    if (!(link instanceof HTMLAnchorElement) || !scope) {
      throw new Error('Asset link and operating scope selector are required');
    }
    link.click();
    const pathname = window.location.pathname;
    scope.value = 'south';
    scope.dispatchEvent(new Event('change', { bubbles: true }));
    return pathname;
  });

  expect(pendingPath).toBe('/network/assets/N-S02');
  await expect(page).toHaveURL(/\/network$/);
  await expect(page.getByRole('main')).toContainText('South Corridor');
  await expect(page.getByRole('main')).not.toContainText('Cedar Station');
});
