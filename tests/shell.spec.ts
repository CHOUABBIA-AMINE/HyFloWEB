import { expect, test, type Page } from '@playwright/test';

async function enter(page: Page, path = '/') {
  await page.goto(path);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.getByLabel('Username').fill('operator');
  await page.getByLabel('Password', { exact: true }).fill('hyflo-demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('restores a deep link after entry and closes it after sign-out', async ({ page }) => {
  await enter(page, '/operations?source=demo');
  await expect(page).toHaveURL(/\/operations\?source=demo$/);
  await expect(page.getByRole('heading', { name: 'Operations', exact: true })).toBeVisible();
  await expect(page.getByText('62.4 bar')).toBeVisible();
  const avatar = page.getByRole('button', { name: 'Account' });
  await expect(avatar).toHaveText('DO');
  await avatar.click();
  const menu = page.getByRole('menu', { name: 'Account' });
  await menu.getByRole('menuitem', { name: 'About HyFlo' }).click();
  const about = page.getByRole('dialog', { name: 'About HyFlo' });
  await expect(about).toContainText('Version 0.1.0');
  await about.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Account' }).click();
  await menu.getByRole('menuitem', { name: 'Profile' }).click();
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await page.getByRole('button', { name: 'Account' }).click();
  await menu.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/operations');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('navigation')).toHaveCount(0);
});

test('filters both corridors, restores inspector focus and opens stable asset links', async ({ page }) => {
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
  await expect(page.getByRole('combobox', { name: 'Operating scope' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Back to network', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/network$/);
  await expect(page.getByRole('region', { name: 'South Corridor' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'North Corridor' })).toBeVisible();
  await page.goto('/network/assets/S-S02');
  await expect(page.getByRole('heading', { name: 'Valley Station' })).toBeVisible();
  await page.goto('/network/assets/N-S02');
  await expect(page.getByRole('heading', { name: 'Cedar Station' })).toBeVisible();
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
  await expect(drawer.getByRole('button', { name: 'الشبكة', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await drawer.getByRole('link', { name: 'الخريطة', exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'الخريطة', exact: true })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('combobox')).toHaveCount(1);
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
  const mark = menu.locator('img');
  await expect(mark).toHaveAttribute('src', /\/images\/favicon_64x64\.png$/);
  await expect.poll(() => mark.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(64);
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  const nav = page.getByRole('navigation');
  const work = nav.getByRole('button', { name: 'Monitoring', exact: true });
  await work.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(work).toHaveAttribute('aria-expanded', 'true');
  const network = nav.getByRole('button', { name: 'Network', exact: true });
  await network.click();
  await expect(work).toHaveAttribute('aria-expanded', 'false');
  await expect(network).toHaveAttribute('aria-expanded', 'true');
  await nav.getByRole('link', { name: 'Map', exact: true }).click();
  await page.getByRole('main').getByRole('link', { name: 'Asset list', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Asset list', level: 1 })).toBeVisible();
  await work.click();
  await expect(network).toHaveAttribute('aria-expanded', 'false');
  await nav.getByRole('link', { name: 'My Tasks' }).click();
  await expect(page.getByRole('heading', { name: 'My Work', exact: true })).toBeVisible();
  await page.getByRole('banner').getByRole('link', { name: 'Notifications' }).click();
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  expect(calls).toEqual([]);
});

test('ignores a legacy corridor preference on direct links and removes it', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('hyflow-demo-scope', 'south'));
  await enter(page, '/network/assets/N-S02');
  await expect(page.getByRole('heading', { name: 'Cedar Station' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('hyflow-demo-scope'))).toBeNull();
  await page.goto('/network/assets/S-S02');
  await expect(page.getByRole('heading', { name: 'Valley Station' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Operating scope' })).toHaveCount(0);
});

test('rejects incorrect demo credentials and toggles password visibility', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in to HyFlo' })).toBeVisible();
  await page.getByLabel('Username').fill('operator');
  const password = page.locator('#password');
  await password.fill('incorrect');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
  await password.fill('hyflo-demo');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
});

test('renders uploaded branding and the three multi-corridor Overview rows', async ({ page }) => {
  await page.goto('/login');
  const logo = page.getByRole('img', { name: 'HyFlo' });
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(760);
  expect((await page.request.get('/images/favicon_32x32.png')).headers()['content-type']).toContain('image/png');

  await enter(page);
  await expect(logo).toBeVisible();
  const rows = page.getByRole('main').getByRole('region');
  await expect(rows).toHaveCount(3);
  const inventory = rows.nth(0);
  await expect(inventory).toContainText('Pipeline systems3');
  await expect(inventory).toContainText('Pipelines4');
  await expect(inventory).toContainText('Stations2');
  await expect(inventory.locator('.summary-card')).toHaveCount(3);
  const systems = inventory.locator('.summary-card').filter({ hasText: 'Pipeline systems' });
  const pipelines = inventory.locator('.summary-card').filter({ hasText: /^Pipelines/ });
  await expect(systems.locator('.product-counts div')).toHaveText(['Natural gas1', 'Liquid product2']);
  await expect(pipelines.locator('.product-counts div')).toHaveText(['Natural gas2', 'Liquid product2']);
  await expect(inventory.locator('.summary-card').filter({ hasText: /terminal/i })).toHaveCount(0);
  await expect(rows.nth(1)).toContainText('1,284,000 Sm³');
  await expect(rows.nth(2)).toContainText('Alarms1');
  await expect(rows.nth(2)).toContainText('Tasks3');

  await expect(rows.nth(1)).toContainText('Crude oil8,760 m³');
  await expect(rows.nth(1)).toContainText('LPG1,420 m³');
  await rows.nth(2).getByRole('link', { name: 'Tasks 3' }).click();
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(3);
});


test('keeps demo disclosure and active links consistent across browser history', async ({ page }) => {
  await enter(page);
  const nav = page.getByRole('navigation');
  const network = nav.getByRole('button', { name: 'Network', exact: true });
  const work = nav.getByRole('button', { name: 'Monitoring', exact: true });
  await expect(network).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.locator('.nav-group[aria-expanded="true"]')).toHaveCount(1);
  await network.focus();
  await page.keyboard.press('Enter');
  await expect(network).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(network).toHaveAttribute('aria-expanded', 'true');
  const assets = nav.getByRole('link', { name: 'Facilities', exact: true });
  await assets.click();
  await expect(assets).toHaveAttribute('aria-current', 'page');
  await work.click();
  await expect(nav.locator('.nav-group[aria-expanded="true"]')).toHaveCount(1);
  await expect(network).toHaveAttribute('aria-expanded', 'false');
  const tasks = nav.getByRole('link', { name: 'My Tasks', exact: true });
  await tasks.click();
  await expect(page).toHaveURL(/\/work$/);
  await expect(tasks).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page).toHaveURL(/\/network\/facilities$/);
  await expect(network).toHaveAttribute('aria-expanded', 'true');
  await expect(assets).toHaveAttribute('aria-current', 'page');
  await page.goForward();
  await expect(page).toHaveURL(/\/work$/);
  await expect(work).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'My Tasks', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('.nav-group[aria-expanded="true"]')).toHaveCount(1);
});


test('W17-A.1 restores sidebar presentation and expands a collapsed category', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await enter(page, '/network/facilities');
  const sidebar = page.locator('#desktop-nav');
  const toggle = page.getByRole('button', { name: 'Toggle navigation' });
  const network = sidebar.getByRole('button', { name: 'Network', exact: true });
  await expect(sidebar).toHaveCSS('width', '260px');
  await expect(network).toHaveAttribute('aria-expanded', 'true');
  await expect(network).toHaveCSS('font-size', '13px');
  await expect(network.locator('.nav-icon')).toHaveCSS('font-size', '20px');
  const assets = sidebar.getByRole('link', { name: 'Facilities', exact: true });
  await expect(assets).toHaveCSS('min-height', '40px');
  await expect(assets).toHaveCSS('border-inline-start-width', '3px');
  await expect(assets).toHaveCSS('border-inline-start-color', 'rgb(56, 189, 248)');
  await expect(assets).toHaveAttribute('aria-current', 'page');
  await toggle.click();
  await expect(sidebar).toHaveCSS('width', '64px');
  await expect(toggle).toHaveAttribute('title', 'Expand sidebar');
  await expect(network).toHaveAttribute('title', 'Network');
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('hyflow-sidebar-collapsed'))).toBe('true');
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(sidebar).toHaveCSS('width', '64px');
  await network.click();
  await expect(sidebar).toHaveCSS('width', '260px');
  await expect(toggle).toHaveAttribute('title', 'Collapse sidebar');
  await expect(network).toHaveAttribute('aria-expanded', 'true');
  await expect(assets).toHaveAttribute('aria-current', 'page');
  await expect(sidebar.locator('.nav-group[aria-expanded="true"]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('hyflow-sidebar-collapsed'))).toBe('false');
});

test('W17-A.1 preserves mobile touch targets and reduced motion in RTL', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await enter(page, '/network/facilities');
  await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.getByRole('button', { name: 'تبديل قائمة التنقل' }).click();
  const drawer = page.getByRole('dialog');
  const network = drawer.getByRole('button', { name: 'الشبكة', exact: true });
  await expect(network).toHaveAttribute('aria-expanded', 'true');
  await expect(network).toHaveCSS('min-height', '44px');
  await expect(network).toHaveCSS('transition-duration', '0s');
  await expect(drawer.locator('.nav-item[aria-current="page"]')).toHaveCSS('border-right-width', '3px');
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
});


test('W17-A.1 correction preserves permanent demo categories and account access', async ({ page }) => {
  await enter(page);
  const nav = page.getByRole('navigation');
  await expect(nav.locator('.nav-group')).toHaveCount(6);
  await expect(nav.locator('.nav-label')).toHaveCount(0);
  await expect(nav.locator(':scope > a').first()).toHaveText('Overview');
  await expect(nav.locator('[data-group=network] .nav-children a')).toHaveText(['Map', 'Pipeline Systems', 'Pipelines', 'Facilities', 'Equipment']);
  await nav.getByRole('link', { name: 'Pipeline Systems', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pipeline Systems', exact: true })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Pipelines', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Pipelines', exact: true })).toBeVisible();
  await expect(page.getByRole('table')).toContainText('N-P01');
  await expect(page.getByRole('table')).not.toContainText('S-P01');
  await nav.getByRole('link', { name: 'Equipment', exact: true }).click();
  await page.getByRole('link', {name:'DEMO-EQ-01'}).click();
  await expect(page.getByRole('heading',{name:'Demo pump'})).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('table')).toContainText('DEMO-EQ-01');

  for (const name of ['Network', 'Monitoring', 'Operations', 'Digital Twin', 'Simulation', 'Administration']) {
    await expect(nav.getByRole('button', { name, exact: true })).toBeVisible();
  }
  for (const name of ['Digital Twin', 'Simulation']) {
    const category = nav.getByRole('button', { name, exact: true });
    await expect(category).toBeDisabled();
    await expect(category).toHaveAttribute('aria-expanded', 'false');
    await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(0);
  }
  await expect(nav.getByRole('button', { name: 'Network', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await nav.getByRole('button', { name: 'Monitoring', exact: true }).click();
  await expect(nav.locator('.nav-group[aria-expanded="true"]')).toHaveCount(1);
  await expect(nav.getByRole('link', { name: 'My Tasks', exact: true })).toHaveAttribute('href', '/work');
  await expect(nav.getByRole('link', { name: 'Notifications', exact: true })).toHaveAttribute('href', '/notifications');
  const account = nav.getByRole('link', { name: 'My Account', exact: true });
  await expect(account).toHaveAttribute('href', '/profile');
  await account.click();
  await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible();
});
