import { expect, test, type Page } from '@playwright/test';

const api = '**/hyflo/api/v1';
const scopePath = /\/hyflo\/api\/v1\/me\/operating-scopes(?:\?|$)/;
const emptyScopes = { items: [], nextAfterId: null };

test.beforeEach(async ({ page }) => {
  await page.route(scopePath, (route) => route.fulfill({ json: emptyScopes }));
  await page.route('**/hyflo/api/v1/me/company-operating-scopes*', route => route.fulfill({ json: emptyScopes }));
});

function tokens(id: number, accessMs = 600_000) {
  return {
    tokenType: 'Bearer',
    accessToken: 'fixture-access-' + id,
    refreshToken: 'fixture-refresh-' + id,
    accessExpiresAt: new Date(Date.now() + accessMs).toISOString(),
    sessionExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  };
}

async function signIn(page: Page) {
  await page.getByLabel('Username').fill('qa.operator');
  await page.getByLabel('Password', { exact: true }).fill('fixture-pass');
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function mockProfile(page: Page) {
  await page.route(api + '/me/profile', async (route) => {
    expect(route.request().method()).toBe('GET');
    expect(route.request().headers().authorization).toBe('Bearer fixture-access-1');
    await route.fulfill({ json: { username: 'qa.operator', email: 'qa@example.test', companyId: 1 } });
  });
}

test('uses the API profile, rotates the session and revokes the current session on sign-out', async ({ page }) => {
  await page.route(api + '/auth/login', async (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ username: 'qa.operator', password: 'fixture-pass' });
    await route.fulfill({ json: tokens(1, 6000) });
  });
  await mockProfile(page);
  await page.route(api + '/auth/refresh', async (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ refreshToken: 'fixture-refresh-1' });
    await route.fulfill({ json: tokens(2) });
  });
  await page.route(api + '/auth/logout', async (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().headers().authorization).toBe('Bearer fixture-access-2');
    await route.fulfill({ status: 204 });
  });

  await page.goto('/profile');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('Demo credentials', { exact: false })).toHaveCount(0);
  const refresh = page.waitForResponse('**/auth/refresh');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await expect(page.getByText('qa@example.test')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Account' })).toHaveText('QA');
  await expect(page.getByRole('combobox', { name: 'Operating scope' })).toHaveCount(0);
  await expect(page.getByRole('navigation').getByText('Network')).toHaveCount(0);
  expect(await page.evaluate(() => ({
    session: JSON.stringify(sessionStorage), local: JSON.stringify(localStorage),
  }))).toEqual({ session: '{"hyflow-locale":"en"}', local: '{}' });
  await refresh;
  await page.getByRole('button', { name: 'Account' }).click();
  const logout = page.waitForResponse('**/auth/logout');
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  expect((await logout).status()).toBe(204);
  await expect(page).toHaveURL(/\/login$/);
});

test('keeps rejected logins outside the shell and prompts for sign-in after refresh rejection', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('hyflow-demo-session', 'entered'));
  await page.route(api + '/auth/login', async (route) => {
    await route.fulfill({ status: 401 });
  }, { times: 1 });
  await page.goto('/overview');
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page);
  await expect(page.getByRole('alert')).toHaveText('Sign-in details were rejected.');
  await expect(page.getByRole('navigation')).toHaveCount(0);

  await page.route(api + '/auth/login', (route) => route.fulfill({ json: tokens(1, 6000) }));
  await mockProfile(page);
  await page.route(api + '/auth/refresh', (route) => route.fulfill({ status: 401 }));
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Your session ended. Sign in again.');
  await expect(page).toHaveURL(/\/login$/);
});

async function mockScopeSession(page: Page) {
  await page.route(api + '/auth/login', (route) => route.fulfill({ json: tokens(1) }));
  await mockProfile(page);
  await page.route(api + '/auth/logout', (route) => route.fulfill({ status: 204 }));
}

const picker = (page: Page) => page.getByRole('combobox', { name: 'Operating scope' });
const scopeItem = (id: string, label: string) => ({ scopeId: 'pipeline-system:' + id, label });

test('loads the authorized register and switches the workspace using server IDs', async ({ page }) => {
  await mockScopeSession(page);
  let releaseFirst!: () => void;
  const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const start = 9007199254740993n;
  const id = (offset: number) => String(start + BigInt(offset));
  const items = Array.from({ length: 100 }, (_, i) => scopeItem(id(i), 'Pipeline system ' + (i + 1)));
  const additional = scopeItem(id(100), 'Another authorized system');
  await page.route(scopePath, async (route) => {
    expect(route.request().method()).toBe('GET');
    expect(route.request().headers().authorization).toBe('Bearer fixture-access-1');
    expect(new URL(route.request().url()).port).toBe('4174');
    const cursor = new URL(route.request().url()).searchParams.get('afterId');
    if (cursor === null) {
      await first;
      await route.fulfill({ json: { items, nextAfterId: id(99) } });
    } else {
      expect(cursor).toBe(id(99));
      await route.fulfill({ json: { items: [additional], nextAfterId: null } });
    }
  });

  await page.goto('/overview');
  await signIn(page);
  await expect(page.getByRole('status')).toHaveText('Loading operating scopes…');
  await expect(picker(page)).toHaveCount(0);
  releaseFirst();
  await expect(picker(page)).toHaveValue('');
  const overview = page.locator('main .page-context');
  await picker(page).selectOption(items[0].scopeId);
  await expect(overview).toHaveText(items[0].label);
  await picker(page).selectOption(items[1].scopeId);
  await expect(overview).toHaveText(items[1].label);

  await page.getByRole('link', { name: 'Operating scopes' }).click();
  await expect(page.getByRole('rowheader', { name: items[0].label, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Load more scopes' }).click();
  await expect(page.getByRole('rowheader', { name: additional.label })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load more scopes' })).toHaveCount(0);
  await picker(page).selectOption(additional.scopeId);
  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(overview).toHaveText(additional.label);
  await expect(overview.getByText(items[0].label, { exact: true })).toHaveCount(0);
});

test('retries an unavailable scope read and selects a sole result', async ({ page }) => {
  await mockScopeSession(page);
  const sole = scopeItem('20', 'Authorized system');
  await page.route(scopePath, (route) => route.fulfill({ json: { items: [sole], nextAfterId: null } }));
  await page.route(scopePath, (route) => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto('/overview');
  await signIn(page);
  await expect(page.getByRole('alert')).toHaveText('Operating scopes could not be loaded.');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(picker(page)).toHaveValue(sole.scopeId);
  await expect(page.locator('main .page-context')).toHaveText(sole.label);
});

test('clears scope context on reload and ignores a superseded continuation', async ({ page }) => {
  await mockScopeSession(page);
  const initial = scopeItem('30', 'Formerly authorized');
  let releasePage!: () => void;
  const pending = new Promise<void>((resolve) => { releasePage = resolve; });
  let initialReads = 0;
  let pageResolved!: () => void;
  const attemptedPage = new Promise<void>((resolve) => { pageResolved = resolve; });
  await page.route(scopePath, async (route) => {
    if (new URL(route.request().url()).searchParams.has('afterId')) {
      await pending;
      try {
        await route.fulfill({ json: { items: [scopeItem('31', 'Stale continuation')], nextAfterId: null } });
      } catch {
        // Browsers can discard a routed request when the application aborts it.
      } finally {
        pageResolved();
      }
      return;
    }
    initialReads += 1;
    await route.fulfill({ json: initialReads === 1 ? { items: [initial], nextAfterId: '30' } : emptyScopes });
  });
  await page.goto('/administration');
  await signIn(page);
  await picker(page).selectOption(initial.scopeId);
  const requested = page.waitForRequest((request) => new URL(request.url()).searchParams.get('afterId') === '30');
  await page.getByRole('button', { name: 'Load more scopes' }).click();
  await requested;

  await page.getByRole('button', { name: 'Reload scopes' }).click();
  await expect(page.getByRole('status')).toHaveText('No operating scopes are assigned to your account.');
  releasePage();
  await attemptedPage;
  await expect(page.getByRole('rowheader', { name: 'Stale continuation' })).toHaveCount(0);
  await expect(picker(page)).toHaveCount(0);
  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(page.locator('main .page-context')).toHaveCount(0);
});

test('uses one session refresh for scope authentication and reports a denied retry', async ({ page }) => {
  await mockScopeSession(page);
  let refreshes = 0;
  let reads = 0;
  await page.route(api + '/auth/refresh', (route) => {
    refreshes += 1;
    return route.fulfill({ json: tokens(2) });
  });
  await page.route(scopePath, (route) => {
    reads += 1;
    expect(route.request().headers().authorization).toBe('Bearer fixture-access-' + reads);
    return route.fulfill({ status: reads === 1 ? 401 : 403 });
  });
  await page.goto('/overview');
  await signIn(page);
  await expect(page.getByRole('alert')).toHaveText('Access to operating scopes was denied.');
  expect(refreshes).toBe(1);
  expect(reads).toBe(2);
  await expect(picker(page)).toHaveCount(0);
});

test('paginates companies independently and preserves a system with the same numeric ID', async ({ page }) => {
  await mockScopeSession(page);
  await page.route(scopePath, route => route.fulfill({ json: { items: [scopeItem('10', 'System ten')], nextAfterId: null } }));
  await page.route('**/me/company-operating-scopes*', route => {
    const cursor = new URL(route.request().url()).searchParams.get('afterId');
    const item = { scopeId: 'company:' + (cursor ? '11' : '10'), label: cursor ? 'Second company' : 'Company ten', network: true, overviewInventory: false };
    return route.fulfill({ json: { items: [item], nextAfterId: cursor ? null : '10' } });
  });
  await page.goto('/administration');
  await signIn(page);
  await expect(picker(page).locator('option[value="pipeline-system:10"]')).toHaveCount(1);
  await expect(picker(page).locator('option[value="company:10"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Load more companies' }).click();
  await expect(page.getByRole('rowheader', { name: 'Second company' })).toBeVisible();
  await picker(page).selectOption('company:11');
  await expect(picker(page)).toHaveValue('company:11');
});

for (const [label, bad] of [
  ['bad flag', { scopeId: 'company:10', label: 'Invalid', network: 'true', overviewInventory: false }],
  ['wrong prefix', { scopeId: 'pipeline-system:10', label: 'Invalid', network: true, overviewInventory: false }],
  ['no capability', { scopeId: 'company:10', label: 'Invalid', network: false, overviewInventory: false }],
] as const) {
  test('rejects company discovery with ' + label + ' without removing verified systems', async ({ page }) => {
    await mockScopeSession(page);
    await page.route(scopePath, route => route.fulfill({ json: { items: [scopeItem('10', 'Authorized system')], nextAfterId: null } }));
    await page.route('**/me/company-operating-scopes*', route => route.fulfill({ json: { items: [bad], nextAfterId: null } }));
    await page.goto('/administration');
    await signIn(page);
    await expect(page.getByRole('alert')).toHaveText('Operating scopes could not be loaded.');
    await expect(picker(page).locator('option[value="pipeline-system:10"]')).toHaveCount(1);
    await expect(picker(page).locator('option[value^="company:"]')).toHaveCount(0);
    await expect(picker(page)).toHaveValue('');
  });
}

test('rejects a repeated company cursor and keeps the verified system', async ({ page }) => {
  await mockScopeSession(page);
  await page.route(scopePath, route => route.fulfill({ json: { items: [scopeItem('10', 'System ten')], nextAfterId: null } }));
  await page.route('**/me/company-operating-scopes*', route => route.fulfill({ json: {
    items: [{ scopeId: 'company:10', label: 'Company ten', network: true, overviewInventory: false }], nextAfterId: '10',
  } }));
  await page.goto('/administration');
  await signIn(page);
  await page.getByRole('button', { name: 'Load more companies' }).click();
  await expect(page.getByRole('alert')).toHaveText('Operating scopes could not be loaded.');
  await expect(picker(page).locator('option[value="pipeline-system:10"]')).toHaveCount(1);
  await expect(picker(page).locator('option[value="company:10"]')).toHaveCount(1);
});
