import { expect, test, type Page, type Response } from '@playwright/test';

const identityPath = '/hyflo/api/v1';
const account = 'r02-smoke';
const email = 'r02-smoke@example.invalid';

function smokePassword(): string {
  const value = process.env.HYFLO_R02_PASSWORD;
  if (!value) throw new Error('Run the live Identity suite with the isolated backend runner.');
  return value;
}

function responseFor(page: Page, path: string, method = 'POST') {
  return page.waitForResponse(
    response => new URL(response.url()).pathname === identityPath + path
      && response.request().method() === method,
    { timeout: 20_000 },
  );
}

async function signIn(page: Page, password: string) {
  await page.getByLabel('Username').fill(account);
  try {
    await page.getByLabel('Password', { exact: true }).fill(password);
  } catch {
    throw new Error('Could not enter the synthetic password in the browser.');
  }
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function issuedTokens(response: Response) {
  expect(response.status()).toBe(200);
  return await response.json() as {
    accessToken: string;
    refreshToken: string;
    sessionExpiresAt: string;
  };
}

test('rejects an invalid password without opening the workspace', async ({ page }) => {
  await page.goto('/overview');
  const login = responseFor(page, '/auth/login');
  await signIn(page, 'r02-invalid-password');
  expect((await login).status()).toBe(401);
  await expect(page.getByRole('alert')).toHaveText('Sign-in details were rejected.');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('navigation')).toHaveCount(0);
});

test('loads the live profile, rotates tokens, and revokes the session at logout', async ({ page }) => {
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/login$/);
  const login = responseFor(page, '/auth/login');
  const profile = responseFor(page, '/me/profile', 'GET');
  const scopes = responseFor(page, '/me/operating-scopes', 'GET');
  const refresh = responseFor(page, '/auth/refresh');
  await signIn(page, smokePassword());

  const initial = await issuedTokens(await login);
  expect((await profile).status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  const scopeResponse = await scopes;
  expect(scopeResponse.status()).toBe(200);
  expect(await scopeResponse.json()).toEqual({ items: [], nextAfterId: null });
  await page.getByRole('link', { name: 'Operating scopes' }).click();
  await expect(page.getByRole('status')).toHaveText('No operating scopes are assigned to your account.');
  await expect(page.getByRole('combobox', { name: 'Operating scope' })).toHaveCount(0);

  const rotated = await issuedTokens(await refresh);
  // Compare without including token values in assertion output.
  expect(Boolean(rotated.accessToken && rotated.accessToken !== initial.accessToken)).toBe(true);
  expect(Boolean(rotated.refreshToken && rotated.refreshToken !== initial.refreshToken)).toBe(true);
  expect(rotated.sessionExpiresAt).toBe(initial.sessionExpiresAt);

  await page.getByRole('button', { name: 'Account' }).click();
  const logout = responseFor(page, '/auth/logout');
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  const response = await logout;
  expect(response.status()).toBe(204);
  await expect(page).toHaveURL(/\/login$/);

  const authorization = (await response.request().allHeaders()).authorization;
  expect(Boolean(authorization?.startsWith('Bearer '))).toBe(true);
  // Run the probe inside the browser to keep the bearer out of Playwright's HTTP error rendering.
  const revokedStatus = await page.evaluate(async ({ path, bearer }) => {
    const profileResponse = await fetch(path, { headers: { Authorization: bearer }, cache: 'no-store' });
    return profileResponse.status;
  }, { path: identityPath + '/me/profile', bearer: authorization });
  expect(revokedStatus).toBe(401);
});

test('returns the browser to sign-in when the live session expires', async ({ page }) => {
  await page.goto('/overview');
  const login = responseFor(page, '/auth/login');
  const refresh = responseFor(page, '/auth/refresh');
  await signIn(page, smokePassword());
  const issued = await issuedTokens(await login);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  const rotated = await issuedTokens(await refresh);
  expect(rotated.sessionExpiresAt).toBe(issued.sessionExpiresAt);

  const deadline = Date.parse(issued.sessionExpiresAt);
  expect(Number.isFinite(deadline)).toBe(true);
  await expect(page.getByRole('status')).toHaveText('Your session ended. Sign in again.', { timeout: 35_000 });
  await expect(page).toHaveURL(/\/login$/);
  // The client can end within one second of the absolute expiry instead of refreshing again.
  expect(Date.now()).toBeGreaterThanOrEqual(deadline - 1_000);
  await expect.poll(() => Date.now(), { timeout: 5_000 }).toBeGreaterThanOrEqual(deadline);
});

test('shows an unavailable message when the API proxy cannot connect', async ({ page }) => {
  await page.goto('http://127.0.0.1:14176/login');
  const login = responseFor(page, '/auth/login');
  await signIn(page, 'r02-unavailable-check');
  expect((await login).status()).toBeGreaterThanOrEqual(500);
  await expect(page.getByRole('alert')).toHaveText('Sign-in is temporarily unavailable.');
  await expect(page).toHaveURL(/\/login$/);
});

test('@r07 opens the live Network and switches to a genuinely empty scope', async ({ page }) => {
  await page.goto('/overview');
  const scopeResponse = responseFor(page, '/me/operating-scopes', 'GET');
  await signIn(page, smokePassword());
  expect((await scopeResponse).status()).toBe(200);
  const picker = page.getByRole('combobox', { name: 'Operating scope' });
  await expect(picker).toHaveValue('');
  const numbers = page.getByRole('region', { name: 'Network inventory' }).locator('strong, dd');

  const alphaInventory = responseFor(page, '/overview/inventory', 'GET');
  await picker.selectOption({ label: 'R07 Alpha' });
  const alpha = await alphaInventory;
  expect(alpha.status()).toBe(200);
  expect(await alpha.json()).toMatchObject({
    pipelineSystems: 1, pipelines: 2, stations: 1, inletTerminals: 0, outletTerminals: 1,
  });
  await expect(numbers).toHaveText(['1', '2', '1', '0', '1']);

  await page.getByRole('button', { name: 'Network', exact: true }).click();
  const alphaGraph = responseFor(page, '/network/graph', 'GET');
  await page.getByRole('link', { name: 'Network topology' }).click();
  expect((await alphaGraph).status()).toBe(200);
  const schematic = page.getByRole('region', { name: 'Network schematic' });
  await expect(schematic.getByText('Not to scale')).toBeVisible();
  await schematic.getByRole('link', { name: /R07 station node/ }).click();
  await expect(page.getByRole('heading', { name: 'R07 station' })).toBeVisible();
  await expect(page.getByText('Latest published system revision', { exact: false })).toContainText('2');

  const betaGraph = responseFor(page, '/network/graph', 'GET');
  await picker.selectOption({ label: 'R07 Beta' });
  const empty = await betaGraph;
  expect(empty.status()).toBe(200);
  expect(await empty.json()).toMatchObject({ nodes: [], connections: [], latestPublishedRevision: null });
  await expect(page).toHaveURL(/\/network$/);
  await expect(page.getByRole('status')).toHaveText('No connections for this operating scope.');
  await expect(schematic).toHaveCount(0);
  await expect(page.getByText('R07 station', { exact: false })).toHaveCount(0);

  const betaInventory = responseFor(page, '/overview/inventory', 'GET');
  await page.getByRole('link', { name: 'Overview' }).click();
  const beta = await betaInventory;
  expect(beta.status()).toBe(200);
  expect(await beta.json()).toMatchObject({
    pipelineSystems: 1, pipelines: 0, stations: 0, inletTerminals: 0, outletTerminals: 0,
  });
  await expect(numbers).toHaveText(['1', '0', '0', '0', '0']);

  await page.getByRole('button', { name: 'Network', exact: true }).click();
  await page.getByRole('link', { name: 'Network topology' }).click();
  const emptyPipelines = responseFor(page, '/network/pipelines', 'GET');
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  expect(await (await emptyPipelines).json()).toMatchObject({ items: [], nextAfterId: null });
  await expect(page.getByRole('status')).toHaveText('No pipelines for this operating scope.');

  const assetPage = responseFor(page, '/network/assets', 'GET');
  const pipelinePage = responseFor(page, '/network/pipelines', 'GET');
  const geometryResponse = page.waitForResponse(async response =>
    new RegExp('^' + identityPath + '/network/pipelines/[1-9][0-9]*/geometry$').test(new URL(response.url()).pathname)
      && response.request().method() === 'GET' && response.ok()
      && (await response.json()).pipeline.code === 'R07_PIPE');
  await picker.selectOption({ label: 'R07 Alpha' });
  const list = await pipelinePage;
  expect(list.status()).toBe(200);
  const payload = await list.json();
  expect(payload.items).toHaveLength(2);
  const pipeline = payload.items.find(({ code }: { code: string }) => code === 'R07_PIPE');
  const branch = payload.items.find(({ code }: { code: string }) => code === 'R07_BRANCH');
  expect(branch.label).toBe('R07 branch pipeline');
  expect(pipeline).toMatchObject({ code: 'R07_PIPE', label: 'R07 pipeline' });
  const routeResponse = await geometryResponse;
  expect(routeResponse.status()).toBe(200);
  expect(new URL(routeResponse.url()).pathname).toBe(identityPath + '/network/pipelines/' + pipeline.pipelineId + '/geometry');
  expect(new URL(routeResponse.url()).searchParams.get('scopeId')).toBe(payload.scopeId);
  expect(await routeResponse.json()).toMatchObject({
    source: 'CURRENT_RECORDS', horizontalReference: null, pipeline,
    segments: [
      { code: 'R07_ROUTE_WEST', points: [
        { sequence: 1, latitudeDeg: 34, longitudeDeg: 2, chainageKm: 0, elevationM: 150 },
        { sequence: 2, latitudeDeg: 34.0125, longitudeDeg: 2.025, chainageKm: 4, elevationM: null },
      ] },
      { code: 'R07_ROUTE_GAP', points: [] },
      { code: 'R07_ROUTE_EAST', points: [
        { sequence: 1, latitudeDeg: 34.02, longitudeDeg: 2.055, chainageKm: 6, elevationM: 160 },
        { sequence: 2, latitudeDeg: 34.03, longitudeDeg: 2.085, chainageKm: 10, elevationM: 162 },
      ] },
    ],
  });
  const assets = await assetPage;
  expect(assets.status()).toBe(200);
  const assetList = await assets.json();
  expect(assetList.scopeId).toBe(payload.scopeId);
  expect(assetList.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'R07_STATION', facilityTypeCode: 'STATION', location: { latitudeDeg: 34.015, longitudeDeg: 2.025 } }),
    expect.objectContaining({ code: 'R07_OUTLET', facilityTypeCode: 'TERMINAL', location: { latitudeDeg: 34.05, longitudeDeg: 2.077 } }),
    expect.objectContaining({ code: 'R07_NO_LOCATION', facilityTypeCode: 'TERMINAL', location: null }),
  ]));
  const station = assetList.items.find(({ code }: { code: string }) => code === 'R07_STATION');
  const facilityMap = page.getByRole('region', { name: 'Geographic facility map' });
  const stationMarker = facilityMap.getByRole('link', { name: 'Station: R07 station' });
  await expect(stationMarker).toBeVisible();
  await expect(facilityMap.getByRole('link', { name: 'Terminal: R07 outlet' })).toBeVisible();
  await expect(facilityMap.locator('.gis-facility')).toHaveCount(2);
  await expect(facilityMap.getByText('R07 terminal without location')).toHaveCount(0);
  const facilityDetail = page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' &&
      decodeURIComponent(url.pathname) === identityPath + '/network/assets/' + station.assetId;
  });
  await stationMarker.focus();
  await stationMarker.press('Enter');
  const detail = await facilityDetail;
  expect(detail.status()).toBe(200);
  expect(new URL(detail.url()).searchParams.get('scopeId')).toBe(payload.scopeId);
  expect(await detail.json()).toMatchObject({ scopeId: payload.scopeId, asset: station });
  await expect(page.getByRole('heading', { name: 'R07 station' })).toBeVisible();
  await page.goBack();

  const pipelineSelector = page.getByRole('combobox', { name: 'Pipeline', exact: true });
  const search = page.getByRole('searchbox', { name: 'Search pipelines' });
  await search.fill(' r07_branch ');
  await expect(pipelineSelector.getByRole('option', { name: 'R07 branch pipeline' })).toHaveCount(1);
  await expect(pipelineSelector.getByRole('option', { name: 'R07 pipeline', exact: true })).toHaveCount(0);
  await search.clear();
  await pipelineSelector.selectOption(pipeline.pipelineId);
  const map = page.getByRole('img', { name: 'Pipeline route map' });
  await expect(map).toBeVisible();
  await expect(page.getByRole('list', { name: 'Route segments' })).toContainText('Insufficient coordinates');

  await expect(page.getByText('Unspecified datum. The local plot is unreferenced.')).toBeVisible();
  await page.getByRole('button', { name: 'Preview assuming WGS 84' }).click();
  await expect(page.getByText('Approximate preview assuming WGS 84.', { exact: false })).toBeVisible();
  const gis = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(gis.locator('.gis-endpoint')).toHaveCount(4);
  const facilityLayer = page.getByRole('checkbox', { name: 'Facility markers' });
  await facilityLayer.uncheck();
  await expect(gis.getByRole('link', { name: 'Station: R07 station' })).toHaveCount(0);
  await expect(pipelineSelector).toHaveValue(pipeline.pipelineId);
  await page.getByRole('button', { name: 'Fit to selected route' }).click();
  await expect(gis.getByRole('group', { name: 'Map scale' })).toBeVisible();
  await facilityLayer.check();
  await expect(gis.getByRole('link', { name: 'Station: R07 station' })).toBeVisible();
  await page.getByRole('button', { name: 'Fit to system' }).click();
  await page.getByRole('button', { name: 'Return to local plot' }).click();
  await expect(gis).toHaveCount(0);
  await expect(facilityMap.locator('.gis-facility')).toHaveCount(2);

  await page.getByRole('link', { name: 'Elevation', exact: true }).click();
  const profile = page.getByRole('region', { name: 'Longitudinal elevation profile' });
  await expect(profile.getByRole('img', { name: 'Elevation (m) · Chainage (km)' })).toBeVisible();
  await expect(profile.getByText('Unspecified elevation reference')).toBeVisible();
  await expect(profile.getByRole('status')).toHaveText('Partial elevation coverage.');
  await expect(profile.getByRole('listitem')).toHaveText([
    'R07 west segment1/2 usable samples · Isolated samples',
    'R07 unsurveyed segment0/0 usable samples · No usable samples',
    'R07 east segment2/2 usable samples',
  ]);
  await expect(page.getByRole('combobox', { name: 'Pipeline', exact: true })).toHaveValue(pipeline.pipelineId);
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await page.getByRole('button', { name: 'Preview assuming WGS 84' }).click();
  await expect(gis.locator('.gis-endpoint')).toHaveCount(4);
  await pipelineSelector.selectOption(branch.pipelineId);
  await page.getByRole('link', { name: 'Elevation', exact: true }).click();
  await expect(pipelineSelector).toHaveValue(branch.pipelineId);
  await expect(profile.getByRole('listitem')).toContainText('R07 branch segment');
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await page.getByRole('button', { name: 'Preview assuming WGS 84' }).click();
  await expect(gis.locator('.gis-endpoint')).toHaveCount(4);
  const afterSwitch = responseFor(page, '/network/pipelines', 'GET');
  await picker.selectOption({ label: 'R07 Beta' });
  const result = await afterSwitch;
  expect(result.status()).toBe(200);
  expect(await result.json()).toMatchObject({ items: [], nextAfterId: null });
  await expect(page.getByRole('status')).toHaveText('No pipelines for this operating scope.');
  await expect(page.getByRole('combobox', { name: 'Pipeline', exact: true })).toHaveCount(0);
  await expect(map).toHaveCount(0);
  await expect(profile).toHaveCount(0);
  await expect(gis).toHaveCount(0);
  await expect(page.locator('.gis-facility, .gis-route-label')).toHaveCount(0);
  await expect(search).toHaveCount(0);
  await expect(page.getByText('R07 west segment')).toHaveCount(0);
});
