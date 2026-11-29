import { expect, test, type Page } from '@playwright/test';

const api = '**/hyflo/api/v1';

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
