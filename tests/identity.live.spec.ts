import { expect, test, type Locator, type Page, type Request, type Response } from '@playwright/test';
import { access, writeFile } from 'node:fs/promises';

// Drive the actual canonical reference control; the hidden ID is asserted, never assigned.
async function chooseOwnerField(page: Page, field: Locator, value: string) {
  await expect(field).toBeAttached();
  const tag=await field.evaluate(element=>element.tagName);
  if(tag==='SELECT'){await field.selectOption(value);return;}
  const container=field.locator('..');
  const input=container.getByRole('combobox');
  if(!value){
    await container.getByRole('button',{name:'Clear',exact:true}).click();
    await expect(field).toHaveValue('');
    return;
  }
  await input.click();
  await input.press('ArrowDown');
  const target=page.getByRole('option').and(page.locator('[data-choice-id="'+value+'"]'));
  await target.click();
  await expect(field).toHaveValue(value);
}
async function openOwnerPath(page:Page,path:string) {
  await page.evaluate(next=>{history.pushState(null,'',next);dispatchEvent(new PopStateEvent('popstate'));},path);
  await expect(page).toHaveURL(new RegExp(path.replace(/[.*+?^$()|[\]\\]/g,'\\$&')+'$'));
}


const identityPath = '/hyflo/api/v1';
const account = 'r02-smoke';
const email = 'r02-smoke@example.invalid';

function smokePassword(): string {
  const value = process.env.HYFLO_R02_PASSWORD;
  if (!value) throw new Error('Run the live Identity suite with the isolated backend runner.');
  return value;
}

function responseFor(page: Page, path: string, method = 'POST', timeout = 20_000) {
  return page.waitForResponse(
    response => decodeURIComponent(new URL(response.url()).pathname) === decodeURIComponent(identityPath + path)
      && response.request().method() === method,
    { timeout },
  );
}

// Exercise the accepted page-mode endpoints through the real authenticated browser.
async function verifyLiveRegister(target:Page, label:string, endpoint:string, companyId:number) {
  const pending=target.waitForResponse(response=>{
    const url=new URL(response.url());
    return url.pathname===identityPath+endpoint && url.searchParams.has('page') && response.request().method()==='GET';
  });
  const nav=target.locator('#desktop-nav');
  if(!(await nav.getByRole('link',{name:label,exact:true}).isVisible()))await nav.locator('[data-group=network] > button').click();
  await nav.getByRole('link',{name:label,exact:true}).click();
  const response=await pending;
  expect(response.status()).toBe(200);
  const params=new URL(response.url()).searchParams;
  expect(params.get('companyId')).toBe(String(companyId));
  expect(params.get('page')).toBe('0');
  expect(params.get('size')).toBe('25');
  expect(params.get('sort')).toBe('code,asc');
  const result=await response.json();
  expect(result).toMatchObject({page:0,size:25,first:true});
  expect(Array.isArray(result.content)).toBe(true);
  expect(result.totalPages).toBe(Math.ceil(result.totalElements/25));
  await expect(target.locator('.register-table tbody tr')).toHaveCount(result.content.length);
  await target.goBack();
}

// The register link must resolve through the admitted owner endpoint and
// restore the exact register query when returning from canonical detail.
async function verifyLiveRegisterDetail(target:Page, registerPath:string, code:string, name:string,
  detailPath:string, ownerEndpoint:string, companyId:number) {
  await openPath(target,registerPath+'?search='+encodeURIComponent(code));
  const main=target.getByRole('main');
  const link=main.getByRole('link',{name:code,exact:true});
  await expect(link).toHaveAttribute('href',detailPath);
  const original=target.url();
  const pending=responseFor(target,ownerEndpoint,'GET');
  await link.click();
  const response=await pending;
  expect(response.status()).toBe(200);
  expect(new URL(response.url()).searchParams.get('companyId')).toBe(String(companyId));
  await expect(main.getByRole('heading',{name,level:1,exact:true})).toBeVisible();
  await expect(main.getByRole('link',{name:'Back to records',exact:true})
    .or(main.getByRole('button',{name:'Back to records',exact:true}))).toHaveCount(0);
  await target.goBack();
  await expect(target).toHaveURL(original);
  await expect(link).toBeVisible();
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

async function openPath(page: Page, path: string) {
  await page.evaluate(target => {
    history.pushState(null, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

function networkView(context: string, view: 'map' | 'schematic' | 'elevation') {
  return '/network?' + new URLSearchParams({ context, view });
}

async function assertWorkspaceDenial(response: Response) {
  expect(new URL(response.url()).search).toBe('?language=en');
  expect(response.status()).toBe(403);
  expect(response.headers()['cache-control']).toContain('no-store');
  // The UI can stop reading after the denial status. Repeat the read with the same bearer to inspect the complete problem.
  const authorization = (await response.request().allHeaders()).authorization;
  expect(Boolean(authorization?.startsWith('Bearer '))).toBe(true);
  const denial = await response.request().frame().page().request.get(response.url(), { headers: { Authorization: authorization } });
  expect(denial.status()).toBe(403);
  const problem = await denial.json();
  expect(problem).toMatchObject({ code: 'ACCESS_DENIED', detail: 'Access denied' });
  for (const key of ['scopeId', 'pipelineId', 'pipeline', 'segments', 'asset', 'assetId', 'systemContexts']) {
    expect(problem).not.toHaveProperty(key);
  }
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
  await page.getByRole('button', { name: 'Administration', exact: true }).click();
  await page.getByRole('link', { name: 'Operating scopes' }).click();
  const scopeResponse = await scopes;
  expect(scopeResponse.status()).toBe(200);
  expect(await scopeResponse.json()).toEqual({ items: [], nextAfterId: null });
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
  // The listener starts before sign-in. Its observation budget covers the
  // 30-second fixture session, but cannot authorize a refresh past that deadline.
  const refresh = responseFor(page, '/auth/refresh', 'POST', 35_000);
  await signIn(page, smokePassword());
  const issued = await issuedTokens(await login);
  const deadline = Date.parse(issued.sessionExpiresAt);
  expect(Number.isFinite(deadline)).toBe(true);
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  const refreshed = await refresh;
  const rotated = await issuedTokens(refreshed);
  expect(refreshed.request().timing().startTime).toBeLessThan(deadline);
  expect(rotated.sessionExpiresAt).toBe(issued.sessionExpiresAt);
  expect(Boolean(rotated.refreshToken && rotated.refreshToken !== issued.refreshToken)).toBe(true);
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

function networkRequestKind(path: string) {
  if (path === identityPath + '/network/pipelines') return 'pipelineLists';
  if (path === identityPath + '/network/assets') return 'assetLists';
  if (path.startsWith(identityPath + '/network/pipelines/') && path.endsWith('/geometry')) return 'geometryReads';
  if (path.startsWith(identityPath + '/network/assets/')) return 'inspectorReads';
  if (path.startsWith('/maps/natural-earth/') && path.endsWith('.geojson')) return 'basemapReads';
  return undefined;
}

async function measureUsableMap(page: Page) {
  const requests = { pipelineLists: 0, geometryReads: 0, assetLists: 0, basemapReads: 0, inspectorReads: 0 };
  const countRequest = (request: Request) => {
    if (request.method() !== 'GET') return;
    const kind = networkRequestKind(new URL(request.url()).pathname);
    if (kind) requests[kind]++;
  };
  page.on('request', countRequest);
  try {
    const started = await page.evaluate(() => performance.now());
    await page.getByRole('navigation', { name: 'Views', exact: true }).getByRole('link', { name: 'Map', exact: true }).click();
    const map = page.getByRole('region', { name: 'Geographic pipeline map' });
    await Promise.all([
      expect(map.locator('.gis-endpoint')).toHaveCount(4),
      expect(map.getByText('R07 pipeline', { exact: true })).toBeVisible(),
      expect(map.getByText('R07 branch pipeline', { exact: true })).toBeVisible(),
      expect(map.getByRole('link', { name: 'Station: R07 station' })).toBeVisible(),
      expect(map.getByRole('link', { name: 'Terminal: R07 outlet' })).toBeVisible(),
      expect(map.locator('.gis-facility')).toHaveCount(2),
      expect(map.getByRole('group', { name: 'Map scale' })).toBeVisible(),
      expect(page.getByRole('button', { name: 'Fit to system' })).toBeEnabled(),
    ]);
    const workload = await page.evaluate(async ({ started, routePrefix }) => {
      // Observe a frame after the map and controls become usable.
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const geometry = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        .filter(entry => entry.startTime >= started && new URL(entry.name).pathname.startsWith(routePrefix)
          && new URL(entry.name).pathname.endsWith('/geometry'));
      return {
        usableMs: Math.round(performance.now() - started),
        geometryResponses: geometry.length,
        encodedGeometryBodyBytes: geometry.reduce((total, entry) =>
          total + (entry.transferSize > 0 ? entry.encodedBodySize : 0), 0),
        decodedGeometryBodyBytes: geometry.reduce((total, entry) => total + entry.decodedBodySize, 0),
        zeroTransferGeometryResponses: geometry.filter(entry => entry.transferSize === 0).length,
        compressedGeometryResponses: geometry.filter(entry => entry.encodedBodySize < entry.decodedBodySize).length,
      };
    }, { started, routePrefix: identityPath + '/network/pipelines/' });
    expect(requests).toMatchObject({ pipelineLists: 1, geometryReads: 2, assetLists: 1, inspectorReads: 0 });
    expect(workload.geometryResponses).toBe(requests.geometryReads);
    expect(workload.decodedGeometryBodyBytes).toBeGreaterThan(0);
    return { ...requests, ...workload };
  } finally {
    page.off('request', countRequest);
  }
}

async function selectRouteOnMap(map: Locator, pipelineId: string) {
  await map.scrollIntoViewIfNeeded();
  const endpoint = map.locator(`.gis-endpoint[data-pipeline-id="${pipelineId}"]`).first();
  const canvas = map.locator('.maplibregl-canvas');
  const [point, frame] = await Promise.all([endpoint.boundingBox(), canvas.boundingBox()]);
  if (!point || !frame) throw new Error('The synthetic route endpoint is outside the map.');
  await canvas.click({ position: {
    x: point.x + point.width / 2 - frame.x,
    y: point.y + point.height / 2 - frame.y,
  } });
  await expect(endpoint).toHaveClass(/gis-endpoint-selected/);
}

async function verifyProtectedScopeDenials(page: Page, beta: Response, pipelineId: string, assetId: string) {
  const authorization = (await beta.request().allHeaders()).authorization;
  expect(Boolean(authorization?.startsWith('Bearer '))).toBe(true);
  const scopeId = new URL(beta.url()).searchParams.get('scopeId');
  expect(Boolean(scopeId)).toBe(true);
  const knownAbsent = '999999999';
  const endpoints = [
    `/network/pipelines/${pipelineId}/geometry`, `/network/pipelines/${knownAbsent}/geometry`,
    `/network/assets/${encodeURIComponent(assetId)}`, `/network/assets/facility:${knownAbsent}`,
  ];
  const outcomes = await page.evaluate(async ({ endpoints, scope, bearer, prefix }) => {
    // Keep the existing bearer and synthetic resource identifiers out of output.
    return await Promise.all(endpoints.map(async path => {
      const response = await fetch(prefix + path + '?' + new URLSearchParams({ scopeId: scope! }), {
        headers: { Authorization: bearer }, cache: 'no-store',
      });
      const problem = await response.json();
      const protectedKeys = ['pipeline', 'pipelineId', 'segments', 'asset', 'assetId', 'scopeId', 'latestPublishedRevision'];
      return {
        status: response.status, code: problem.code, detail: problem.detail,
        noStore: response.headers.get('cache-control')?.includes('no-store'),
        containsProtectedFields: protectedKeys.some(key => Object.hasOwn(problem, key)),
      };
    }));
  }, { endpoints, scope: scopeId, bearer: authorization, prefix: identityPath });
  expect(outcomes).toEqual(Array.from({ length: 4 }, () => ({
    status: 403, code: 'ACCESS_DENIED', detail: 'Access denied', noStore: true, containsProtectedFields: false,
  })));
}

test('@r07 verifies and measures the live GIS handover', async ({ page, browser }) => {
  await page.goto('/overview');
  const inventory = responseFor(page, '/workspace/overview/inventory', 'GET');
  await signIn(page, smokePassword());
  const inventoryResponse = await inventory;
  expect(inventoryResponse.status()).toBe(200);
  const { items: inventoryItems } = await inventoryResponse.json();
  const alpha = inventoryItems.find((row: { label: string }) => row.label === 'R07 Alpha');
  const beta = inventoryItems.find((row: { label: string }) => row.label === 'R07 Beta');
  expect(alpha).toMatchObject({ pipelineSystems: 1, pipelines: 2, stations: 1, pumpingStations: 1, compressionStations: 0, inletTerminals: 0, outletTerminals: 1 });
  for(const row of [alpha,beta]){
    expect(Array.isArray(row.productCounts)).toBe(true);
    expect(row.productCounts.reduce((sum:number,item:{pipelineSystems:number})=>sum+item.pipelineSystems,0)).toBe(row.pipelineSystems);
    expect(row.productCounts.reduce((sum:number,item:{pipelines:number})=>sum+item.pipelines,0)).toBe(row.pipelines);
  }
  expect(beta).toMatchObject({ pipelineSystems: 1, pipelines: 0, stations: 0, pumpingStations: 0, compressionStations: 0, inletTerminals: 0, outletTerminals: 0 });
  await expect(page.getByRole('region', { name: 'R07 Alpha' }).locator('.summary-card > .inventory-card-heading > strong, .summary-card:last-child dd')).toHaveText(['1', '2', '1', '1', '0']);
  await expect(page.getByRole('combobox', { name: 'Operating scope' })).toHaveCount(0);
  await expect(page.locator('#desktop-nav').getByRole('button', { name: 'Network', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('main').getByRole('link', { name: 'Network topology', exact: true })).toHaveCount(0);
  await page.evaluate(()=>{history.pushState(null,'','/network');dispatchEvent(new PopStateEvent('popstate'));});
  await page.getByRole('link', { name: 'R07 Alpha', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'R07 Alpha', exact: true })).toBeVisible();
  const systemTabs = page.getByRole('navigation', { name: 'Views', exact: true });
  await expect(systemTabs.getByRole('link', { name: 'Information', exact: true })).toHaveAttribute('aria-current', 'page');
  const membership = responseFor(page, '/network/pipelines', 'GET');
  await systemTabs.getByRole('link', { name: 'Pipelines', exact: true }).click();
  const memberResponse = await membership;
  expect(memberResponse.status()).toBe(200);
  expect(new URL(memberResponse.url()).searchParams.get('scopeId')).toBe(alpha.contextId);
  const members = await memberResponse.json();
  expect(members.items.map((item: { code: string }) => item.code).sort()).toEqual(['R07_BRANCH', 'R07_PIPE']);
  for (const member of members.items) {
    await expect(page.getByRole('region', { name: 'Pipelines', exact: true }).getByRole('link', { name: member.label, exact: true })).toHaveAttribute('href', '/network/pipelines/' + member.pipelineId);
  }
  const alphaGraph = responseFor(page, '/network/schematic', 'GET');
  await systemTabs.getByRole('link', { name: 'Physical Diagram', exact: true }).click();
  expect((await alphaGraph).status()).toBe(200);
  const schematic = page.getByRole('region', { name: 'Network schematic' });
  await expect(schematic.getByText('Not to scale')).toBeVisible();
  const systemGraph = await (await alphaGraph).json();
  const edgeByCode = (code: string) => systemGraph.connections.find((edge: { code: string }) => edge.code === code);
  expect(edgeByCode('R07_EDGE')).toMatchObject({ segmentId: null, pipelineId: null });
  await expect(schematic.locator('[data-edge]')).toHaveCount(systemGraph.connections.length);
  await expect(schematic.locator('[data-node]')).toHaveCount(systemGraph.nodes.length);
  for (const node of systemGraph.nodes) {
    if (!node.assetId) continue;
    const site = systemGraph.facilities.find((row: { assetId: string }) => row.assetId === node.assetId);
    await expect(schematic.locator('[data-node="' + node.nodeId + '"] [data-marker]')).toHaveAttribute('data-marker', site.markerKind);
  }
  async function checkSelection(label: string, code: string) {
    const pending = responseFor(page, '/network/schematic', 'GET');
    await schematicSelector.selectOption({ label });
    const payload = await (await pending).json();
    const edge = edgeByCode(code);
    expect(edge.segmentId).toMatch(/^[1-9][0-9]*$/);
    expect(payload.pipeline.pipelineId).toBe(edge.pipelineId);
    expect(payload.connections).toEqual([edge]);
    await expect(schematic.locator('[data-edge]')).toHaveCount(1);
    await expect(schematic.locator('[data-edge]')).toHaveAttribute('data-edge', edge.connectionId);
    await expect(page.getByRole('list', { name: 'Network connections' })).toContainText('Segment ' + edge.segmentId);
  }
  const schematicSelector = page.getByRole('combobox', { name: 'Schematic selection' });
  await expect(schematicSelector.getByRole('option')).toHaveCount(3);
  await checkSelection('R07 pipeline', 'R07_MAIN_EDGE');
  await expect(page.getByRole('list', { name: 'Network connections' })).toContainText('R07_MAIN_EDGE');
  await expect(page.getByRole('list', { name: 'Network connections' })).not.toContainText('R07_BRANCH_EDGE');
  await checkSelection('R07 branch pipeline', 'R07_BRANCH_EDGE');
  await expect(page.getByRole('list', { name: 'Network connections' })).toContainText('R07_BRANCH_EDGE');
  await expect(schematic.getByRole('link', { name: /R07 unlocated node/ })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Network connections' })).not.toContainText('R07_MAIN_EDGE');
  await schematic.getByRole('link', { name: /R07 unlocated node/ }).press('Enter');
  await expect(page.getByRole('heading', { name: 'R07 terminal without location' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to Network', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(schematicSelector.locator('option:checked')).toHaveText('R07 branch pipeline');
  const facilityLink = page.getByRole('link', { name: 'R07 terminal without location', exact: true });
  await expect(facilityLink).toBeVisible();
  await expect(page.getByRole('list', { name: 'Network connections' })).toContainText('R07_BRANCH_EDGE');
  await schematicSelector.selectOption('');
  await expect(page.getByRole('list', { name: 'Network connections' })).toContainText('R07_EDGE');
  const trials = [];
  const views = page.getByRole('navigation', { name: 'Views', exact: true });
  const profileRequests: string[] = [];
  const countProfileRequest = (request: import('@playwright/test').Request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith(identityPath + '/network/') || /natural-earth|basemap|satellite/.test(path)) profileRequests.push(path);
  };
  page.on('request', countProfileRequest);
  const profileStart = await page.evaluate(() => performance.now());
  const branchProfileResponse = page.waitForResponse(async response =>
    response.ok() && /\/network\/pipelines\/[1-9][0-9]*\/geometry$/.test(new URL(response.url()).pathname)
    && (await response.json()).pipeline.code === 'R07_BRANCH');
  await views.getByRole('link', { name: 'Elevation profile', exact: true }).click();
  const systemProfiles = page.getByRole('region', { name: 'System profiles', exact: true });
  await expect(systemProfiles.getByRole('img').first()).toBeVisible();
  const firstUsableMs = await page.evaluate(start => Math.round(performance.now() - start), profileStart);
  await expect(systemProfiles.getByRole('img')).toHaveCount(2);
  await expect(systemProfiles.getByText('Unread 0', { exact: true })).toBeVisible();
  await expect(systemProfiles.getByRole('heading', { name: 'R07 pipeline', exact: true })).toBeVisible();
  await expect(systemProfiles.getByRole('heading', { name: 'R07 branch pipeline', exact: true })).toBeVisible();
  await expect(systemProfiles.locator('.profile-details summary')).toHaveCount(2);
  for (const summary of await systemProfiles.locator('.profile-details summary').all()) await summary.click();
  await expect(systemProfiles.getByText('Unspecified elevation reference', { exact: true })).toHaveCount(2);
  await expect(systemProfiles.getByText('R07 branch segment2/2 usable samples', { exact: true })).toBeVisible();
  await expect(systemProfiles.getByText('R07 unsurveyed segment0/0 usable samples · No usable samples')).toBeVisible();
  const branchProfile = await (await branchProfileResponse).json();
  expect(branchProfile.elevationReference).toBeNull();
  expect(branchProfile.segments[0].points.map(({ chainageKm }: { chainageKm: number }) => chainageKm)).toEqual([0, 7]);
  const profileWorkload = await page.evaluate(({ start, prefix }) => {
    const entries = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter(entry => entry.startTime >= start && new URL(entry.name).pathname.startsWith(prefix));
    return {
      settledMs: Math.round(performance.now() - start),
      responses: entries.length,
      encodedBytes: entries.reduce((bytes, entry) => bytes + entry.encodedBodySize, 0),
      decodedBytes: entries.reduce((bytes, entry) => bytes + entry.decodedBodySize, 0),
    };
  }, { start: profileStart, prefix: identityPath + '/network/pipelines' });
  expect(profileRequests.filter(path => path === identityPath + '/network/pipelines')).toHaveLength(1);
  expect(profileRequests.filter(path => path.endsWith('/geometry'))).toHaveLength(2);
  expect(profileRequests).toHaveLength(3);
  expect(profileWorkload.responses).toBe(3);
  expect(profileWorkload.decodedBytes).toBeGreaterThan(0);
  await systemProfiles.getByRole('button', { name: 'Pipeline profile · R07 branch pipeline', exact: true }).click();
  await expect(systemProfiles).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Longitudinal elevation profile' }).getByRole('heading', {
    name: 'R07 branch pipeline', exact: true,
  })).toBeVisible();
  expect(profileRequests).toHaveLength(3);
  page.off('request', countProfileRequest);
  console.log('R07.5.3 live system profiles ' + JSON.stringify({
    chromium: browser.version(), profileRequests: profileRequests.length, firstUsableMs, ...profileWorkload,
  }));
  await views.getByRole('link', { name: 'Physical Diagram', exact: true }).click();
  await expect(schematic).toBeVisible();
  for (let trial = 0; trial < 4; trial++) {
    trials.push(await measureUsableMap(page));
    await views.getByRole('link', { name: 'Physical Diagram', exact: true }).click();
    await expect(schematic).toBeVisible();
  }
  console.log('R07.3.7 map workload ' + JSON.stringify({ chromium: browser.version(), trials }));
  await schematic.getByRole('link', { name: /R07 station node/ }).click();
  await expect(page.getByRole('heading', { name: 'R07 station' })).toBeVisible();
  // W15 Facility information intentionally no longer shows operational revision metadata.
  // Preserve the schematic-node navigation and assert the authorized client Summary instead.
  await expect(page.getByRole('region', { name: 'Summary', exact: true }).first()).toBeVisible();
  await expect(page.getByText('Latest published system revision', { exact: false })).toHaveCount(0);

  const betaGraph = responseFor(page, '/network/schematic', 'GET');
  await openPath(page, networkView(beta.contextId, 'schematic'));
  const empty = await betaGraph;
  expect(empty.status()).toBe(200);
  expect(await empty.json()).toMatchObject({ nodes: [], connections: [], latestPublishedRevision: null });
  await expect(page).toHaveURL(new RegExp('/network\\?context=.*&view=schematic$'));
  await expect(page.getByRole('status')).toHaveText('No connections for this operating scope.');
  await expect(schematic).toHaveCount(0);
  await expect(page.getByText('R07 station', { exact: false })).toHaveCount(0);
  await views.getByRole('link', { name: 'Elevation profile', exact: true }).click();
  await expect(page.getByText('No pipelines for this operating scope.', { exact: true })).toBeVisible();
  await expect(systemProfiles).toHaveCount(0);


  const betaInventory = responseFor(page, '/workspace/overview/inventory', 'GET');
  await page.locator('#desktop-nav').getByRole('link', { name: 'Overview', exact: true }).click();
  expect((await betaInventory).status()).toBe(200);
  await expect(page.getByRole('region', { name: 'R07 Beta' }).locator('.summary-card > .inventory-card-heading > strong, .summary-card:last-child dd')).toHaveText(['1', '0', '0', '0', '0']);

  const emptyPipelines = responseFor(page, '/network/pipelines', 'GET');
  const emptyFacilities = responseFor(page, '/network/assets', 'GET');
  await openPath(page, networkView(beta.contextId, 'map'));
  const emptyPipelineResponse = await emptyPipelines;
  expect(emptyPipelineResponse.status()).toBe(200);
  expect(await emptyPipelineResponse.json()).toMatchObject({ items: [], nextAfterId: null });
  const emptyFacilityResponse = await emptyFacilities;
  expect(emptyFacilityResponse.status()).toBe(200);
  expect(await emptyFacilityResponse.json()).toMatchObject({ items: [], nextAfterId: null });
  await expect(page.getByRole('status').filter({ hasText: /^No pipelines for this operating scope\.$/ })).toBeVisible();
  await expect(page.getByText('Loading map facilities…', { exact: true })).toHaveCount(0);

  const assetPage = responseFor(page, '/network/assets', 'GET');
  const pipelinePage = responseFor(page, '/network/pipelines', 'GET');
  const geometryResponse = page.waitForResponse(async response =>
    new RegExp('^' + identityPath + '/network/pipelines/[1-9][0-9]*/geometry$').test(new URL(response.url()).pathname)
      && response.request().method() === 'GET' && response.ok()
      && (await response.json()).pipeline.code === 'R07_PIPE');
  await openPath(page, networkView(alpha.contextId, 'map'));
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
  // Legacy wildcard-response Asset is verified against its real JSON, not an invented OpenAPI component.
  for(const row of assetList.items)expect(row).toHaveProperty('graphicalSymbolRef',null);
  expect(assetList.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'R07_STATION', facilityTypeCode: 'STATION', location: { latitudeDeg: 34.015, longitudeDeg: 2.025 } }),
    expect.objectContaining({ code: 'R07_OUTLET', facilityTypeCode: 'TERMINAL', location: { latitudeDeg: 34.05, longitudeDeg: 2.077 } }),
    expect.objectContaining({ code: 'R07_NO_LOCATION', facilityTypeCode: 'TERMINAL', location: null }),
  ]));
  const station = assetList.items.find(({ code }: { code: string }) => code === 'R07_STATION');
  const terminal = assetList.items.find(({ code }: { code: string }) => code === 'R07_OUTLET');
  const gis = page.getByRole('region', { name: 'Geographic pipeline map' });
  const stationMarker = gis.getByRole('link', { name: 'Station: R07 station' });
  await expect(stationMarker).toBeVisible();
  await expect(gis.getByRole('link', { name: 'Terminal: R07 outlet' })).toBeVisible();
  await expect(gis.locator('.gis-facility')).toHaveCount(2);
  await expect(gis.getByText('R07 terminal without location')).toHaveCount(0);
  for (const [asset, markerName] of [[station, 'Station: R07 station'], [terminal, 'Terminal: R07 outlet']] as const) {
    const facilityDetail = page.waitForResponse(response => {
      const url = new URL(response.url());
      return response.request().method() === 'GET' &&
        decodeURIComponent(url.pathname) === identityPath + '/workspace/network/assets/' + asset.assetId;
    });
    const marker = gis.getByRole('link', { name: markerName });
    await marker.focus();
    await marker.press('Enter');
    const detail = await facilityDetail;
    expect(detail.status()).toBe(200);
    expect(new URL(detail.url()).search).toBe('?language=en');
    expect(await detail.json()).toMatchObject({ asset: { ...asset, systemScopeIds: [payload.scopeId] } });
    await expect(page.getByRole('heading', { name: asset.label })).toBeVisible();
    await page.goBack();
  }

  const pipelineSelector = page.getByRole('combobox', { name: 'Pipeline', exact: true });
  const search = page.getByRole('searchbox', { name: 'Search pipelines' });
  await search.fill(' r07_branch ');
  await expect(pipelineSelector.getByRole('option', { name: 'R07 branch pipeline' })).toHaveCount(1);
  await expect(pipelineSelector.getByRole('option', { name: 'R07 pipeline', exact: true })).toHaveCount(0);
  await search.clear();
  await pipelineSelector.selectOption(pipeline.pipelineId);
  const map = page.getByRole('img', { name: 'Pipeline route map' });
  await expect(map).toHaveCount(0);
  await page.getByText('Route details', { exact: true }).click();
  await expect(page.getByRole('list', { name: 'Route segments' })).toContainText('Insufficient coordinates');
  await page.getByText('Route details', { exact: true }).click();

  await expect(page.getByRole('button', { name: /Preview approximate routes|Hide approximate routes/ })).toHaveCount(0);
  await expect(page.getByText('Approximate routes are shown.', { exact: false })).toHaveCount(0);
  await expect(gis.locator('.gis-endpoint')).toHaveCount(4);
  // Live API data, but the optional imagery directory is not provisioned in CI.
  await page.getByText('Map settings', { exact: true }).click();
  const online = page.getByRole('button', { name: 'Satellite (Online)', exact: true });
  const onlineRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).hostname === 'gibs.earthdata.nasa.gov') onlineRequests.push(request.url());
  });
  await expect(online).toBeEnabled();
  const standard = page.getByRole('button', { name: 'Standard', exact: true });
  await online.click();
  const confirmOnline = page.getByRole('button', { name: 'Load online imagery' });
  await expect(confirmOnline).toBeVisible();
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  expect(onlineRequests).toEqual([]);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(confirmOnline).toHaveCount(0);
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  expect(onlineRequests).toEqual([]);
  const satellite = page.getByRole('button', { name: 'Satellite (Local)', exact: true });
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  await satellite.click();
  await expect(page.getByText('Local satellite imagery is unavailable or outside this view.', { exact: false })).toBeVisible();
  await expect(satellite).toBeDisabled();
  await expect(gis.locator('.gis-endpoint')).toHaveCount(4);
  await expect(gis.locator('.gis-facility')).toHaveCount(2);
  await standard.click();
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Retry satellite imagery' })).toHaveCount(0);
  await pipelineSelector.selectOption(branch.pipelineId);
  await selectRouteOnMap(gis, pipeline.pipelineId);
  await expect(pipelineSelector).toHaveValue(pipeline.pipelineId);
  await expect(page.getByRole('list', { name: 'Map legend' })).toContainText('Stations');
  await expect(page.getByRole('list', { name: 'Map legend' })).toContainText('Terminals');
  const labels = page.getByRole('checkbox', { name: 'Map labels' });
  await labels.uncheck();
  await expect(gis.locator('.gis-route-label').first()).toBeHidden();
  await labels.check();
  const routes = page.getByRole('checkbox', { name: 'Pipeline routes' });
  await routes.uncheck();
  await expect(gis.locator('.gis-endpoint').first()).toBeHidden();
  await routes.check();
  const facilityLayer = page.getByRole('checkbox', { name: 'Stations', exact: true });
  await facilityLayer.uncheck();
  await expect(gis.getByRole('link', { name: 'Station: R07 station' })).toHaveCount(0);
  await expect(pipelineSelector).toHaveValue(pipeline.pipelineId);
  await page.getByRole('button', { name: 'Fit to selected route' }).click();
  await expect(gis.getByRole('group', { name: 'Map scale' })).toBeVisible();
  await facilityLayer.check();
  await expect(gis.getByRole('link', { name: 'Station: R07 station' })).toBeVisible();
  const terminalLayer = page.getByRole('checkbox', { name: 'Terminals', exact: true });
  await terminalLayer.uncheck();
  await expect(gis.getByRole('link', { name: 'Terminal: R07 outlet' })).toHaveCount(0);
  await expect(gis.getByRole('link', { name: 'Station: R07 station' })).toBeVisible();
  await terminalLayer.check();
  await page.getByRole('button', { name: 'Fit to system' }).click();
  await expect(gis.locator('.gis-endpoint')).toHaveCount(4);
  await expect(gis.locator('.gis-facility')).toHaveCount(2);

  await page.getByRole('link', { name: 'Elevation profile', exact: true }).click();
  const profile = page.getByRole('region', { name: 'Longitudinal elevation profile' });
  await expect(profile.getByRole('img', { name: 'Elevation (m) · Chainage (km)' })).toBeVisible();
  await profile.locator('.profile-details summary').click();
  await expect(profile.getByText('Unspecified elevation reference')).toBeVisible();
  await expect(profile.getByRole('status')).toHaveText('Partial elevation coverage.');
  await expect(profile.getByRole('listitem')).toHaveText([
    'R07 west segment1/2 usable samples · Isolated samples',
    'R07 unsurveyed segment0/0 usable samples · No usable samples',
    'R07 east segment2/2 usable samples',
  ]);
  await expect(page.getByRole('combobox', { name: 'Pipeline', exact: true })).toHaveValue(pipeline.pipelineId);
  await page.getByRole('navigation', { name: 'Views', exact: true }).getByRole('link', { name: 'Map', exact: true }).click();
  await expect(gis.locator('.gis-endpoint')).toHaveCount(4);
  await selectRouteOnMap(gis, branch.pipelineId);
  await page.getByRole('link', { name: 'Elevation profile', exact: true }).click();
  await expect(pipelineSelector).toHaveValue(branch.pipelineId);
  await expect(profile.locator('.profile-details')).toContainText('R07 branch segment');
  if (!await profile.locator('.profile-details').evaluate(el => el.hasAttribute('open'))) await profile.locator('summary').click();
  await expect(profile.getByRole('listitem')).toContainText('R07 branch segment');
  await page.getByRole('navigation', { name: 'Views', exact: true }).getByRole('link', { name: 'Map', exact: true }).click();
  await expect(gis.locator('.gis-endpoint')).toHaveCount(4);
  const informationLink = page.getByRole('link', { name: 'Pipeline information' });
  const branchPath = '/network/pipelines/' + branch.pipelineId + '/geometry';
  const informationRead = responseFor(page, '/workspace' + branchPath, 'GET');
  await informationLink.click();
  const authorizedInformation = await informationRead;
  expect(authorizedInformation.status()).toBe(200);
  expect(new URL(authorizedInformation.url()).search).toBe('?language=en');
  await expect(page.getByRole('heading', { name: 'R07 branch pipeline' })).toBeVisible();
  expect((await authorizedInformation.json()).pipeline.code).toBe('R07_BRANCH');
  const summary = page.getByRole('region', { name: 'Summary', exact: true });
  await expect(summary.getByRole('heading', { name: 'R07_BRANCH · R07 branch pipeline', exact: true })).toHaveCount(0);
  await expect(summary.getByText('R07_BRANCH', { exact: true })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Back to system map', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(pipelineSelector).toHaveValue(branch.pipelineId);
  await informationLink.click();
  await expect(page.getByRole('heading', { name: 'R07 branch pipeline' })).toBeVisible();

  const mismatchedReads: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === identityPath + '/workspace' + branchPath && url.search !== '') {
      mismatchedReads.push(url.pathname);
    }
  });
  const afterSwitch = responseFor(page, '/network/pipelines', 'GET');
  const afterAssetSwitch = responseFor(page, '/network/assets', 'GET');
  await openPath(page, networkView(beta.contextId, 'map'));
  await expect(page).toHaveURL(new RegExp('/network\\?context=.*&view=map$'));
  const result = await afterSwitch;
  expect(result.status()).toBe(200);
  expect(await result.json()).toMatchObject({ items: [], nextAfterId: null });
  const emptyAssets = await afterAssetSwitch;
  expect(emptyAssets.status()).toBe(200);
  expect(await emptyAssets.json()).toMatchObject({ items: [], nextAfterId: null });
  await verifyProtectedScopeDenials(page, result, pipeline.pipelineId, station.assetId);
  await expect(page.getByRole('status').filter({ hasText: /^No pipelines for this operating scope\.$/ })).toBeVisible();
  await expect(page.getByText('Loading map facilities…', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Pipeline', exact: true })).toHaveCount(0);
  await expect(map).toHaveCount(0);
  await expect(profile).toHaveCount(0);
  await expect(gis).toHaveCount(0);
  await expect(page.locator('.gis-facility, .gis-route-label')).toHaveCount(0);
  await expect(search).toHaveCount(0);
  await expect(page.getByText('R07 west segment')).toHaveCount(0);
  expect(mismatchedReads).toEqual([]);
  expect(onlineRequests).toEqual([]);
  console.log('R07.3.7 gated reads: 2 marker inspectors, 1 pipeline list and 1 asset list for empty scope, 4 protected denials.');
});

test('@company verifies real company capability and Overview', async ({ page }) => {
  const mode = process.env.HYFLO_R744_MODE;
  expect(['ordinary', 'overview', 'network', 'both', 'revoke']).toContain(mode);
  const overview = ['overview', 'both', 'revoke'].includes(mode!);
  const network = ['network', 'both'].includes(mode!);
  await page.goto('/overview');
  const inventory = responseFor(page, '/workspace/overview/inventory', 'GET');
  await signIn(page, smokePassword());
  const response = await inventory;
  expect(response.status()).toBe(200);
  const { items } = await response.json();
  const company = items.find((row: { contextId: string }) => row.contextId.startsWith('company:'));
  const bearerForInventory = (await response.request().allHeaders()).authorization;
  const parity = await page.evaluate(async ({ bearer, prefix, scope }) => {
    const headers = { Authorization: bearer };
    const map = await fetch(prefix + '/network/map/inventory', { headers, cache: 'no-store' });
    const direct = scope ? await fetch(prefix + '/overview/inventory?' + new URLSearchParams({ scopeId: scope }),
      { headers, cache: 'no-store' }) : null;
    return { mapStatus: map.status, mapCache: map.headers.get('cache-control'), map: await map.json(),
      directStatus: direct?.status, direct: direct ? await direct.json() : null };
  }, { bearer: bearerForInventory, prefix: identityPath, scope: company?.contextId as string | undefined });
  expect(parity.mapStatus).toBe(200);
  expect(parity.mapCache).toContain('no-store');
  expect(parity.map).toEqual({ asOfDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), pipelineSystems: 2,
    pipelines: 2, stations: 1, pumpingStations: 1, compressionStations: 0 });
  if (overview) {
    expect(parity.directStatus).toBe(200);
    expect(company).toMatchObject(parity.map);
    expect(parity.direct).toMatchObject({ ...parity.map, scopeId: company.contextId, inletTerminals: 0, outletTerminals: 1 });
    expect(items).toHaveLength(1);
    expect(company).toMatchObject({ pipelineSystems: 2, pipelines: 2, stations: 1, pumpingStations: 1, compressionStations: 0, inletTerminals: 0, outletTerminals: 1 });
    await expect(page.getByRole('region', { name: company.label }).locator('.summary-card > .inventory-card-heading > strong, .summary-card:last-child dd')).toHaveText(['2', '2', '1', '1', '0']);
  } else {
    expect(company).toBeUndefined();
    expect(items.map((row: { label: string }) => row.label)).toEqual(['R07 Alpha', 'R07 Beta']);
  }
  const directory = responseFor(page, '/workspace/network/contexts', 'GET');
  await openPath(page, '/network');
  const directoryResponse = await directory;
  expect(directoryResponse.status()).toBe(200);
  const { items: contexts } = await directoryResponse.json();
  expect(contexts.filter((row: { contextId: string }) => row.contextId.startsWith('company:'))).toHaveLength(network ? 1 : 0);
  expect(contexts.filter((row: { contextId: string }) => row.contextId.startsWith('pipeline-system:'))).toHaveLength(2);
  await expect(page.getByRole('combobox', { name: 'Operating scope' })).toHaveCount(0);
  if (mode === 'revoke') {
    const signal = process.env.HYFLO_R744_SIGNAL;
    if (!signal) throw new Error('Missing isolated revocation signal');
    await writeFile(signal + '.request', 'revoke', { flag: 'wx' });
    await expect.poll(async () => { try { await access(signal + '.done'); return true; } catch { return false; } }, { timeout: 5000 }).toBe(true);
    const refreshed = responseFor(page, '/workspace/overview/inventory', 'GET');
    await page.locator('#desktop-nav').getByRole('link', { name: 'Overview', exact: true }).click();
    expect((await refreshed).status()).toBe(200);
    expect((await (await refreshed).json()).items.map((row: { label: string }) => row.label)).toEqual(['R07 Alpha', 'R07 Beta']);
    await expect(page.getByRole('region', { name: company.label })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'R07 Alpha' }).locator('.summary-card > .inventory-card-heading > strong, .summary-card:last-child dd')).toHaveText(['1', '2', '1', '1', '0']);
    const bearer = (await response.request().allHeaders()).authorization;
    const denied = await page.evaluate(async ({ bearer, id, prefix }) => {
      const result = await fetch(prefix + '/overview/inventory?' + new URLSearchParams({ scopeId: id }),
        { headers: { Authorization: bearer }, cache: 'no-store' });
      const problem = await result.json();
      return { status: result.status, code: problem.code, hasCounts: 'pipelines' in problem };
    }, { bearer, id: company.contextId, prefix: identityPath });
    expect(denied).toEqual({ status: 403, code: 'ACCESS_DENIED', hasCounts: false });
  }
});

test('@giscompany real company GIS, multi-page membership and revocation', async ({ page }) => {
  const mode = process.env.HYFLO_R745_MODE;
  expect(['network', 'both', 'revoke']).toContain(mode);
  await page.goto('/network');
  const login = responseFor(page, '/auth/login');
  const discovery = responseFor(page, '/workspace/network/contexts', 'GET');
  await signIn(page, smokePassword());
  const loginResponse = await login;
  expect(loginResponse.status(),
    'Company GIS login must succeed before scope discovery (Retry-After: ' +
      (loginResponse.headers()['retry-after'] ?? 'none') + ')').toBe(200);
  const response = await discovery;
  expect(response.status()).toBe(200);
  const { items } = await response.json();
  const companyContext = items.find((row: { contextId: string }) => row.contextId.startsWith('company:'));
  expect(companyContext?.contextId).toMatch(/^company:[1-9][0-9]*$/);
  const company = { scopeId: companyContext.contextId, label: companyContext.label };
  await expect(page.getByRole('combobox', { name: 'Operating scope' })).toHaveCount(0);
  const seen: Record<string, number> = {};
  let active = 0, peak = 0, geometryBytes = 0;
  const tracked = new Set<Request>();
  const geometryResponses: Promise<void>[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.searchParams.get('scopeId') !== company.scopeId || !url.pathname.startsWith(identityPath + '/network/')) return;
    const key = url.pathname.endsWith('/geometry') ? 'geometry' : url.pathname.slice(identityPath.length);
    seen[key] = (seen[key] ?? 0) + 1;
    if (key === 'geometry') { tracked.add(request); active++; peak = Math.max(peak, active); }
  });
  const settled = (request: Request) => { if (tracked.delete(request)) active--; };
  page.on('requestfinished', settled); page.on('requestfailed', settled);
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.searchParams.get('scopeId') === company.scopeId && url.pathname.endsWith('/geometry') && response.ok()) {
      geometryResponses.push(response.body().then(body => { geometryBytes += body.length; }));
    }
  });
  const started = Date.now();
  await page.getByRole('link', { name: company.label, exact: true }).click();
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(map.locator('.gis-route-label').first()).toBeVisible();
  const usableMs = Date.now() - started;
  await expect(page.getByText('Showing 51 of 52 routes.')).toBeVisible({ timeout: 20000 });
  await expect(map.locator('.gis-route-label')).toHaveCount(51);
  await expect(map.locator('.gis-facility')).toHaveCount(51);
  await expect.poll(() => active).toBe(0);
  await Promise.all(geometryResponses);
  expect(seen).toEqual({ '/network/pipelines': 2, '/network/assets': 2, geometry: 52 });
  expect(peak).toBeLessThanOrEqual(4);
  const timing = await page.evaluate(scope => performance.getEntriesByType('resource')
    .filter((entry): entry is PerformanceResourceTiming => entry instanceof PerformanceResourceTiming &&
      entry.name.includes('/geometry?') && new URL(entry.name).searchParams.get('scopeId') === scope)
    .reduce((acc, entry) => ({ encoded: acc.encoded + entry.encodedBodySize, decoded: acc.decoded + entry.decodedBodySize, transfer: acc.transfer + entry.transferSize }), { encoded: 0, decoded: 0, transfer: 0 }), company.scopeId);
  console.log('R07.4.5 live company workload', { mode, pipelines: 52, systems: 22, facilities: 54, displayed: 51, omitted: 1, seen, peak, decodedGeometryBodyBytes: geometryBytes, resourceTiming: timing, usableMs, finalMs: Date.now() - started });
  const filter = page.getByRole('combobox', { name: 'Represented pipeline systems' });
  await expect(filter.locator('option')).toHaveCount(23);
  const [betaScopeId] = await filter.selectOption({ label: 'R07 Beta' });
  expect(betaScopeId).toMatch(/^pipeline-system:[1-9][0-9]*$/);
  await expect(map.getByRole('link', { name: 'Station: R07 station' })).toHaveCount(1);
  const pipeline = page.getByRole('combobox', { name: 'Pipeline', exact: true });
  const [selectedPipelineId] = await pipeline.selectOption({ label: 'R0745 pipeline 1' });
  await page.getByRole('button', { name: 'Fit to selected route' }).click();
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await expect(map.locator('.gis-route-label').first()).toBeVisible();
  expect(selectedPipelineId).toMatch(/^[1-9][0-9]*$/);
  await expect(pipeline).toHaveValue(selectedPipelineId);
  if (mode === 'revoke') {
    const signal = process.env.HYFLO_R745_SIGNAL;
    if (!signal) throw new Error('Missing isolated GIS revocation signal');
    await writeFile(signal + '.request', 'revoke', { flag: 'wx' });
    await expect.poll(async () => { try { await access(signal + '.done'); return true; } catch { return false; } }, { timeout: 5000 }).toBe(true);
    const denied = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/geometry') &&
      new URL(response.url()).pathname.startsWith(identityPath + '/workspace/network/pipelines/') && response.status() === 403);
    await page.getByRole('link', { name: 'Pipeline information', exact: true }).click();
    await assertWorkspaceDenial(await denied);
    await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
    await expect(map).toHaveCount(0);
    const refreshed = responseFor(page, '/workspace/network/contexts', 'GET');
    await openPath(page, '/network');
    expect(await (await refreshed).json()).toEqual({ items: [], nextAfterId: null });
    return;
  }
  await page.getByRole('link', { name: 'Pipeline information', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'R0745 pipeline 1' })).toBeVisible();
  const evidence = page.locator('.pipeline-information .engineering-evidence');
  await expect(evidence).toHaveCount(0);
  const profileTab = page.locator('.pipeline-workspace .asset-tabs').getByRole('link', { name: 'Elevation profile', exact: true });
  await profileTab.click();
  await expect(page).toHaveURL(url => url.pathname === '/network/pipelines/' + selectedPipelineId + '/elevation');
  await expect(profileTab).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('region', { name: 'Longitudinal elevation profile', exact: true }).getByRole('heading', { name: 'R0745 pipeline 1', exact: true })).toBeVisible();
  await page.goBack();
  await page.goBack();
  // Returning from the detail and elevation routes remounts the guarded company map.
  // Its renderer replaces marker elements while the geometry batch is still arriving.
  // Wait for the complete second workload, not just the first visible station marker.
  await expect(page).toHaveURL(url => url.pathname + url.search === networkView(company.scopeId, 'map'));
  await expect(filter).toHaveValue(betaScopeId);
  await expect(pipeline).toHaveValue(selectedPipelineId);
  await expect.poll(() => seen, { timeout: 20000 }).toEqual({
    '/network/pipelines': 4, '/network/assets': 4, geometry: 104,
  });
  await expect.poll(() => active).toBe(0);
  await Promise.all(geometryResponses);
  expect(peak).toBeLessThanOrEqual(4);
  const station = map.getByRole('link', { name: 'Station: R07 station', exact: true });
  await expect(station).toHaveCount(1);
  await expect(station).toBeVisible();
  const stationPath = new URL((await station.getAttribute('href'))!, page.url());
  expect(decodeURIComponent(stationPath.pathname)).toMatch(/^\/network\/assets\/facility:[1-9][0-9]*$/);
  expect(stationPath.search).toBe('');
  await station.focus();
  await expect(station).toBeFocused();
  const [detail] = await Promise.all([
    responseFor(page, '/workspace' + stationPath.pathname, 'GET'),
    page.keyboard.press('Enter'),
  ]);
  await expect(page).toHaveURL(url => url.pathname === stationPath.pathname && url.search === '');
  expect(detail.status()).toBe(200);
  expect(detail.headers()['cache-control']).toContain('no-store');
  expect(new URL(detail.url()).search).toBe('?language=en');
  const stationPayload = await detail.json();
  const stationSystems = stationPayload.systemContexts.map((row: { scopeId: string; label: string }) => row.scopeId);
  expect(stationSystems).toEqual(stationPayload.asset.systemScopeIds);
  expect(stationPayload.systemContexts.map((row: { label: string }) => row.label)).toEqual(['R07 Alpha', 'R07 Beta']);
  await expect(page.getByRole('heading', { name: 'R07 station', exact: true })).toBeVisible();
  // The real company permission must still protect existence of an absent facility.
  const denied = page.waitForResponse(response => decodeURIComponent(new URL(response.url()).pathname).endsWith('/assets/facility:9223372036854775807'));
  await page.evaluate(() => { history.pushState(null, '', '/network/assets/facility:9223372036854775807'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await assertWorkspaceDenial(await denied);
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
});

function assertSharedMapResponse(response: Response) {
  expect(response.status()).toBe(200);
  const url = new URL(response.url());
  expect(url.search).toBe(/\/map\/(facilities|places)$/.test(url.pathname) ? '?language=en' : '');
  expect(response.headers()['cache-control']).toContain('no-store');
}

test('@p101-empty opens the company map before any network records are loaded', async ({ page }) => {
  await page.goto('/login');
  const pipelines = responseFor(page, '/network/map/pipelines', 'GET');
  const facilities = responseFor(page, '/network/map/facilities', 'GET');
  const places = responseFor(page, '/network/map/places', 'GET');
  const login = responseFor(page, '/auth/login');
  const inventoryRequests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === identityPath + '/network/map/inventory') inventoryRequests.push(request.url()); });
  const geometryRequests: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith(identityPath + '/network/map/pipelines/') && path.endsWith('/geometry')) {
      geometryRequests.push(path);
    }
  });
  await signIn(page, smokePassword());
  for (const response of await Promise.all([pipelines, facilities, places])) {
    assertSharedMapResponse(response);
    expect(await response.json()).toEqual({ items: [], nextAfterId: null });
  }
  const { accessToken } = await issuedTokens(await login);
  const emptyInventory = await page.request.get(new URL(identityPath + '/network/map/inventory', page.url()).href, { headers: { Authorization: 'Bearer ' + accessToken } });
  expect(emptyInventory.status()).toBe(200);
  expect(emptyInventory.headers()['cache-control']).toContain('no-store');
  expect(await emptyInventory.json()).toEqual({ asOfDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    pipelineSystems: 0, pipelines: 0, stations: 0, pumpingStations: 0, compressionStations: 0 });
  await expect(page.getByRole('region', { name: 'Company inventory', exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/\/network\/map$/);
  await expect(page.getByRole('status')).toContainText('No routes or facilities to show in this region.');
  const map = page.getByRole('region', { name: 'Geographic company network' });
  await expect(map).toBeVisible();
  await expect(map.locator('.gis-route-label, .gis-facility')).toHaveCount(0);
  expect(geometryRequests).toEqual([]);
  const filters = page.getByRole('button', { name: 'Filters', exact: true });
  await filters.click();
  for (const name of ['Products', 'Facility Types', 'Pipeline Types']) {
    const group = page.getByRole('group', { name, exact: true }).getByRole('checkbox', { name: 'Select all', exact: true });
    await expect(group).toBeDisabled();
    await expect(group).not.toBeChecked();
  }
  const legend = page.getByRole('button', { name: 'Legend', exact: true });
  await legend.click();
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('region', { name: 'Legend', exact: true }).getByRole('checkbox')).toHaveCount(0);
  await legend.press('Escape');
  await expect(legend).toBeFocused();
  expect(inventoryRequests).toEqual([]);
});

test('@p101-records draws the company network from recorded pipeline connections for an ordinary member', async ({ page }) => {
  const fixtureIds = process.env.HYFLO_P101_FIXTURE_IDS;
  if (!fixtureIds || !/^[1-9][0-9]*(,[1-9][0-9]*){6}$/.test(fixtureIds)) {
    throw new Error('Missing recorded company-map fixture IDs from disposable MySQL.');
  }
  const [mainId, branchId, stationId, outletId, unlocatedId, systemOnlyId, companyId] = fixtureIds.split(',');
  await page.goto('/login');
  const login = responseFor(page, '/auth/login');
  const pipelines = responseFor(page, '/network/map/pipelines', 'GET');
  const facilities = responseFor(page, '/network/map/facilities', 'GET');
  const facilityCursors: (string | null)[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname === identityPath + '/network/map/facilities' && url.searchParams.get('language') === 'en') {
      facilityCursors.push(url.searchParams.get('afterId'));
    }
  });
  const continuation = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === identityPath + '/network/map/facilities' && url.searchParams.has('afterId');
  }, { timeout: 20_000 });
  const places = responseFor(page, '/network/map/places', 'GET');
  const inventoryRequests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === identityPath + '/network/map/inventory') inventoryRequests.push(request.url()); });
  const mainGeometry = responseFor(page, '/network/map/pipelines/' + mainId + '/geometry', 'GET');
  const branchGeometry = responseFor(page, '/network/map/pipelines/' + branchId + '/geometry', 'GET');
  await signIn(page, smokePassword());
  const tokens = await issuedTokens(await login);
  const [pipelineResponse, facilityResponse, placeResponse, mainResponse, branchResponse] =
    await Promise.all([pipelines, facilities, places, mainGeometry, branchGeometry]);
  await expect(page).toHaveURL(/\/network\/map$/);
  for (const response of [pipelineResponse, facilityResponse, placeResponse, mainResponse, branchResponse]) {
    assertSharedMapResponse(response);
  }
  const inventoryResponse = await page.request.get(new URL(identityPath + '/network/map/inventory', page.url()).href, { headers: { Authorization: 'Bearer ' + tokens.accessToken } });
  expect(inventoryResponse.status()).toBe(200);
  expect(inventoryResponse.headers()['cache-control']).toContain('no-store');
  expect(await inventoryResponse.json()).toEqual({ asOfDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    pipelineSystems: 2, pipelines: 2, stations: 2, pumpingStations: 1, compressionStations: 1 });
  const inventoryStrip = page.getByRole('region', { name: 'Company inventory', exact: true });
  await expect(inventoryStrip).toHaveCount(0);
  expect(inventoryRequests).toEqual([]);
  expect(await pipelineResponse.json()).toEqual({ items: [
    { pipelineId: mainId, code: 'R07_PIPE', label: 'R07 pipeline', pipelineTypeCode: 'GAS_TRANSMISSION', productCode: 'GN', operationalStatusCode: 'IN_SERVICE' },
    { pipelineId: branchId, code: 'R07_BRANCH', label: 'R07 branch pipeline', pipelineTypeCode: 'LIQUID_TRANSMISSION', productCode: 'GN', operationalStatusCode: 'MAINTENANCE' },
  ], nextAfterId: null });
  const facilityPage = await facilityResponse.json();
  expect(facilityPage.items).toHaveLength(50);
  expect(facilityPage.nextAfterId).toBe(facilityPage.items.at(-1).assetId.slice('facility:'.length));
  const nextResponse = await continuation;
  expect(nextResponse.status()).toBe(200);
  expect(nextResponse.headers()['cache-control']).toContain('no-store');
  expect(new URL(nextResponse.url()).searchParams.get('language')).toBe('en');
  expect(new URL(nextResponse.url()).searchParams.get('afterId')).toBe(facilityPage.nextAfterId);
  const nextPage = await nextResponse.json();
  expect(nextPage.items).toHaveLength(2);
  expect(nextPage.nextAfterId).toBeNull();
  const allFacilities = [...facilityPage.items, ...nextPage.items];
  expect(allFacilities.every(row => typeof row.terminal === 'boolean')).toBe(true);
  const ids = allFacilities.map(row => row.assetId as string);
  expect(new Set(ids).size).toBe(52);
  expect(ids).toEqual([...ids].sort((a, b) => BigInt(a.slice(9)) < BigInt(b.slice(9)) ? -1 : 1));
  expect(facilityPage.items.slice(0, 3)).toEqual([
    { assetId: 'facility:' + stationId, code: 'R07_STATION', label: 'R07 station', location: { latitudeDeg: 34.015, longitudeDeg: 2.025 },
      facilityTypeCode: 'CS', productCodes: ['COND', 'PB'], facilityTypeLabel: 'Compression station',
      facilityCategory: { code: 'TRANSPORT', label: 'Transport' }, station: true, terminal: false, markerKind: 'compressor', graphicalSymbolRef: null },
    { assetId: 'facility:' + outletId, code: 'R07_OUTLET', label: 'R07 outlet', location: { latitudeDeg: 34.05, longitudeDeg: 2.077 },
      facilityTypeCode: 'DT', productCodes: ['GPL'], facilityTypeLabel: 'Distribution terminal',
      facilityCategory: { code: 'TRANSFORMATION', label: 'Transformation' }, station: false, terminal: true, markerKind: 'terminal', graphicalSymbolRef: null },
    { assetId: 'facility:' + unlocatedId, code: 'R07_NO_LOCATION', label: 'R07 terminal without location', location: null,
      facilityTypeCode: 'TERMINAL', productCodes: [], facilityTypeLabel: 'Terminal', facilityCategory: { code: 'TRANSFORMATION', label: 'Transformation' },
      station: false, terminal: true, markerKind: 'other', graphicalSymbolRef: null },
  ]);
  expect(allFacilities.slice(3, 7)).toEqual([
    expect.objectContaining({ code: 'R0502_PS', facilityTypeCode: 'PS', station: true, location: null }),
    expect.objectContaining({ assetId: 'facility:' + systemOnlyId, code: 'P101_SYSTEM_ONLY', facilityTypeCode: 'STATION', station: true, location: { latitudeDeg: 34.015, longitudeDeg: 2.025 } }),
    expect.objectContaining({ code: 'P104D_PRODUCTION', facilityTypeLabel: 'Production site', facilityCategory: { code: 'PRODUCTION', label: 'Production' }, station: false, markerKind: 'other' }),
    expect.objectContaining({ code: 'P104D_STATION', facilityTypeLabel: 'Synthetic station', facilityCategory: { code: 'TRANSPORT', label: 'Transport' }, station: true, markerKind: 'station' }),
  ]);
  const placePage = await placeResponse.json();
  expect(placePage).toEqual({ items: [
    { pointId: expect.stringMatching(/^[1-9][0-9]*$/), kind: 'CITY', label: 'Synthetic city', location: { latitudeDeg: 34.012, longitudeDeg: 2.011 }, priority: 50 },
    { pointId: expect.stringMatching(/^[1-9][0-9]*$/), kind: 'INTEREST_ZONE', label: 'Synthetic public zone', location: { latitudeDeg: 34.077, longitudeDeg: 2.077 }, priority: 50 },
  ], nextAfterId: null });
  expect(allFacilities.slice(7).map(row => row.code)).toEqual(
    Array.from({ length: 45 }, (_, i) => 'P101_STANDALONE_' + String(i + 1).padStart(2, '0')));
  expect(allFacilities.slice(7).every(row => row.location === null && row.station === true)).toBe(true);

  const mainRoute = await mainResponse.json();
  expect(mainRoute.pipelineId).toBe(mainId);
  expect(mainRoute.segments.map((segment: { points: unknown[] }) => segment.points.length)).toEqual([2, 0, 2]);
  const branchRoute = await branchResponse.json();
  expect(branchRoute.pipelineId).toBe(branchId);
  expect(branchRoute.segments).toEqual([{ points: [
    { latitudeDeg: 34.06, longitudeDeg: 2.015 },
    { latitudeDeg: 34.09, longitudeDeg: 2.075 },
  ] }]);

  const ownCompany = '?' + new URLSearchParams({ scopeId: 'company:' + companyId });
  const protectedPaths = [
    identityPath + '/network/pipelines/' + mainId + '/geometry' + ownCompany,
    identityPath + '/network/assets/facility:' + stationId + ownCompany,
    identityPath + '/overview/inventory' + ownCompany,
    identityPath + '/platform/facility-classification/categories',
    identityPath + '/platform/map-places',
  ];
  const denials = await page.evaluate(async ({ paths, accessToken }) => {
    return Promise.all(paths.map(async path => {
      const response = await fetch(path, { headers: { Authorization: 'Bearer ' + accessToken }, cache: 'no-store' });
      const { code, detail } = await response.json();
      return { status: response.status, code, detail };
    }));
  }, { paths: protectedPaths, accessToken: tokens.accessToken });
  expect(denials).toEqual(Array.from({ length: 5 }, () => ({ status: 403, code: 'ACCESS_DENIED', detail: 'Access denied' })));

  const map = page.getByRole('region', { name: 'Geographic company network' });
  const mainTarget = map.locator('.gis-route-label[data-pipeline-id="' + mainId + '"]');
  const branchTarget = map.locator('.gis-route-label[data-pipeline-id="' + branchId + '"]');
  await expect(mainTarget).toHaveAccessibleName(/R07 pipeline.*IN_SERVICE/);
  await expect(branchTarget).toHaveAccessibleName(/R07 branch pipeline.*MAINTENANCE/);
  await expect(mainTarget).toHaveAttribute('data-status-pattern', 'solid');
  await expect(branchTarget).toHaveAttribute('data-status-pattern', 'short');
  await expect(map.locator('.company-map-hover-label')).toHaveCount(0);
  await branchTarget.focus();
  await expect(map.locator('.company-map-hover-label')).toHaveText('R07_BRANCH');
  await branchTarget.blur();
  await expect(map.locator('.company-map-hover-label')).toHaveCount(0);
  const station = map.getByRole('button', { name: /Facility: R07 station.*Compression station.*Condensate.*Crude oil/ });
  const outlet = map.getByRole('button', { name: /Facility: R07 outlet.*Distribution terminal.*LPG/ });
  await expect(station).toBeVisible();
  await expect(outlet).toBeVisible();
  await expect(map.locator('.gis-facility[data-asset-id="facility:' + systemOnlyId + '"]')).toHaveCount(1);
  expect(facilityCursors).toEqual([null, facilityPage.nextAfterId]);
  await page.getByRole('button', { name: 'Find map assets', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Name or code' }).fill('P101_STANDALONE_45');
  const lastResult = page.getByRole('region', { name: 'Find map assets', exact: true }).getByRole('listitem');
  await expect(lastResult).toHaveAttribute('data-candidate-key', nextPage.items.at(-1).assetId);
  await expect(lastResult.getByText('No map location', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Find map assets', exact: true }).press('Escape');
  await expect(station.locator('[data-symbol="compressor"]')).toHaveCSS('background-image', /conic-gradient/);
  await expect(outlet.locator('[data-symbol="terminal"]')).toHaveCSS('background-color', 'rgb(0, 0, 255)');
  await expect(map.locator('.gis-route-label').first()).toHaveAttribute('data-route-color', '#FF0000');
  await expect(map.locator('.gis-route-label').last()).toHaveAttribute('data-route-width', '2');
  await expect(map.locator('.gis-route-label').first()).toHaveAttribute('data-route-width', '2');
  await expect(page.locator('.company-map-notices')).toHaveCount(0);
  await expect(page.locator('.company-map-frame').locator('.company-map-status, .gis-imagery-status')).toHaveCount(0);
  const layerReads: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/network/map/')) layerReads.push(request.url());
  });
  await branchTarget.focus();
  await expect(map.locator('.company-map-hover-label')).toHaveText('R07_BRANCH');
  await branchTarget.blur();
  await expect(map.locator('.company-map-hover-label')).toHaveCount(0);
  const basemap = page.getByRole('button', { name: 'Basemap', exact: true });
  await basemap.click();
  await expect(page.getByRole('button', { name: 'Standard', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Satellite (Online)', exact: true }))
    .toHaveAccessibleDescription(/NASA GIBS receives the tile indices/);
  await basemap.press('Escape');
  await expect(basemap).toBeFocused();
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Filters', exact: true });
  await expect(panel.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true })).toBeChecked();
  await expect(panel.getByRole('group', { name: 'Products', exact: true }).getByRole('checkbox', { name: 'Unclassified', exact: true })).toBeChecked();
  const facilityGroup = panel.getByRole('group', { name: 'Facility Types', exact: true });
  const allTypes = facilityGroup.getByRole('checkbox', { name: 'Select all', exact: true });
  const transportCategory = facilityGroup.getByRole('checkbox', { name: 'Transport', exact: true });
  await expect(transportCategory).toBeChecked();
  await expect(facilityGroup.getByRole('checkbox', { name: 'Stations', exact: true })).toBeChecked();
  await transportCategory.uncheck();
  await expect(station).toHaveCount(0);
  await expect(mainTarget).toHaveCount(1);
  await expect(branchTarget).toHaveCount(1);
  await transportCategory.check();
  await expect(station).toBeVisible();
  await expect(allTypes).toBeChecked();
  await expect(facilityGroup.getByRole('checkbox', { name: /Production site/ })).toBeChecked();
  await expect(facilityGroup.getByRole('checkbox', { name: /Distribution terminal/ })).toBeChecked();
  await expect(panel.getByText('Natural gas (GN)', { exact: true }).locator('..').locator('.company-layer-swatch')).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await panel.getByRole('checkbox', { name: /Pipeline: Gas transmission/ }).uncheck();
  await expect(map.locator('.gis-route-label')).toHaveCount(1);
  await expect(branchTarget).toHaveAccessibleName(/R07 branch pipeline.*MAINTENANCE/);
  await panel.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true }).uncheck();
  await expect(map.locator('.gis-route-label')).toHaveCount(0);
  await panel.getByRole('checkbox', { name: 'Crude oil (PB)', exact: true }).uncheck();
  await expect(station).toBeVisible();
  await panel.getByRole('checkbox', { name: /Facility: Compression station/ }).uncheck();
  await expect(station).toHaveCount(0);
  await expect(allTypes).toHaveJSProperty('indeterminate', true);
  await expect(outlet).toBeVisible();
  await panel.getByRole('button', { name: 'Reset filters' }).click();
  await expect(map.locator('.gis-route-label')).toHaveCount(2);
  await expect(station).toBeVisible();
  const city = map.locator('.gis-place[data-point-id][data-place-kind="CITY"]');
  const zone = map.locator('.gis-place[data-point-id][data-place-kind="INTEREST_ZONE"]');
  await expect(city).toContainText('Synthetic city');
  await expect(zone).toContainText('Synthetic public zone');
  for (const [index, marker] of [city, zone].entries()) {
    await expect(marker).toHaveAttribute('data-point-id', placePage.items[index].pointId);
    await expect(marker.locator('bdi')).toHaveText(placePage.items[index].label);
    await expect(marker).toHaveCSS('pointer-events', 'none');
    await expect(marker).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  }
  await panel.getByRole('checkbox', { name: 'Cities/localities', exact: true }).uncheck();
  await expect(city).toHaveCount(0);
  await expect(zone).toBeVisible();
  await panel.getByRole('checkbox', { name: 'Zones of interest', exact: true }).uncheck();
  await expect(zone).toHaveCount(0);
  await panel.getByRole('button', { name: 'Reset filters' }).click();
  await expect(city).toBeVisible();
  await expect(zone).toBeVisible();
  const legend = page.getByRole('button', { name: 'Legend', exact: true });
  await legend.click();
  await expect(panel).toBeHidden();
  const key = page.getByRole('region', { name: 'Legend', exact: true });
  await expect(key.getByRole('checkbox')).toHaveCount(0);
  await expect(key.locator('.company-status-key')).toHaveCount(6);
  await expect(key.locator('[data-symbol="compressor"]')).toContainText('C');
  await legend.press('Escape');
  const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true });
  for (let i = 0; i < 9; i++) await zoomOut.click();
  await expect(zone).toHaveCount(0);
  await expect(station).toHaveCount(0);
  await expect(mainTarget).toHaveCount(1);
  await expect(branchTarget).toHaveCount(1);
  await expect(outlet).toHaveCount(1);
  await page.getByRole('button', { name: 'Fit network', exact: true }).click();
  await expect(city).toHaveAttribute('data-point-id', placePage.items[0].pointId);
  await expect(zone).toHaveAttribute('data-point-id', placePage.items[1].pointId);
  await expect(inventoryStrip).toHaveCount(0);
  expect(inventoryRequests).toEqual([]);
  expect(layerReads).toEqual([]);
  const frenchPlaces = responseFor(page, '/network/map/places', 'GET');
  await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
  expect(new URL((await frenchPlaces).url()).search).toBe('?language=fr');
  await expect(page.locator('.gis-place[data-point-id][data-place-kind="CITY"]')).toContainText('Ville synthétique');
  const englishPlaces = responseFor(page, '/network/map/places', 'GET');
  await page.getByRole('combobox', { name: 'Langue' }).selectOption('en');
  expect((await englishPlaces).status()).toBe(200);
  await expect(city).toContainText('Synthetic city');
  await expect(map.locator('.gis-facility')).toHaveCount(3);
  await expect(page.getByRole('status')).toContainText('Some assets have no displayable location or route.');
  await expect(page.locator('#desktop-nav').getByRole('link', { name: 'Overview', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Company map', exact: true }).getByRole('combobox')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Operating scope' })).toHaveCount(0);

  const search = page.getByRole('button', { name: 'Find map assets', exact: true });
  await search.click();
  await page.getByRole('searchbox', { name: 'Name or code' }).fill('R07_NO_LOCATION');
  await expect(page.getByText('No map location', { exact: true })).toBeVisible();
  const query = page.getByRole('searchbox', { name: 'Name or code' });
  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  const clear = page.getByRole('button', { name: 'Clear filter', exact: true });
  const productionId = allFacilities.find(row => row.code === 'P104D_PRODUCTION')!.assetId as string;
  const otherStationId = allFacilities.find(row => row.code === 'P104D_STATION')!.assetId as string;
  const ordered = (members: string[]) => [...members].sort((a, b) => BigInt(a.slice(9)) < BigInt(b.slice(9)) ? -1 : 1);
  const stationKey = 'facility:' + stationId, outletKey = 'facility:' + outletId;
  const assertFocus = async (code: string, key: string, members: string[]) => {
    await query.fill(code);
    const pending = responseFor(page, '/network/map/focus/' + encodeURIComponent(key), 'GET');
    await filter.click();
    const response = await pending;
    assertSharedMapResponse(response);
    expect(await response.json()).toEqual({ assetId: key, facilityIds: ordered(members) });
    if (key.startsWith('pipeline:')) {
      await expect(map.locator('.gis-route-label')).toHaveCount(1);
      await expect(map.locator('.gis-route-label')).toHaveAttribute('data-pipeline-id', key.slice(9));
    } else await expect(map.locator('.gis-route-label')).toHaveCount(0);
    const drawable = members.filter(id => allFacilities.find(row => row.assetId === id)?.location != null);
    await expect(map.locator('.gis-facility')).toHaveCount(drawable.length);
    for (const id of drawable) await expect(map.locator('.gis-facility[data-asset-id="' + id + '"]')).toBeVisible();
    await expect(map.locator('.gis-facility[data-asset-id="facility:' + systemOnlyId + '"]')).toHaveCount(0);
    await expect(inventoryStrip).toHaveCount(0);
  expect(inventoryRequests).toEqual([]);
  };
  await search.press('Escape');
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await panel.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true }).uncheck();
  await expect(map.locator('.gis-route-label')).toHaveCount(0);
  await search.click();
  await assertFocus('R07_PIPE', 'pipeline:' + mainId, [stationKey, outletKey, productionId]);
  await assertFocus('R07_BRANCH', 'pipeline:' + branchId, [stationKey, outletKey, 'facility:' + unlocatedId, otherStationId]);
  await clear.click();
  await expect(map.locator('.gis-route-label')).toHaveCount(0);
  await search.press('Escape');
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await expect(panel.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true })).not.toBeChecked();
  await panel.getByRole('button', { name: 'Reset filters' }).click();
  await search.click();
  await assertFocus('R07_STATION', stationKey, [stationKey]);
  await assertFocus('R07_NO_LOCATION', 'facility:' + unlocatedId, ['facility:' + unlocatedId]);
  const admission = responseFor(page, '/workspace/network/assets/facility%3A' + unlocatedId, 'GET');
  await page.getByRole('button', { name: 'Open asset', exact: true }).click();
  await assertWorkspaceDenial(await admission);
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(page).toHaveURL(/\/network\/map$/);
  await clear.click();
  await expect(map.locator('.gis-route-label')).toHaveCount(2);
  await expect(map.locator('.gis-facility')).toHaveCount(3);
  await expect(inventoryStrip).toHaveCount(0);
  expect(inventoryRequests).toEqual([]);
  await search.press('Escape');

  const direct = responseFor(page, '/workspace/network/pipelines/' + mainId + '/geometry', 'GET');
  await openPath(page, '/network/pipelines/' + mainId);
  await assertWorkspaceDenial(await direct);
  await expect(page).toHaveURL(new RegExp('/network/pipelines/' + mainId + '$'));
  await expect(page.getByText('R07_PIPE', { exact: true })).toHaveCount(0);
  await expect(page.locator('#desktop-nav').getByRole('link', { name: 'Map', exact: true })).toBeVisible();
});

test('@p104-selection verifies protected company-map admission', async ({ page }) => {
  const mode = process.env.HYFLO_P104_MODE;
  expect(['allowed', 'revoke']).toContain(mode);
  const ids = process.env.HYFLO_P101_FIXTURE_IDS;
  if (!ids || !/^[1-9][0-9]*(,[1-9][0-9]*){6}$/.test(ids)) throw new Error('Missing P1-04 fixture IDs');
  const [mainId, , stationId, , unlocatedId] = ids.split(',');
  await page.goto('/login');
  await signIn(page, smokePassword());
  const picker = page.getByRole('combobox', { name: 'Operating scope' });
  await expect(picker).toHaveCount(0);
  const map = page.getByRole('region', { name: 'Geographic company network' });
  await expect(map.locator('.gis-route-label')).toHaveCount(2);
  const search = async (code: string) => {
    await page.getByRole('button', { name: 'Find map assets', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Name or code' }).fill(code);
  };
  const protectedReads: Array<{ path: string; scope: string | null; status: number }> = [];
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.pathname.startsWith(identityPath + '/workspace/network/')) {
      protectedReads.push({ path: decodeURIComponent(url.pathname), scope: url.searchParams.get('scopeId'), status: response.status() });
    }
  });
  if (mode === 'revoke') {
    const signal = process.env.HYFLO_P104_SIGNAL;
    if (!signal) throw new Error('Missing P1-04 revocation signal');
    await writeFile(signal + '.request', 'revoke', { flag: 'wx' });
    await expect.poll(async () => { try { await access(signal + '.done'); return true; } catch { return false; } }, { timeout: 5000 }).toBe(true);
    const layers = page.getByRole('button', { name: 'Filters', exact: true });
    await layers.click();
    await page.getByRole('checkbox', { name: /Pipeline: Liquid transmission/ }).uncheck();
    await layers.press('Escape');
    await expect(map.locator('.gis-route-label')).toHaveCount(1);
    await search('R07_PIPE');
    await page.getByRole('button', { name: 'Open asset', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
    await expect(page.getByRole('region', { name: 'Find map assets', exact: true }).getByText('This data is unavailable to your account.', { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/network\/map$/);
    await expect(map.locator('.gis-route-label')).toHaveCount(1);
    expect(protectedReads).toEqual([{ path: identityPath + '/workspace/network/pipelines/' + mainId + '/geometry', scope: null, status: 403 }]);
    const direct = responseFor(page, '/workspace/network/pipelines/' + mainId + '/geometry', 'GET');
    await page.evaluate(path => { history.pushState(null, '', path); window.dispatchEvent(new PopStateEvent('popstate')); }, '/network/pipelines/' + mainId);
    const directReply=await direct;
    await assertWorkspaceDenial(directReply);
    const authorization=(await directReply.request().allHeaders()).authorization;
    const placementDenial=await page.request.get(new URL(directReply.url()).origin+identityPath+'/workspace/network/pipelines/'+mainId+'/placements',
      {headers:{Authorization:authorization}});
    expect(placementDenial.status()).toBe(403);
    expect(placementDenial.headers()['cache-control']).toContain('no-store');
    const problem=await placementDenial.json();
    expect(problem).toMatchObject({code:'ACCESS_DENIED',detail:'Access denied'});
    for(const field of ['companyId','systemScopeId','pipelineId','placements','publishedRevision'])expect(problem).not.toHaveProperty(field);
    await expect(page.getByText('R07_PIPE', { exact: true })).toHaveCount(0);
    return;
  }
  await expect(picker).toHaveCount(0);
  await search('R07_PIPE');
  await page.getByRole('button', { name: 'Center', exact: true }).click();
  expect(protectedReads).toEqual([]);
  await page.getByRole('button', { name: 'Open asset', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'R07 pipeline', exact: true })).toBeVisible();
  await expect(picker).toHaveCount(0);
  expect(protectedReads.filter(read => read.path === identityPath + '/workspace/network/pipelines/' + mainId + '/geometry'))
    .toEqual(Array.from({ length: 2 }, () => ({ path: identityPath + '/workspace/network/pipelines/' + mainId + '/geometry', scope: null, status: 200 })));
  await page.locator('#desktop-nav').getByRole('link', { name: 'Map', exact: true }).click();
  await expect(map.locator('.gis-facility')).toHaveCount(3);
  await search('R07_STATION');
  await page.getByRole('button', { name: 'Open asset', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'R07 station', exact: true })).toBeVisible();
  await page.locator('#desktop-nav').getByRole('link', { name: 'Map', exact: true }).click();
  await expect(map.locator('.gis-facility')).toHaveCount(3);
  await search('R07_NO_LOCATION');
  await expect(page.getByText('No map location', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open asset', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'R07 terminal without location', exact: true })).toBeVisible();
  for (const id of [stationId, unlocatedId]) {
    const path = identityPath + '/workspace/network/assets/facility:' + id;
    expect(protectedReads.filter(read => read.path === path))
      .toEqual(Array.from({ length: 2 }, () => ({ path, scope: null, status: 200 })));
  }
});

test('@p105 reads exact asset pages and clears recorded alarms after server revocation', async ({ browser, page }) => {
  const ids = process.env.HYFLO_P105_FIXTURE_IDS;
  const signal = process.env.HYFLO_P105_SIGNAL;
  const password = process.env.HYFLO_P105_PASSWORD;
  if (!ids || !signal || !password) throw new Error('Expected the disposable P1-05 browser runner');
  const [, , pipelineId, branchId, stationId] = ids.split(',');
  const pipeline = '/network/pipelines/' + pipelineId;
  const facility = '/network/assets/facility%3A' + stationId;
  const alarmEndpoint = '/workspace/network/assets/' + encodeURIComponent('facility:' + stationId) + '/alarms';
  await page.goto(facility + '/alarms');
  const networkOnly = responseFor(page, alarmEndpoint, 'GET');
  await signIn(page, smokePassword());
  expect((await networkOnly).status()).toBe(403);
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');

  const reader = await browser.newPage({ baseURL: new URL(page.url()).origin });
  try {
    const selectedReads: string[] = [];
    reader.on('request', request => {
      const url = new URL(request.url());
      if (url.pathname.startsWith(identityPath + '/workspace/network/')) selectedReads.push(url.pathname);
    });
    const geometryResponse = responseFor(reader, '/workspace' + pipeline + '/geometry', 'GET');
    await reader.goto(pipeline);
    await reader.getByLabel('Username').fill('p105-reader');
    await reader.getByLabel('Password', { exact: true }).fill(password);
    await reader.getByRole('button', { name: 'Sign in' }).click();
    await expect(reader.getByText('DN500', { exact: true })).toBeVisible();
    await expect(reader.getByRole('button', { name: 'Telemetry', exact: true })).toBeDisabled();
    const response = await geometryResponse;
    expect(response.status()).toBe(200);
    const geometry = await response.json();
    const idsOf = (rows: { segmentId: string }[]) => rows.map(row => row.segmentId);
    expect(geometry.segments).toHaveLength(3);
    expect(idsOf(geometry.segmentDetails)).toEqual(idsOf(geometry.segments));
    const west = geometry.segmentDetails[0];
    expect(west.departureFacility).toMatchObject({ assetId: 'facility:' + stationId, code: 'R07_STATION', localityLabel:'Synthetic city' });
    expect(geometry.information).toMatchObject({
      installationDate:'2000-01-01',commissioningDate:'2000-02-01',decommissioningDate:'2099-01-01',retirementDate:'2099-12-31',
      designMaxPressureBarAbsolute:70,designMinPressureBarAbsolute:0,operatingMaxPressureBarAbsolute:60,
      operatingMinPressureBarAbsolute:null,designCapacity:65,operatingCapacity:45,capacityUnitCode:'CUBIC_METRE_PER_HOUR',
    });
    const summary=reader.getByRole('region',{name:'Summary',exact:true});
    for(const date of ['2000-01-01','2000-02-01','2099-01-01','2099-12-31'])await expect(summary.getByText(date,{exact:true})).toBeVisible();
    await expect(summary.locator('[data-value=code]')).toHaveText('R07_PIPE');
    await expect(summary.locator('[data-value=name]')).toHaveText('R07 pipeline');
    const fixed = (value: string) => Number(value).toFixed(3);
    const limits=reader.getByRole('table',{name:'Design and operating limits'});
    await expect(limits.getByRole('columnheader')).toHaveText(['Limit item','Design','Operating']);
    await expect(limits.getByRole('row').nth(1).getByRole('cell')).toHaveText(['70.000 bar(a)','60.000 bar(a)']);
    await expect(limits.getByRole('row').nth(2).getByRole('cell')).toHaveText(['0.000 bar(a)','Not recorded']);
    await expect(limits.getByRole('row').nth(3).getByRole('cell')).toHaveText(['65.000 m³/h','45.000 m³/h']);
    expect(west.arrivalFacility).toBeNull();
    expect(west.roughnessMm).toMatch(/^0(?:\.0+)?$/);
    const selected = reader.getByRole('region', { name: 'Selected segment' });
    await expect(selected).toHaveCount(0);
    await expect(reader.getByRole('region', { name: 'Composition', exact: true })).toHaveCount(0);
    for (const [index, detail] of geometry.segmentDetails.entries()) {
      expect(detail.segmentId).toBe(geometry.segments[index].segmentId);
      for (const value of [detail.lengthKm, detail.startChainageKm, detail.endChainageKm,
        detail.outsideDiameterMm, detail.wallThicknessMm]) expect(typeof value).toBe('string');
      if (index === 1) expect(geometry.segments[index].points).toEqual([]);
    }
    expect(selectedReads).toEqual([identityPath + '/workspace' + pipeline + '/geometry']);
    expect(selectedReads.every(path => path.endsWith('/geometry'))).toBe(true);
    const language = reader.locator('select').filter({has:reader.locator('option[value="ar"]')});
    for(const [locale, locality] of [['fr','Ville synthétique'],['ar','Synthetic city'],['en','Synthetic city']]){
      const localized=responseFor(reader,'/workspace'+pipeline+'/geometry','GET');
      await language.selectOption(locale);
      const reply=await localized;
      expect(reply.status()).toBe(200);
      expect(new URL(reply.url()).searchParams.get('language')).toBe(locale);
      const localizedGeometry=await reply.json();
      expect(localizedGeometry.segmentDetails[0].departureFacility.localityLabel).toBe(locality);
      expect(localizedGeometry.segmentDetails[0].arrivalFacility).toBeNull();
      await expect(reader.getByRole('region', { name: 'Composition', exact: true })).toHaveCount(0);
    }
    expect(selectedReads).toEqual(Array(4).fill(identityPath+'/workspace'+pipeline+'/geometry'));
    const tabs = reader.getByRole('navigation', { name: 'Views', exact: true });
    const beforeElevation = selectedReads.length;
    const elevationCatalogue=responseFor(reader,'/workspace'+pipeline+'/schematic','GET');
    const elevationPlacements=responseFor(reader,'/workspace'+pipeline+'/placements','GET');
    await tabs.getByRole('link', { name: 'Elevation profile' }).click();
    const catalogueReply=await elevationCatalogue;
    expect(catalogueReply.status()).toBe(200);
    const elevationGraph = await catalogueReply.json();
    expect(elevationGraph).toMatchObject({asOfDate:geometry.asOfDate});
    const placementReply=await elevationPlacements;
    expect(placementReply.status()).toBe(200);
    expect(await placementReply.json()).toMatchObject({pipelineId,asOfDate:geometry.asOfDate,placements:[]});
    await expect(reader.getByText(/No measured placements/)).toHaveCount(0);
    await expect(reader.getByRole('region', { name: 'Longitudinal elevation profile' }).getByRole('img', { name: 'Elevation (m) · Chainage (km)', exact: true })).toBeVisible();
    await expect(reader.locator('.profile-details')).toHaveCount(0);
    await expect(reader.locator('.elevation-y-label')).toBeVisible();
    const graphIds = new Set<string>(elevationGraph.facilities.map((row: { assetId: string }) => row.assetId));
    const endpointIds = new Set<string>(geometry.segmentDetails.flatMap((row: { departureFacility: {assetId:string}|null; arrivalFacility: {assetId:string}|null }) =>
      [row.departureFacility?.assetId, row.arrivalFacility?.assetId].filter((id): id is string => !!id)));
    expect(selectedReads.slice(beforeElevation)).toEqual([identityPath+'/workspace'+pipeline+'/geometry',
      identityPath+'/workspace'+pipeline+'/schematic', identityPath+'/workspace'+pipeline+'/placements',
      ...[...endpointIds].filter(id => !graphIds.has(id)).map(id => identityPath+'/workspace/network/assets/'+encodeURIComponent(id))]);
    const visitPaths = [identityPath + '/workspace' + pipeline + '/geometry',
      identityPath + '/workspace' + pipeline + '/schematic'];
    // Await the actual HTTP reads and the destination view before taking any
    // request-count snapshot. The physical and evidence views share the inspector.
    const visitSchematic = async (link: Locator | null, evidence: boolean, segmentId?: string) => {
      const before = selectedReads.length;
      const geometryRead = responseFor(reader, '/workspace' + pipeline + '/geometry', 'GET');
      const graphRead = responseFor(reader, '/workspace' + pipeline + '/schematic', 'GET');
      const placementRead = evidence ? undefined : responseFor(reader, '/workspace' + pipeline + '/placements', 'GET');
      if (link) await link.click();
      else {
        await expect(reader.getByRole('link', { name: 'Inspect recorded topology', exact: true })).toHaveCount(0);
        if (segmentId === undefined) await openPath(reader, pipeline + '/schematic/evidence');
        else {
          // Exercise the admitted contextual route-state contract, not a removed UI control.
          await reader.evaluate(({ target, selection }) => {
            history.pushState({ usr: { schematicSelection: selection }, key: 'p105-evidence-' + selection.segmentId }, '', target);
            window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
          }, { target: pipeline + '/schematic/evidence', selection: {
            pipelineId, system: geometry.pipeline.systemScopeId, asOfDate: geometry.asOfDate,
            language: 'en', segmentId,
          } });
        }
      }
      const [geometryReply, graphReply] = await Promise.all([geometryRead, graphRead]);
      expect(geometryReply.status()).toBe(200);
      expect(graphReply.status()).toBe(200);
      if(placementRead){const reply=await placementRead;expect(reply.status()).toBe(200);expect(await reply.json()).toMatchObject({pipelineId,asOfDate:geometry.asOfDate,placements:[]});}
      await expect(reader).toHaveURL(url => url.pathname === pipeline + '/schematic' + (evidence ? '/evidence' : ''));
      if (evidence) {
        await expect(reader.getByRole('region', { name: 'Network schematic' })).toBeVisible();
        await expect(reader.locator('.physical')).toHaveCount(0);
      } else {
        await expect(reader.locator('.physical-span')).toHaveCount(3);
        await expect(reader.locator('.network-connections')).toHaveCount(0);
      }
      expect(selectedReads.slice(before)).toEqual(evidence?visitPaths:[...visitPaths,identityPath+'/workspace'+pipeline+'/placements']);
      return graphReply;
    };
    await visitSchematic(tabs.getByRole('link', { name: 'Physical Diagram' }), false);
    await expect(reader.locator('.physical-span')).toHaveCount(3);
    await expect(reader.locator('.physical-pin').first()).toBeVisible();
    await expect(reader.locator('.network-connections')).toHaveCount(0);
    await expect(reader.getByRole('button',{name:'Pipeline diagram',exact:true})).toHaveCount(0);
    await expect(reader.getByRole('button',{name:'Recorded graph',exact:true})).toHaveCount(0);
    const graphResponse = await visitSchematic(null, true);
    await expect(reader.getByText('R07 unlocated node', { exact: true })).toHaveCount(0);
    const graph = await graphResponse.json();
    expect(graph.asOfDate).toBe(geometry.asOfDate);
    // The company-map fixture adds a second edge to the same west segment before @p105 runs.
    const westEdges = ['P104D_PROD_EDGE', 'R07_MAIN_EDGE'];
    expect(graph.connections).toHaveLength(westEdges.length);
    expect(graph.connections).toEqual(expect.arrayContaining(westEdges.map(code =>
      expect.objectContaining({ code, pipelineId, segmentId: west.segmentId }))));
    // Physical selection and contextual evidence-route admission are separate checks.
    for (const [index, detail] of geometry.segmentDetails.entries()) {
      await visitSchematic(reader.getByRole('link', { name: 'Return to physical schematic', exact: true }), false);
      const span = reader.locator('.physical-span').nth(index);
      const localReads = [...selectedReads];
      await span.click();
      await expect(span).toHaveAttribute('aria-pressed', 'true');
      await expect(selected).toHaveCount(0);
      expect(selectedReads).toEqual(localReads);
      await visitSchematic(null, true, detail.segmentId);
      await expect(selected).toHaveAttribute('data-segment-id', detail.segmentId);
      for (const [label, value, unit] of [
        ['Length', detail.lengthKm, 'km'], ['Start PK', detail.startChainageKm, 'km'],
        ['End PK', detail.endChainageKm, 'km'], ['Outside diameter', detail.outsideDiameterMm, 'mm'],
        ['Wall thickness', detail.wallThicknessMm, 'mm'],
      ]) {
        await expect(selected.locator('div').filter({ has: reader.getByText(label, { exact: true }) })
          .locator('dd')).toHaveText(fixed(value) + ' ' + unit);
      }
      if (index === 1) await expect(selected.getByText('No recorded points')).toBeVisible();
    }
    const readsBeforeSelection = [...selectedReads];
    const connections = reader.getByRole('list', { name: 'Network connections' });
    for (const code of westEdges) {
      await visitSchematic(reader.getByRole('link', { name: 'Return to physical schematic', exact: true }), false);
      const physicalReads = [...selectedReads];
      await reader.locator('.physical-span').nth(1).click();
      await expect(reader.locator('.physical-span').nth(1)).toHaveAttribute('aria-pressed', 'true');
      await expect(selected).toHaveCount(0);
      expect(selectedReads).toEqual(physicalReads);
      await visitSchematic(null, true, geometry.segmentDetails[1].segmentId);
      await expect(selected).toHaveAttribute('data-segment-id', geometry.segmentDetails[1].segmentId);
      const edge = connections.getByRole('button', { name: code, exact: true });
      const localReads=[...selectedReads];
      await edge.press('Enter');
      await expect(edge).toHaveAttribute('aria-pressed', 'true');
      await expect(selected).toHaveAttribute('data-segment-id', west.segmentId);
      expect(selectedReads).toEqual(localReads);
    }
    await expect(selected.getByText(fixed(west.roughnessMm) + ' mm', { exact: true })).toBeVisible();
    await expect(selected.getByText(fixed(west.outsideDiameterMm) + ' mm', { exact: true })).toBeVisible();
    await expect(selected.getByText('Unknown', { exact: true })).toBeVisible();
    await expect(selected.getByRole('link', { name: west.departureFacility.label, exact: true })).toHaveAttribute('href', facility);
    await expect(reader.locator('.schematic-evidence').getByRole('link')).toHaveCount(2);
    await expect(reader.locator('.schematic-evidence')).toContainText('Arrival');
    expect(selectedReads).toEqual([...readsBeforeSelection, ...Array.from({ length: westEdges.length }, () => [...visitPaths,identityPath+'/workspace'+pipeline+'/placements',...visitPaths]).flat()]);
    await openPath(reader, facility);
    // W15 retains the authorized operational summary without technical context panels.
    const facilitySummary = reader.getByRole('region', { name: 'Summary', exact: true });
    await expect(facilitySummary).toBeVisible();
    await expect(reader.getByRole('region', { name: 'Transport context', exact: true })).toHaveCount(0);
    await expect(reader.getByText('Records as of', { exact: true })).toHaveCount(0);
    await expect(reader.getByRole('heading', { name: 'Systems and revisions', exact: true })).toHaveCount(0);
    await expect(reader.getByRole('heading', { name: west.departureFacility.label, exact: true })).toBeVisible();
    await expect(reader.getByRole('region', { name: 'Summary' })).not.toContainText('R07_STATION');
    await openPath(reader, facility + '/composition');
    await expect(reader.getByText(/P1-05 test child/)).toBeVisible();
    await expect(reader.getByRole('heading', { name: 'Direct child facilities', exact: true })).toBeVisible();
    await expect(reader.getByRole('button', { name: 'Link Facility', exact: true })).toHaveCount(0);
    await expect(reader.locator('.fac-composition-associations')).toHaveCount(0);
    await expect(reader.getByText(/P1-05 installed pump/)).toBeVisible();
    await expect(reader.getByText(/P1-05 removed pump/)).toHaveCount(0);
    await expect(reader.getByRole('button', { name: 'Telemetry', exact: true })).toBeDisabled();
    await tabs.getByRole('link', { name: 'Alarms' }).click();
    await expect(reader.getByRole('heading', { name: /P105_FACILITY_ALARM/ })).toBeVisible();
    await expect(reader.getByText('Status unknown', { exact: true })).toBeVisible();
    for (const path of ['/network/pipelines/' + branchId, pipeline]) {
      const before = selectedReads.length;
      await openPath(reader, path + '/alarms');
      await expect(reader).toHaveURL(new RegExp(path + '$'));
      await expect(reader.getByRole('button', { name: 'Alarms', exact: true })).toBeDisabled();
      expect(selectedReads.slice(before).some(read => read.endsWith('/alarms'))).toBe(false);
    }
    await openPath(reader, facility + '/alarms');
    await expect(reader.getByRole('heading', { name: /P105_FACILITY_ALARM/ })).toBeVisible();
    await writeFile(signal + '.request', 'revoke', { flag: 'wx' });
    await expect.poll(async () => access(signal + '.done').then(() => true, () => false)).toBe(true);
    const denied = responseFor(reader, alarmEndpoint, 'GET');
    await reader.getByRole('combobox', { name: 'Language' }).selectOption('fr');
    const refusal = await denied;
    expect(refusal.status()).toBe(403);
    expect(new URL(refusal.url()).searchParams.get('language')).toBe('fr');
    await expect(reader.getByRole('alert')).toHaveText('Ces données sont indisponibles pour votre compte.');
    await expect(reader.getByRole('heading', { name: /P105_FACILITY_ALARM/ })).toHaveCount(0);
    await expect(reader.getByRole('navigation', { name: 'Vues', exact: true })).toHaveCount(0);
    expect(selectedReads.some(path => path.endsWith('/telemetry'))).toBe(false);
  } finally {
    await reader.close();
  }
});

async function chooseNamedAccount(target: Page, id: string) {
  await target.getByRole('combobox', { name: 'Named account', exact: true }).click();
  await target.getByRole('listbox', { name: 'Named account', exact: true }).locator('[role=option][data-choice-id="' + id + '"]').click();
}

test('pinned API supports the authorized Organization and position management journey @p10603', async ({ page, browser, baseURL }) => {
  const password = process.env.HYFLO_P10603_PASSWORD;
  const signal = process.env.HYFLO_P10603_SIGNAL;
  const company = process.env.HYFLO_P10603_COMPANY;
  const selections = JSON.parse(process.env.HYFLO_P10603_SELECTIONS ?? '[]') as { userId: number; roleId: number }[];
  if (!password || !signal || !company || selections.length !== 2) throw new Error('Run the isolated Organization browser fixture.');

  async function submit(target: Page, formName: string, path: string, status: number, method = 'POST') {
    const form = target.getByRole('form', { name: formName, exact: true });
    await form.getByLabel('Reason', { exact: true }).fill('Synthetic browser verification');
    const result = responseFor(target, path, method);
    await form.getByRole('button', { name: 'Submit' }).click();
    const response = await result;
    expect(response.status(), method + ' ' + path).toBe(status);
    return response;
  }
  async function manager(target: Page, name: string) {
    await target.goto('/overview');
    await target.getByLabel('Username').fill(name);
    try {
      await target.getByLabel('Password', { exact: true }).fill(password!);
    } catch {
      throw new Error('Could not enter the synthetic manager credential.');
    }
    await target.getByRole('button', { name: 'Sign in' }).click();
    await expect(target).toHaveURL(/\/overview$/);
    const hiddenReads: string[] = [];
    const observe = (request: import('@playwright/test').Request) => {
      const path = new URL(request.url()).pathname;
      if (/\/v1\/(identity|platform|facilities|equipment|topology)\b/.test(path)) hiddenReads.push(path);
    };
    target.on('request', observe);
    const admission = responseFor(target, '/me/permissions', 'GET');
    await target.getByRole('button', { name: 'Administration', exact: true }).click();
    await target.getByRole('link', { name: 'Organization', exact: true }).click();
    await expect(target).toHaveURL(/\/management$/);
    await expect(target.getByRole('heading', { name: 'Organization', exact: true })).toBeVisible();
    const response = await admission;
    expect(new URL(response.url()).searchParams.get('companyId')).toBe(company);
    if (name === 'p10603-organization') {
      expect(response.status()).toBe(200);
      expect((await response.json()).companyId).toBe(Number(company));
    }
    if (name === 'p10603-organization') {
      await expect(target.locator('.management-header').getByRole('heading', { name: 'R02 Synthetic Company', exact: true })).toBeVisible();
    } else await expect(target.getByText('Current company ID: ' + company, { exact: true })).toHaveCount(0);
    await expect(target.locator('input[name=companyId], input[name=company]')).toHaveCount(0);
    await expect(target.getByRole('button', { name: 'Open company', exact: true })).toHaveCount(0);
    target.off('request', observe);
    expect(hiddenReads).toEqual([]);
  }
  const button = (target: Page, name: string | RegExp) => target.getByRole('button', { name, exact: true });
  const choose = async (target: Page, label: string, option: string) => {
    if (['Parent unit', 'Organization unit', 'Position'].includes(label)) {
      const picker = target.getByRole('combobox', { name: label, exact: true });
      await picker.click();
      await target.getByRole('listbox', { name: label, exact: true }).getByRole('option', { name: option, exact: true }).click();
    } else await target.getByLabel(label, { exact: true }).selectOption({ label: option });
  };

  await page.goto('/management');
  await signIn(page, smokePassword());
  await button(page, 'First manager appointments').click();
  const form = page.getByRole('form', { name: 'First manager appointments' });
  let companyGrant = 0;
  for (const [index, name] of ['p10603-organization', 'p10603-positions'].entries()) {
    const { userId, roleId } = selections[index];
    const platform = index === 1;
    if (platform) await button(page, 'First shared position manager').click();
    await chooseNamedAccount(page, String(userId));
    await form.getByLabel('Prepared role').selectOption(String(roleId));
    await form.getByRole('checkbox', { name: new RegExp(name) }).check();
    const suffix = platform ? '/platform-role-grants/position-manager-initialize' : '/role-grants/organization-manager-initialize';
    const response = await submit(page, 'First manager appointments', '/identity/users/' + userId + suffix, 201);
    expect(new URL(response.url()).searchParams.get('companyId')).toBe(platform ? null : company);
    const appointed = await response.json();
    expect(appointed).toMatchObject({ userId, roleId, validTo: null, revokedAt: null });
    if (!platform) companyGrant = appointed.id;
    await expect(page.getByRole('status').filter({ hasText: 'Server confirmed the action.' })).toBeVisible();
  }

  const organizationContext = await browser.newContext({ baseURL });
  const positionContext = await browser.newContext({ baseURL });
  try {
    const org = await organizationContext.newPage();
    const positions = await positionContext.newPage();
    await manager(positions, 'p10603-positions');
    await expect(positions.getByText('This data is unavailable to your account.')).toBeVisible();
    await positions.getByRole('tab', { name: 'Shared positions' }).click();
    await button(positions, 'Create').click();
    await positions.getByLabel('Code', { exact: true }).fill('P106_LIVE');
    await positions.getByLabel('English title').fill('Live position');
    await positions.getByLabel('French title').fill('Poste synthétique');
    await positions.getByLabel('Arabic title').fill('منصب تجريبي');
    await positions.getByLabel('English description').fill('Synthetic position description');
    await positions.getByLabel('French description').fill('Description synthétique');
    await positions.getByLabel('Arabic description').fill('وصف تجريبي');
    await choose(positions, 'Position level', 'Engineer');
    await choose(positions, 'Status', 'Active');
    const createdPosition = await (await submit(positions, 'Create', '/platform/positions', 201)).json();
    expect(createdPosition).toMatchObject({ titleFr: 'Poste synthétique', titleAr: 'منصب تجريبي',
      descriptionEn: 'Synthetic position description', descriptionFr: 'Description synthétique', descriptionAr: 'وصف تجريبي' });
    await expect(positions.getByRole('heading', { name: 'Live position' })).toBeVisible();
    await button(positions, 'Amend').click();
    await expect(positions.getByLabel('Code', { exact: true })).toHaveValue('P106_LIVE');
    await expect(positions.getByLabel('Code', { exact: true })).toHaveJSProperty('readOnly', true);
    await positions.getByLabel('English title').fill('Amended position');
    await positions.getByLabel('English description').fill('Amended synthetic description');
    const amendedPosition = await (await submit(positions, 'Amend', '/platform/positions/' + createdPosition.id, 200, 'PUT')).json();
    expect(amendedPosition).toMatchObject({ titleEn: 'Amended position', titleFr: 'Poste synthétique', titleAr: 'منصب تجريبي',
      descriptionEn: 'Amended synthetic description', descriptionFr: 'Description synthétique', descriptionAr: 'وصف تجريبي' });
    await expect(positions.getByRole('heading', { name: 'Amended position' })).toBeVisible();

    await manager(org, 'p10603-organization');
    await expect(org.getByRole('heading', { name: 'R02 Synthetic Company' })).toBeVisible();
    await button(org, 'Create').click();
    await org.getByLabel('Code', { exact: true }).fill('P106_LIVE_UNIT');
    await org.getByLabel('English name').fill('Live unit');
    await org.getByLabel('French name').fill('Unité synthétique');
    await org.getByLabel('Arabic name').fill('وحدة تجريبية');
    await expect(org.getByRole('combobox', { name: 'Parent unit', exact: true })).toHaveCount(1);
    await expect(org.locator('select[name=parentId]')).toHaveCount(0);
    await expect(org.getByLabel('Reason', { exact: true })).toHaveJSProperty('tagName', 'TEXTAREA');
    await choose(org, 'Parent unit', 'R02 Synthetic Company');
    await choose(org, 'Unit type', 'Division');
    await choose(org, 'Status', 'Active');
    const createdUnit = await (await submit(org, 'Create', '/organization/units', 201)).json();
    expect(createdUnit).toMatchObject({ nameEn: 'Live unit', nameFr: 'Unité synthétique', nameAr: 'وحدة تجريبية' });
    const register = org.getByRole('region', { name: 'Record register', exact: true });
    const detail = org.getByRole('region', { name: 'Record details', exact: true });
    await expect(detail.getByRole('heading', { name: 'Live unit', exact: true })).toBeVisible();
    await expect(register.locator('.management-toolbar').getByRole('button', { name: 'Create', exact: true })).toBeVisible();
    await detail.getByRole('button', { name: 'Amend', exact: true }).click();
    await expect(detail.getByRole('form', { name: 'Amend', exact: true })).toBeVisible();
    await expect(detail.getByRole('heading', { name: 'General information', exact: true })).toHaveCount(0);
    await expect(org.getByLabel('Code', { exact: true })).toHaveValue('P106_LIVE_UNIT');
    await expect(org.getByLabel('Code', { exact: true })).toHaveJSProperty('readOnly', true);
    await org.getByLabel('English name').fill('Amended live unit');
    await choose(org, 'Unit type', 'Field team');
    const amendedUnit = await (await submit(org, 'Amend', '/organization/units/' + createdUnit.id, 200, 'PUT')).json();
    expect(amendedUnit).toMatchObject({ typeCode: 'W6_TEAM', statusCode: 'ACTIVE', nameEn: 'Amended live unit', nameFr: 'Unité synthétique', nameAr: 'وحدة تجريبية' });
    await expect(org.getByRole('heading', { name: 'Amended live unit' })).toBeVisible();

    await org.getByRole('tab', { name: 'Employees' }).click();
    await button(org, 'Create').click();
    await org.getByLabel('Employee number').fill('P106-LIVE-HIRE');
    await org.getByLabel('Latin given name').fill('Browser');
    await org.getByLabel('Latin surname').fill('Fixture');
    await org.getByLabel('Arabic given name').fill('موظف');
    await org.getByLabel('Arabic surname').fill('تجريبي');
    await org.getByLabel('Email', { exact: true }).fill('p106-browser@example.invalid');
    await org.getByLabel('Phone', { exact: true }).fill('0555000000');
    await choose(org, 'Employee type', 'Permanent');
    await choose(org, 'Organization unit', 'Amended live unit');
    await choose(org, 'Position', 'Amended position');
    await choose(org, 'Assignment type', 'Primary');
    await org.getByLabel('Birth date').fill('1990-03-15');
    await org.getByLabel('Birthplace (Latin)').fill('Private birthplace');
    await org.getByLabel('Birthplace (Arabic)').fill('مدينة');
    await org.getByLabel('Address (Latin)').fill('Sample address');
    await org.getByLabel('Address (Arabic)').fill('عنوان');
    const form = org.getByRole('form', { name: 'Create', exact: true });
    await expect(form.locator('fieldset.org-fields > .management-fields-row')).toHaveCount(4);
    const birth = form.getByRole('group', { name: 'Birth locality', exact: true });
    const residence = form.getByRole('group', { name: 'Residence locality', exact: true });
    await expect(birth.getByLabel('District', { exact: true })).toBeDisabled();
    await birth.getByLabel('State', { exact: true }).selectOption({ label: 'Sample state — Sample country' });
    await expect(birth.getByLabel('State', { exact: true }).locator('option').filter({ hasText: 'Inactive state' })).toHaveCount(0);
    await birth.getByLabel('District', { exact: true }).selectOption({ label: 'Sample district' });
    const birthLocality = birth.locator('select[name=birthLocalityId]');
    await birthLocality.selectOption({ label: 'W6 locality 102' });
    const birthId = Number(await birthLocality.inputValue());
    expect(birthId).toBeGreaterThan(0);
    await expect(birthLocality.locator('option').filter({ hasText: 'Second town' })).toHaveCount(0);
    await residence.getByLabel('State', { exact: true }).selectOption({ label: 'Sample state — Second country' });
    await residence.getByLabel('District', { exact: true }).selectOption({ label: 'Second district' });
    const residenceLocality = residence.locator('select[name=addressLocalityId]');
    await residenceLocality.selectOption({ label: 'Second town' });
    const residenceId = Number(await residenceLocality.inputValue());
    expect(residenceId).not.toBe(birthId);
    await expect(birthLocality).toHaveValue(String(birthId));
    const nationality = form.getByRole('combobox', { name: 'Nationality', exact: true });
    const searchResponse = org.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname.endsWith('/organization/lookups/countries') && url.searchParams.get('search') === 'Sample';
    });
    await nationality.fill('Sample');
    expect((await searchResponse).status()).toBe(200);
    await form.getByRole('listbox', { name: 'Nationality', exact: true }).getByRole('option', { name: 'Sample country', exact: true }).click();
    const nationalityId = Number(await form.locator('input[name=nationalityCountryId]').inputValue());
    expect(nationalityId).toBeGreaterThan(0);
    await expect(form.getByRole('region', { name: 'Personal details' }).getByRole('button', { name: 'Next page' })).toHaveCount(0);
    const createdEmployee = await (await submit(org, 'Create', '/organization/employees', 201)).json();
    expect(createdEmployee).toMatchObject({ firstNameAr: 'موظف', lastNameAr: 'تجريبي', firstNameLt: 'Browser',
      lastNameLt: 'Fixture', email: 'p106-browser@example.invalid', phone: '0555000000' });
    await expect(org.getByRole('heading', { name: 'Browser Fixture' })).toBeVisible();
    await expect(org.getByRole('heading', { name: 'Assignment history' })).toBeVisible();
    await expect(org.getByRole('table', { name: 'Assignment history' }).getByRole('cell', { name: 'Amended position', exact: true })).toBeVisible();

    const employeePath = '/organization/employees/' + createdEmployee.id;
    await expect(org.getByText('Sample country', { exact: true })).toBeVisible();
    await expect(org.getByText('W6 locality 102', { exact: true })).toBeVisible();
    await expect(org.getByText('Second town', { exact: true })).toBeVisible();
    await button(org, 'Amend').click();
    await expect(org.getByLabel('Birth date')).toHaveValue('1990-03-15');
    const amend = org.getByRole('form', { name: 'Amend', exact: true });
    await expect(amend.getByLabel('Employee number')).toHaveJSProperty('readOnly', true);
    await expect(amend.getByRole('region', { name: 'Current placement' })).toContainText('Amended position');
    await expect(amend.getByRole('group', { name: 'Birth locality' }).getByLabel('State', { exact: true })).not.toHaveValue('');
    await expect(amend.locator('select[name=birthLocalityId]')).toHaveValue(String(birthId));
    await expect(amend.locator('select[name=addressLocalityId]')).toHaveValue(String(residenceId));
    await expect(amend.getByRole('combobox', { name: 'Nationality', exact: true })).toHaveValue('Sample country');
    await org.getByLabel('Phone', { exact: true }).fill('0555000001');
    const legacy = await submit(org, 'Amend', employeePath, 200, 'PUT');
    expect(legacy.request().postDataJSON()).not.toHaveProperty('personalDetails');
    await expect(org.getByText('Sample address', { exact: true })).toBeVisible();
    await button(org, 'Amend').click();
    await org.getByLabel('Address (Latin)').fill('');
    await org.getByLabel(/Confirm removal/).check();
    const cleared = await submit(org, 'Amend', employeePath, 200, 'PUT');
    expect(cleared.request().postDataJSON().personalDetails).toEqual({
      birthDate: '1990-03-15', birthPlaceLt: 'Private birthplace', birthPlaceAr: 'مدينة',
      addressLt: null, addressAr: 'عنوان', birthLocalityId: birthId,
      addressLocalityId: residenceId, nationalityCountryId: nationalityId,
    });
    await expect(org.getByText('Private birthplace', { exact: true })).toBeVisible();
    await expect(org.getByText('Sample address', { exact: true })).toHaveCount(0);
    await button(org, 'Amend').click();
    const clearForm = org.getByRole('form', { name: 'Amend', exact: true });
    const clearResidence = clearForm.getByRole('group', { name: 'Residence locality', exact: true });
    await clearResidence.getByLabel('State', { exact: true }).selectOption({ label: 'Sample state — Sample country' });
    await expect(clearForm.getByRole('button', { name: 'Submit' })).toBeDisabled();
    await clearResidence.getByRole('button', { name: 'Clear selection' }).click();
    await clearForm.getByLabel(/Confirm removal/).check();
    const clearedGeography = await submit(org, 'Amend', employeePath, 200, 'PUT');
    expect(clearedGeography.request().postDataJSON().personalDetails).toEqual({
      birthDate: '1990-03-15', birthPlaceLt: 'Private birthplace', birthPlaceAr: 'مدينة',
      addressLt: null, addressAr: 'عنوان', birthLocalityId: birthId,
      addressLocalityId: null, nationalityCountryId: nationalityId,
    });
    await expect(org.getByText('Second town', { exact: true })).toHaveCount(0);
    await expect(org.getByText('W6 locality 102', { exact: true })).toBeVisible();
    await expect(org.getByText('Sample country', { exact: true })).toBeVisible();

    await button(positions, 'Deactivate position').click();
    await positions.getByRole('form', { name: 'Deactivate position' }).getByRole('checkbox').check();
    await submit(positions, 'Deactivate position', '/platform/positions/' + createdPosition.id + '/deactivate', 409);
    await expect(positions.getByRole('alert').filter({ hasText: 'conflicts with current records' })).toBeVisible();
    await button(positions, 'Vacant position').click();
    await expect(positions.getByRole('heading', { name: 'Vacant position', exact: true })).toBeVisible();
    const vacantId = Number(await positions.locator('[data-record-id][aria-pressed=true]').getAttribute('data-record-id'));
    expect(Number.isSafeInteger(vacantId) && vacantId > 0).toBe(true);
    await button(positions, 'Deactivate position').click();
    await positions.getByRole('form', { name: 'Deactivate position' }).getByRole('checkbox').check();
    await submit(positions, 'Deactivate position', '/platform/positions/' + vacantId + '/deactivate', 200);
    await expect(positions.getByRole('definition').getByText('INACTIVE')).toBeVisible();

    await org.getByRole('tab', { name: 'Assignments' }).click();
    await expect(org.getByRole('heading', { name: 'Assignment history' })).toHaveCount(0);
    await button(org, 'P106-TRANSFER — Transfer Fixture').click();
    await expect(org.getByRole('heading', { name: 'Assignment history' })).toBeVisible();
    await expect(org.getByRole('heading', { name: 'Transfer Fixture', exact: true })).toBeVisible();
    const transferId = Number(await org.locator('[data-record-id][aria-pressed=true]').getAttribute('data-record-id'));
    await button(org, 'Transfer assignment').click();
    await choose(org, 'Organization unit', 'Amended live unit');
    await choose(org, 'Position', 'Amended position');
    await choose(org, 'Assignment type', 'Primary');
    const transferred = await (await submit(org, 'Transfer assignment', '/organization/employees/' + transferId + '/assignments/transfer', 201)).json();
    expect(transferred).toMatchObject({ employeeId: transferId, unitId: createdUnit.id, positionId: createdPosition.id });
    await expect(org.getByRole('table', { name: 'Assignment history' }).getByRole('cell', { name: 'ENDED', exact: true }).first()).toBeVisible();

    await org.getByRole('tab', { name: 'Employees' }).click();
    await button(org, 'P106-TERMINATE — Termination Fixture').click();
    await expect(org.getByRole('heading', { name: 'Termination Fixture', exact: true })).toBeVisible();
    const terminationId = Number(await org.locator('[data-record-id][aria-pressed=true]').getAttribute('data-record-id'));
    await button(org, 'Terminate employment').click();
    await org.getByRole('form', { name: 'Terminate employment' }).getByRole('checkbox').check();
    await submit(org, 'Terminate employment', '/organization/employees/' + terminationId + '/terminate', 200);
    await expect(org.getByRole('definition').getByText('TERMINATED')).toBeVisible();

    await expect(org.locator('.management-header').getByRole('heading', { name: 'R02 Synthetic Company', exact: true })).toBeVisible();
    await expect(org.locator('input[name=companyId], input[name=company]')).toHaveCount(0);
    await expect(button(org, 'Open company')).toHaveCount(0);
    const read = responseFor(org, '/me/permissions', 'GET');
    await button(org, 'Refresh access and records').click();
    const before = await read;
    expect(before.status()).toBe(200);
    const bearer = (await before.request().allHeaders()).authorization;
    expect(Boolean(bearer?.startsWith('Bearer '))).toBe(true);
    expect(new URL(before.url()).searchParams.get('companyId')).toBe(company);
    expect((await before.json()).companyId).toBe(Number(company));
    const foreignCompany = String(Number(company) + 10000);
    for (const endpoint of ['/me/permissions', '/organization/employees', '/organization/lookups/states', '/organization/lookups/countries']) {
      const denial = await org.request.get('/hyflo/api/v1' + endpoint + '?companyId=' + foreignCompany, {
        headers: { Authorization: bearer! },
      });
      expect(denial.status(), endpoint).toBe(403);
      const body = await denial.json();
      expect(Array.isArray(body)).toBe(false);
      expect(body).not.toHaveProperty('permissionCodes');
      expect(body).not.toHaveProperty('items');
    }
    await expect(button(org, 'P106-LIVE-HIRE — Browser Fixture')).toBeVisible();
    await writeFile(signal + '.request', String(companyGrant), { flag: 'wx' });
    await expect.poll(() => access(signal + '.done').then(() => true, () => false)).toBe(true);
    const revoked = await org.request.get(before.url(), { headers: { Authorization: bearer! } });
    expect(revoked.status()).toBe(403);
    const protectedRead = await org.request.get('/hyflo/api/v1/organization/employees?companyId=' + company, {
      headers: { Authorization: bearer! },
    });
    expect(protectedRead.status()).toBe(403);
    const revokedGeography = await org.request.get('/hyflo/api/v1/organization/lookups/localities?companyId=' + company + '&selectedId=' + birthId, { headers: { Authorization: bearer! } });
    expect(revokedGeography.status()).toBe(403);
    const privateRead = await org.request.get('/hyflo/api/v1' + employeePath + '/personal-details?companyId=' + company, {
      headers: { Authorization: bearer! },
    });
    expect(privateRead.status()).toBe(403);
    await button(org, 'Refresh access and records').click();
    await expect(org.getByRole('alert').filter({ hasText: 'This data is unavailable' })).toBeVisible();
    await expect(button(org, 'P106-LIVE-HIRE — Browser Fixture')).toHaveCount(0);
    expect(createdEmployee.employeeNumber).toBe('P106-LIVE-HIRE');
  } finally {
    await organizationContext.close();
    await positionContext.close();
  }
});

test('Identity administration delegates and revokes real access @p10604', async ({ page }) => {
  const password = process.env.HYFLO_ID_PASSWORD;
  const employee = process.env.HYFLO_ID_EMPLOYEE;
  if (!password || !employee) throw new Error('Use the disposable identity runner');
  const root = page.locator('.identity');
  const button = (name: string | RegExp) => root.getByRole('button', { name, exact: true });
  const tab = (name: string) => root.getByRole('tab', { name, exact: true });
  const view = (value: string) => root.getByRole('combobox', { name: 'View', exact: true }).selectOption(value);
  const expiry = new Date(Date.now() + 3600_000).toISOString().slice(0, 16);
  async function execute(name: string, path: string, status: number, fill?: (form: Locator) => Promise<unknown>, trigger = button(name)) {
    await trigger.click();
    const form = root.getByRole('form', { name, exact: true });
    await fill?.(form);
    if (await form.locator('[name=reason]').count()) await form.locator('[name=reason]').fill('Identity browser verification');
    await form.getByRole('checkbox').check();
    const result = responseFor(page, path);
    await form.getByRole('button', { name: 'Submit' }).click();
    const response = await result;
    expect(response.status(), path).toBe(status);
    await expect(form).toHaveCount(0);
    await expect(root.getByRole('status').filter({ hasText: 'Server confirmed' })).toBeVisible();
    if (status === 204) {
      expect(Number(response.headers()['content-length'] ?? 0)).toBe(0);
      return null;
    }
    return response.json();
  }
  await page.goto('/management/identity');
  const profile = responseFor(page, '/me/profile', 'GET');
  const statusCatalog = responseFor(page, '/identity/user-statuses', 'GET');
  await signIn(page, smokePassword());
  const actor = await (await profile).json();
  const directory = '/identity/users';
  const scope = '?companyId=' + actor.companyId;
  expect(Number.isSafeInteger(actor.companyId) && actor.companyId > 0).toBe(true);
  await expect(root.getByText('Current company ID: ' + actor.companyId, { exact: true })).toBeVisible();
  await expect(root.locator('input[name=companyId], input[name=company]')).toHaveCount(0);
  await expect(button('Open company')).toHaveCount(0);
  await expect(root.getByRole('tab')).toHaveText(['Users', 'Groups', 'Roles', 'Permissions', 'Security History']);
  await expect(tab('Users')).toHaveAttribute('aria-selected', 'true');
  const catalog = await statusCatalog;
  expect(catalog.status()).toBe(200);
  expect(new URL(catalog.url()).searchParams.get('companyId')).toBe(String(actor.companyId));
  const statuses = await catalog.json();
  const active = statuses.find((row: { code: string }) => row.code === 'ACTIVE');
  expect(active).toBeTruthy();
  await expect(root.locator('[name=userStatusCode] option[value=ACTIVE]')).toHaveText(active.displayName);
  const auth = (await (await profile).request().allHeaders()).authorization;
  const headers = { Authorization: auth };
  const docsResponse = await page.request.get('/hyflo/api/api-docs', { headers });
  expect(docsResponse.status()).toBe(200);
  const docs = await docsResponse.json();
  for (const [path, schema] of [
    ['/identity/users','CreateUserRequest'], ['/identity/users/{userId}/credential/initialize','LocalCredentialRequest'],
    ['/identity/users/{userId}/role-grants','AssignUserRoleGrantRequest'], ['/platform/roles','CreatePlatformRoleRequest'],
    ['/platform/roles/{roleId}/permissions/{permissionId}/associate','RolePermissionChangeRequest'],
    ['/platform/groups','CreateGroupRequest'], ['/platform/groups/{groupId}/memberships','AddGroupMemberRequest'],
  ]) {
    const post = docs.paths['/v1' + path]?.post;
    expect(post?.requestBody?.content?.['application/json']?.schema?.$ref, path).toBe('#/components/schemas/' + schema);
    expect(Object.keys(post.responses).some(code => /^20[014]$/.test(code))).toBe(true);
    if (post.responses['204']) expect(post.responses['204'].content).toBeUndefined();
  }
  expect(JSON.stringify(docs.paths['/v1/identity/security-history/account-lifecycle'].get.responses['200'])).toContain('SecurityHistoryAccountLifecycle');
  const source = await page.request.get(identityPath + directory + '/' + actor.userId + '/role-grants' + scope, { headers });
  expect(source.status()).toBe(200);
  const grants = await source.json();
  const held = grants.find((item: { roleCode: string }) => item.roleCode === 'IDENTITY_ADMIN');
  expect(held).toBeTruthy();
  async function accountSetup(username: string) {
    const created = await execute('Create account', directory, 201, async form => {
      await form.locator('[name=username]').fill(username);
      await form.locator('[name=email]').fill(username + '@example.invalid');
    });
    const path = directory + '/' + created.id;
    await execute('Initialize password', path + '/credential/initialize', 204, async form => {
      try {
        await form.locator('[name=password]').fill(password!);
        await form.locator('[name=repeat]').fill(password!);
      } catch { throw new Error('Unable to enter disposable credential'); }
    });
    await execute('Activate', path + '/activate', 200);
    await expect(root.getByRole('definition').filter({ hasText: /^ACTIVE$/ })).toBeVisible();
    return created.id as number;
  }
  const user = await accountSetup('id-company');
  const path = directory + '/' + user;
  await button('Employee link').click();
  await execute('Link employee', path + '/employee/link', 204, form => form.locator('[name=employeeId]').fill(employee));
  await expect(root.getByText('Employee ID ' + employee, { exact: true })).toBeVisible();
  await execute('Unlink employee', path + '/employee/unlink', 204);
  await expect(root.getByText('Employee ID —')).toBeVisible();
  await execute('Suspend', path + '/suspend', 200);
  await execute('Reactivate', path + '/reactivate', 200);
  await button('Company grants').click();
  const direct = await execute('Assign finite grant', path + '/role-grants', 201, async form => {
    await form.locator('[name=roleId]').selectOption(String(held.roleId));
    await form.locator('[name=validTo]').fill(expiry);
  });
  expect(direct).toMatchObject({ grantedBy: actor.userId, userId: user, scopeType: 'GLOBAL', validTo: expiry + ':00Z' });
  const login = await page.request.post(identityPath + '/auth/login', { data: { username: 'id-company', password } });
  expect(login.status()).toBe(200);
  const token = (await login.json()).accessToken;
  const check = () => page.request.get(identityPath + directory + scope, { headers: { Authorization: 'Bearer ' + token } });
  expect((await check()).status()).toBe(200);
  await execute('Revoke', path + '/role-grants/' + direct.id + '/revoke', 204);
  expect((await check()).status()).toBe(403);
  const other = await accountSetup('id-platform');
  await tab('Groups').click();
  const group = await execute('Create group', '/platform/groups', 201, async form => {
    await form.locator('[name=code]').fill('ID_TEST_GROUP');
    await form.locator('[name=displayName]').fill('Identity test group');
  });
  const groupPath = '/platform/groups/' + group.id;
  await button('Memberships').click();
  const memberDirectory = responseFor(page, '/identity/users', 'GET');
  const membership = await execute('Add member', groupPath + '/memberships', 201, async form => {
    const response = await memberDirectory;
    expect(response.status()).toBe(200);
    const query = new URL(response.url()).searchParams;
    expect(query.get('companyId')).toBe(String(actor.companyId));
    expect(query.get('userStatusCode')).toBe('ACTIVE');
    expect(query.get('userTypeCode')).toBe('HUMAN');
    await form.locator('[name=userId]').selectOption(String(user));
    await expect(form.getByRole('checkbox')).toHaveAccessibleName(/id-company/);
  });
  expect(membership).toMatchObject({ active: true, userId: user, grantedBy: actor.userId });
  await button('Company group grants').click();
  const roleDirectory = responseFor(page, '/identity/roles', 'GET');
  const grant = await execute('Assign finite grant', groupPath + '/role-grants', 201, async form => {
    const response = await roleDirectory;
    expect(response.status()).toBe(200);
    expect(new URL(response.url()).searchParams.get('companyId')).toBe(String(actor.companyId));
    await form.locator('[name=roleId]').selectOption(String(held.roleId));
    await form.locator('[name=validTo]').fill(expiry);
  });
  expect(grant.grantedBy).toBe(actor.userId);
  expect((await check()).status()).toBe(200);
  await execute('Revoke', groupPath + '/role-grants/' + grant.id + '/revoke', 204);
  expect((await check()).status()).toBe(403);
  await button('Memberships').click();
  await execute('Revoke', groupPath + '/memberships/' + membership.id + '/revoke', 204);
  const platformCatalog = responseFor(page, '/platform/permissions', 'GET');
  await tab('Permissions').click();
  await view('platformPermissions');
  const admittedCatalog = await platformCatalog;
  expect(admittedCatalog.status()).toBe(200);
  await expect(root.getByText('platform-role.read', { exact: true }).first()).toBeVisible();
  await expect(root.getByRole('button', { name: /Associate permission|Remove permission|Create role/ })).toHaveCount(0);
  await tab('Roles').click();
  await view('platformRoles');
  const role = await execute('Create role', '/platform/roles', 201, async form => {
    await form.locator('[name=code]').fill('ID_ROLE_TEST');
    await form.locator('[name=displayName]').fill('Identity test role');
    await form.locator('[name=kind]').selectOption('platform');
  });
  const rolePath = '/platform/roles/' + role.id;
  await button('Available permissions').click();
  const item = root.locator('li').filter({ has: page.getByText('platform-role.read', { exact: true }) }).last();
  const permission = await item.locator('dd').first().innerText();
  await execute('Associate permission', rolePath + '/permissions/' + permission + '/associate', 204, undefined,
    item.getByRole('button', { name: 'Associate permission' }));
  await tab('Users').click();
  await view('platformAccounts');
  const platformDirectory = page.waitForResponse(response => response.request().method() === 'GET' &&
    new URL(response.url()).pathname.endsWith('/v1/identity/users') &&
    new URL(response.url()).searchParams.get('usernamePrefix') === 'id-platform');
  await root.getByRole('searchbox', { name: 'Username prefix' }).fill('id-platform');
  const pickedDirectory = await platformDirectory;
  expect(pickedDirectory.status()).toBe(200);
  expect(new URL(pickedDirectory.url()).searchParams.get('companyId')).toBe(String(actor.companyId));
  await root.locator('[name=userId]').selectOption(String(other));
  await button('Open').click();
  const collection = directory + '/' + other + '/platform-role-grants';
  const durable = await execute('Grant permanent platform access', collection, 201,
    form => form.locator('[name=roleId]').selectOption(String(role.id)));
  expect(durable).toMatchObject({ userId: other, roleId: role.id, validTo: null });
  await execute('Revoke platform grant', collection + '/' + durable.id + '/revoke', 204);
  await tab('Roles').click();
  await view('platformRoles');
  await button(/ID_ROLE_TEST/).click();
  await button('Assigned permissions').click();
  await execute('Remove permission', rolePath + '/permissions/' + permission + '/remove', 204);
  await execute('Retire', rolePath + '/retire', 200);
  await tab('Security History').click();
  await view('lifecycle');
  await expect(root.locator('dd').filter({ hasText: /^ACTIVE$/ }).first()).toBeVisible();
  const historyPermission = responseFor(page, '/me/permissions', 'GET');
  await button('Refresh access and records').click();
  const currentAdmission = await historyPermission;
  expect(currentAdmission.status()).toBe(200);
  expect(new URL(currentAdmission.url()).searchParams.get('companyId')).toBe(String(actor.companyId));
  expect((await currentAdmission.json()).companyId).toBe(actor.companyId);
  const historyBearer = (await currentAdmission.request().allHeaders()).authorization;
  expect(Boolean(historyBearer?.startsWith('Bearer '))).toBe(true);
  const foreignCompany = String(actor.companyId + 10000);
  for (const endpoint of ['/me/permissions', '/identity/security-history/account-lifecycle']) {
    const denial = await page.request.get(identityPath + endpoint + '?companyId=' + foreignCompany, {
      headers: { Authorization: historyBearer! },
    });
    expect(denial.status(), endpoint).toBe(403);
    const body = await denial.json();
    expect(Array.isArray(body)).toBe(false);
    expect(body).not.toHaveProperty('permissionCodes');
    expect(body).not.toHaveProperty('items');
  }
  await expect(root.getByText('Current company ID: ' + actor.companyId, { exact: true })).toBeVisible();
  await expect(root.locator('dd').filter({ hasText: /^ACTIVE$/ }).first()).toBeVisible();
  await expect(root.locator('input[name=companyId], input[name=company]')).toHaveCount(0);
});

test('Shared party appointment, maintenance and same-session revocation @p10605', async ({ page, browser, baseURL }) => {
  const password = process.env.HYFLO_PARTY_PASSWORD;
  if (!password) throw new Error('Use the disposable Party runner');
  const root = '/platform/parties';
  const reason = 'Synthetic Party verification';
  await page.goto('/management');
  const profile = responseFor(page, '/me/profile', 'GET');
  await signIn(page, smokePassword());
  const actor = await profile;
  const { companyId, userId } = await actor.json();
  const admin = (await actor.request().allHeaders()).authorization;
  const scope = '?companyId=' + companyId;
  async function call(path: string, status: number, data?: object, auth = admin) {
    const response = await page.request.fetch(identityPath + path, {
      headers: { Authorization: auth }, method: data ? 'POST' : 'GET', data,
    });
    expect(response.status(), path).toBe(status);
    if (status < 300 && status !== 204) return response.json();
  }
  const docs = await (await page.request.get('/hyflo/api/api-docs', { headers: { Authorization: admin } })).json();
  for (const [path, method, status, request, response] of [
    [root, 'post', '201', 'PartyCreate', 'PartyRecord'],
    [root + '/{partyId}/status', 'post', '200', 'PartyStatusChange', 'PartyRecord'],
    [root + '/{partyId}/addresses/{addressId}', 'put', '200', 'AddressChange', 'AddressRecord'],
    [root + '/{partyId}/contact-points/{contactId}', 'put', '200', 'ContactChange', 'ContactRecord'],
    [root + '/{partyId}/role-assignments/{assignmentId}/end', 'post', '200', 'RoleAssignmentEnd', 'RoleAssignmentRecord'],
    ['/identity/users/{userId}/platform-role-grants/party-manager-initialize', 'post', '201',
      'AssignPlatformRoleGrantRequest', 'PlatformRoleGrantResponse'],
  ]) {
    const operation = docs.paths['/v1' + path][method];
    expect(operation.requestBody.content['application/json'].schema.$ref).toBe('#/components/schemas/' + request);
    expect(JSON.stringify(operation.responses[status].content)).toContain('#/components/schemas/' + response + '"');
  }
  await call(root, 403);
  async function prepare(username: string) {
    const user = await call('/identity/users' + scope, 201, { username, email: username + '@example.invalid', userTypeCode: 'HUMAN', reason });
    const base = '/identity/users/' + user.id;
    await call(base + '/credential/initialize' + scope, 204, { password, reason });
    await call(base + '/activate' + scope, 200, { reason });
    return base;
  }
  const manager = await prepare('party-manager');
  const reader = await prepare('party-reader');
  const catalog = await call('/platform/permissions', 200);
  async function role(code: string, permissions: string[]) {
    const created = await call('/platform/roles', 201, { code, displayName: code, platformRole: true, reason });
    for (const key of permissions) {
      const permission = catalog.find((p: { code: string }) => p.code === key);
      expect(permission).toMatchObject({ supported: true, platformPermission: true });
      await call('/platform/roles/' + created.id + '/permissions/' + permission.id + '/associate', 204, { reason });
    }
    return created.id;
  }
  const bundle = await role('P10605_MANAGER', ['platform-party.read', 'platform-party.manage']);
  const readRole = await role('P10605_READER', ['platform-party.read']);
  const assign = await role('P10605_DELEGATE', ['platform-user-role-grant.assign']);
  const held = await call('/identity/users/' + userId + '/role-grants' + scope, 200);
  const companyRole = held.find((r: { roleCode: string }) => r.roleCode === 'IDENTITY_ADMIN');
  await call(reader + '/role-grants' + scope, 201, { roleId: companyRole.roleId, reason,
    validTo: new Date(Date.now() + 3600000).toISOString().slice(0, 19) + 'Z' });
  const login = await page.request.post(identityPath + '/auth/login', { data: { username: 'party-reader', password } });
  expect(login.status()).toBe(200);
  const readerAuth = 'Bearer ' + (await login.json()).accessToken;
  await call(root, 403, undefined, readerAuth);
  const button = (target: Page, name: string) => target.getByRole('button', { name, exact: true });
  await button(page, 'First manager appointments').click();
  await button(page, 'First shared party manager').click();
  const appointment = page.getByRole('form', { name: 'First manager appointments' });
  await chooseNamedAccount(page, manager.split('/').at(-1)!);
  await appointment.getByLabel('Prepared role').selectOption(String(bundle));
  await appointment.getByRole('checkbox', { name: /party-manager.*P10605_MANAGER/ }).check();
  await appointment.getByLabel('Reason').fill(reason);
  const appointed = responseFor(page, manager + '/platform-role-grants/party-manager-initialize');
  await button(page, 'Submit').click();
  const response = await appointed;
  expect(response.status()).toBe(201);
  const grant = await response.json();
  expect(grant).toMatchObject({ roleId: bundle, validTo: null, revokedAt: null });
  await expect(page.getByText('Server confirmed the action.', { exact: false })).toBeVisible();
  const delegation = await call(manager + '/platform-role-grants', 201, { roleId: assign, reason });
  const context = await browser.newContext({ baseURL });
  try {
    const target = await context.newPage();
    await target.goto('/management/parties');
    await target.getByLabel('Username').fill('party-manager');
    try { await target.getByLabel('Password', { exact: true }).fill(password); }
    catch { throw new Error('Could not enter the disposable manager credential'); }
    const admitted = responseFor(target, root, 'GET');
    await button(target, 'Sign in').click();
    const list = await admitted;
    expect(list.status()).toBe(200);
    const bearer = (await list.request().allHeaders()).authorization;
    await call(reader + '/platform-role-grants', 201, { roleId: readRole, reason }, bearer);
    await call(manager + '/platform-role-grants/' + delegation.id + '/revoke', 204, { reason });
    await call(root, 200, undefined, readerAuth);
    const click = (name: string) => button(target, name).click();
    const tabs = target.getByRole('tablist', { name: 'External counterparties' });
    const detail = target.locator('.management-inspector');
    const childPanel = (name: string) => detail.getByRole('region', { name, exact: true });
    await expect(tabs.getByRole('tab')).toHaveText(['Parties', 'Contacts', 'Roles']);
    const form = target.locator('form.org-command');
    const fill = (name: string, value: string) => form.locator('[name=' + name + ']').fill(value);
    const choose = (name: string, label: string) => form.locator('[name=' + name + ']').selectOption({ label });
    async function save(path: string, status: number, method = 'POST') {
      await fill('reason', reason);
      await form.getByLabel('Confirm this change').check();
      const result = responseFor(target, path, method);
      await click('Submit');
      const response = await result;
      expect(response.status(), path).toBe(status);
      if (status === 409) {
        await expect(form.getByRole('alert')).toBeVisible();
        await click('Cancel');
        return;
      }
      await expect(form).toHaveCount(0);
      await expect(target.getByText('Server confirmed the action.')).toBeVisible();
      return response.json();
    }
    await click('Create');
    await fill('code', 'P10605_SAMPLE');
    await fill('legalName', 'Synthetic works');
    await choose('partyTypeId', 'Test industry · P10605_TYPE');
    await choose('partyStatusId', 'New record · P10605_NEW');
    await choose('countryId', 'Test country · XQP');
    const created = await save(root, 201);
    const row = root + '/' + created.id;
    await expect(target.getByRole('heading', { name: /Synthetic works/ })).toBeVisible();
    await call(root, 403, { code: 'P10605_DENIED', legalName: 'Synthetic', reason,
      partyTypeId: created.partyTypeId, partyStatusId: created.partyStatusId }, readerAuth);
    await click('Amend');
    await fill('legalName', 'Revised works');
    await save(row, 200, 'PUT');
    await expect(target.getByRole('heading', { name: /Revised works/ })).toBeVisible();
    await click('Change status');
    await choose('partyStatusId', 'Reviewed · P10605_CHECK');
    await save(row + '/status', 200);
    await expect(target.locator('.org-detail')).toContainText('Reviewed');
    for (const [tab, section, key, before, after] of [
      ['Addresses', 'addresses', 'address', 'Test street', 'Updated street'],
      ['Contacts', 'contact-points', 'value', 'Test desk', 'Updated desk'],
    ]) {

      if (tab === 'Addresses') await click(tab);
      else await tabs.getByRole('tab', { name: tab, exact: true }).click();
      const panel = childPanel(tab);
      await expect(detail.getByRole('heading', { name: /P10605_SAMPLE · Revised works/ })).toBeVisible();
      await panel.getByRole('button', { name: 'Create', exact: true }).click();
      if (key === 'address') {
        await choose('countryId', 'Test country · XQP');
        await choose('localityId', 'Test town · P10605_TOWN');
        await fill('postalCode', '00123');
      } else await fill('contactTypeCode', 'DESK');
      await fill(key, before);
      const child = await save(row + '/' + section, 201);
      await expect(panel.locator('.org-records')).toContainText(before);
      await panel.getByRole('button', { name: 'Amend', exact: true }).click();
      await fill(key, after);
      await save(row + '/' + section + '/' + child.id, 200, 'PUT');
      await expect(panel.locator('.org-records')).toContainText(after);
    }
    await tabs.getByRole('tab', { name: 'Roles', exact: true }).click();
    const history = childPanel('Role history');
    const dates = [1, 3, 6].map(days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10));
    const roles = row + '/role-assignments';
    for (const status of [201, 409]) {
      await click('Create');
      await choose('partyRoleId', 'Test buyer · P10605_BUY');
      await fill('validFrom', dates[0]);
      await fill('validTo', dates[2]);
      const interval = await save(roles, status);
      if (status === 201) {
        await click('Shorten interval');
        await fill('validTo', dates[1]);
        await save(roles + '/' + interval.id + '/end', 200);
      }
    }
    await expect(history.locator('.org-records')).toContainText(dates[1]);
    await expect(target.getByRole('button', { name: /delete/i })).toHaveCount(0);
    await call(manager + '/platform-role-grants/' + grant.id + '/revoke', 204, { reason });
    await call(row, 403, undefined, bearer);
    const revoked = responseFor(target, root, 'GET');
    await click('Refresh access and records');
    expect((await revoked).status()).toBe(403);
    await expect(target.getByText('This data is unavailable to your account.')).toBeVisible();
    await expect(target.getByText(/Revised works|Test buyer/)).toHaveCount(0);
  } finally {
    await context.close();
  }
});


test('Core facility management with independent grants and recorded map readback @p10606', async ({ page, browser, baseURL }) => {
  const password = process.env.HYFLO_FACILITY_PASSWORD;
  if (!password) throw new Error('Use the isolated Facility runner');
  const root = '/facilities';
  const reason = 'Synthetic Facility verification';
  await page.goto('/management');
  const profile = responseFor(page, '/me/profile', 'GET');
  await signIn(page, smokePassword());
  const actor = await profile;
  const { companyId, userId } = await actor.json();
  const admin = (await actor.request().allHeaders()).authorization;
  const scope = '?companyId=' + companyId;
  const scoped = (path: string) => path + scope;
  async function call(path: string, status: number, data?: object, auth = admin, method = data ? 'POST' : 'GET') {
    const response = await page.request.fetch(identityPath + path, { headers: { Authorization: auth }, method, data });
    expect(response.status(), path).toBe(status);
    if (status < 300 && status !== 204) return response.json();
  }
  const docs = await (await page.request.get('/hyflo/api/api-docs', { headers: { Authorization: admin } })).json();
  expect(JSON.stringify(docs.paths['/v1/facilities'].get.responses['200'])).toContain('FacilityPage');
  for (const [path, method, status, request, response] of [
    [root, 'post', '201', 'FacilityCreate', 'CommandResult'],
    [root + '/{facilityId}/profile', 'put', '200', 'FacilityProfile', 'CommandResult'],
    [root + '/{facilityId}/ownership', 'put', '200', 'FacilityOwnership', 'CommandResult'],
    [root + '/{facilityId}/status', 'put', '200', 'FacilityStatus', 'CommandResult'],
    [root + '/{facilityId}/location', 'put', '200', 'FacilityLocation', 'CommandResult'],
    [root + '/{facilityId}/products/{associationId}/unlink', 'post', '200', 'FacilityUnlink', 'CommandResult'],
    [root + '/{facilityId}/connections', 'post', '201', 'FacilityConnectionLink', 'ConnectionCommandResult'],
    [root + '/{facilityId}/connections/{connectionId}/unlink', 'post', '200', 'FacilityUnlink', 'ConnectionCommandResult'],
    ['/identity/users/{userId}/role-grants/facility-manager-initialize', 'post', '201', 'InitializeFacilityManagerRequest', 'FacilityManagerAppointmentResponse'],
  ]) {
    const operation = docs.paths['/v1' + path][method];
    expect(operation.requestBody.content['application/json'].schema.$ref).toBe('#/components/schemas/' + request);
    expect(JSON.stringify(operation.responses[status].content)).toContain('#/components/schemas/' + response + '"');
  }
  expect(JSON.stringify(docs.paths['/v1/facilities/{facilityId}/connections'].get.responses['200'])).toContain('ConnectionPage');
  expect(JSON.stringify(docs.paths['/v1/facilities/{facilityId}/children'].get.responses['200'])).toContain('ChildPage');
  expect(docs.paths['/v1/facilities/{facilityId}/parent'].put.requestBody.content['application/json'].schema.$ref).toBe('#/components/schemas/FacilityParent');
  expect(docs.components.schemas.FacilityParent.properties).toHaveProperty('expectedCurrentParentId');
  await call(scoped(root), 403);
  async function prepare(username: string) {
    const user = await call(scoped('/identity/users'), 201, { username, email: username + '@example.invalid', userTypeCode: 'HUMAN', reason });
    const base = '/identity/users/' + user.id;
    await call(scoped(base + '/credential/initialize'), 204, { password, reason });
    await call(scoped(base + '/activate'), 200, { reason });
    return base;
  }
  const manager = await prepare('facility-manager');
  const reader = await prepare('facility-reader');
  const writer = await prepare('facility-writer');
  const catalog = await call('/platform/permissions', 200);
  async function role(code: string, key: string) {
    const created = await call('/platform/roles', 201, { code, displayName: code, platformRole: false, reason });
    const permission = catalog.find((p: { code: string }) => p.code === key);
    expect(permission).toMatchObject({ supported: true, platformPermission: false });
    await call('/platform/roles/' + created.id + '/permissions/' + permission.id + '/associate', 204, { reason });
    return created.id;
  }
  const readRole = await role('P10606_READ', 'facility.read');
  const manageRole = await role('P10606_MANAGE', 'facility.manage');
  const held = await call(scoped('/identity/users/' + userId + '/role-grants'), 200);
  const identity = held.find((g: { roleCode: string }) => g.roleCode === 'IDENTITY_ADMIN');
  expect(identity).toBeDefined();
  const expiry = new Date(Date.now() + 3600000).toISOString().slice(0, 19) + 'Z';
  const end = new Date(Date.now() + 1800000).toISOString().slice(0, 19) + 'Z';
  const button = (target: Page, name: string) => target.getByRole('button', { name, exact: true });
  await button(page, 'First manager appointments').click();
  await button(page, 'First facility manager').click();
  const appointment = page.getByRole('form', { name: 'First manager appointments' });
  await chooseNamedAccount(page, manager.split('/').at(-1)!);
  await appointment.getByLabel('Prepared read role').selectOption(String(readRole));
  await appointment.getByLabel('Prepared manage role').selectOption(String(manageRole));
  await appointment.getByRole('checkbox', { name: /facility-manager.*P10606_READ.*P10606_MANAGE/ }).check();
  await appointment.getByLabel('Reason').fill(reason);
  const appointed = responseFor(page, manager + '/role-grants/facility-manager-initialize');
  await button(page, 'Submit').click();
  const response = await appointed;
  expect(response.status()).toBe(201);
  const grants = await response.json();
  expect(grants.readGrant).toMatchObject({ roleId: readRole, companyId, scopeType: 'GLOBAL', validTo: null, revokedAt: null });
  expect(grants.manageGrant).toMatchObject({ roleId: manageRole, companyId, scopeType: 'GLOBAL', validTo: null, revokedAt: null });
  expect(grants.readGrant.id).not.toBe(grants.manageGrant.id);
  await expect(page.getByText('Server confirmed the action.', { exact: false })).toBeVisible();

  const temporary = await call(scoped(manager + '/role-grants'), 201, { roleId: identity.roleId, validTo: expiry, reason });
  const context = await browser.newContext({ baseURL });
  try {
    const target = await context.newPage();
    await target.goto('/network/facilities');
    await target.getByLabel('Username').fill('facility-manager');
    try { await target.getByLabel('Password', { exact: true }).fill(password); }
    catch { throw new Error('Could not enter the disposable manager credential'); }
    const admitted = responseFor(target, root, 'GET');
    await button(target, 'Sign in').click();
    const list = await admitted;
    expect(list.status()).toBe(200);
    const bearer = (await list.request().allHeaders()).authorization;
    await openOwnerPath(target,'/profile');
    await verifyLiveRegister(target,'Facilities','/facilities',companyId);

    async function login(username: string) {
      const result = await page.request.post(identityPath + '/auth/login', { data: { username, password } });
      expect(result.status()).toBe(200);
      return 'Bearer ' + (await result.json()).accessToken;
    }
    const readerAuth = await login('facility-reader');
    const writerAuth = await login('facility-writer');
    await call(scoped(root), 403, undefined, readerAuth);
    const readerGrant = await call(scoped(reader + '/role-grants'), 201, { roleId: readRole, validTo: end, reason }, bearer);
    await call(scoped(writer + '/role-grants'), 201, { roleId: manageRole, validTo: end, reason }, bearer);
    await call(scoped(manager + '/role-grants/' + temporary.id + '/revoke'), 204, { reason });
    await call(scoped(root), 200, undefined, readerAuth);
    await call(scoped(root), 403, undefined, writerAuth);
    const referenceLabels = new Map<string, string>();
    async function lookup(kind: string, code: string) {
      const rows = await call(scoped(root + '/lookups/' + kind), 200, undefined, bearer);
      const row = rows.items.find((item: { code: string }) => item.code === code);
      expect(row, kind + ':' + code).toBeDefined();
      referenceLabels.set(kind + ":" + String(row.id), row.label);
      return String(row.id);
    }
    const type = await lookup('facility-types', 'STATION');
    const terminal = await lookup('facility-types', 'TERMINAL');
    const status = await lookup('asset-statuses', 'R07_IN_SERVICE');
    const reviewed = await lookup('asset-statuses', 'P10606_REVIEWED');
    const unit = await lookup('owners', 'P106_LIVE_UNIT');
    const product = await lookup('products', 'P10606_PRODUCT');
    const supplier = await lookup('parties', 'P10605_SAMPLE');
    const partyRole = await lookup('party-roles', 'P10605_BUY');
    const records = await call(scoped(root) + '&search=R07_', 200, undefined, bearer);
    const station = records.items.find((item: { code: string }) => item.code === 'R07_STATION');
    const outlet = records.items.find((item: { code: string }) => item.code === 'R07_OUTLET');
    expect(station).toBeDefined(); expect(outlet).toBeDefined();
    const stationPath = root + '/' + station.facilityId;
    const stationBefore = await call(scoped(stationPath), 200, undefined, bearer);
    expect(stationBefore.locationId).not.toBeNull();
    const inspector = target.locator('.facility-management-embedded');
    const main=target.getByRole('main');
    const click=async(name:string)=>{
      if(['Correct ownership','Change status','Change parent facility'].includes(name))name='Amend';
      if(name==='Products'||name==='External counterparties'){await inspector.locator('[data-fac-section="'+(name==='Products'?'products':'parties')+'"]').getByRole('button',{expanded:false}).click();return;}
      if(name==='New facility'){await openOwnerPath(target,'/network/facilities/new');return;}
      if(name==='All facilities'){await openOwnerPath(target,'/network/facilities');return;}
      await main.getByRole('button',{name,exact:true}).click();
    };
    await openOwnerPath(target,'/management/facility-classifications');
    const types=main.getByRole('region',{name:'Types',exact:true});
    const lookupPage = await call(scoped(root + '/lookups/facility-types'), 200, undefined, bearer);
    const stationType = lookupPage.items.find((item: { id: string }) => String(item.id) === type);
    expect(stationType).toMatchObject({ code: 'STATION' });
    await expect(types.locator('.org-records')).toContainText(stationType.label);
    await expect(types.getByRole('button', { name: /create|amend|unlink/i })).toHaveCount(0);
    const categories = main.getByRole('region', { name: 'Categories', exact: true });
    await expect(categories.getByText(/Categories represented by active types/)).toBeVisible();
    const categoryIds = new Set<string>(lookupPage.items.filter((item: { categoryId: string | null }) => item.categoryId).map((item: { categoryId: string }) => item.categoryId));
    await expect(categories.locator('.org-records li')).toHaveCount(categoryIds.size);
    await openOwnerPath(target,'/network/facilities');
    const form = target.locator('form.org-command');
    const fill = (name: string, value: string) => form.locator('[name=' + name + ']').fill(value);
    const choose = (name: string, value: string) => chooseOwnerField(target,form.locator('[name=' + name + ']'),value);
    async function save(path: string, status = 200, method = 'PUT') {
      await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
      await fill('reason', reason);
      await expect(form.getByRole('checkbox')).toHaveCount(0);
      const result = responseFor(target, path, method);
      await click('Submit');
      const reply = await result;
      expect(reply.status(), path).toBe(status);
      await expect(form).toHaveCount(0);
      const ack=await reply.json();
      if(path===root)await expect(target).toHaveURL(new RegExp('/network/assets/facility%3A'+ack.facilityId+'$'));
      else await expect(inspector.getByText('Server confirmed the action.',{exact:true})).toBeVisible();
      return ack;
    }
    const select=async(code:string,label:string)=>{
      await main.getByRole('combobox',{name:'Search',exact:true}).fill(code);
      await main.getByRole('link',{name:code,exact:true}).click();
      await expect(main.getByRole('heading',{name:label,level:1,exact:true})).toBeVisible();
    };
    await click('New facility');
    await fill('code', 'P10606_SAMPLE');
    await fill('name', 'Synthetic isolated facility');
    await fill('nominalCapacity', '123.456');
    await choose('ownerOrganizationUnitId', String(companyId));
    await choose('facilityTypeId', type);
    await choose('assetStatusId', status);
    await choose('supplierPartyId', supplier);
    const created = await save(root, 201, 'POST');
    const row = root + '/' + created.facilityId;
    await expect(target.getByRole('heading', { name: /Synthetic isolated facility/ })).toBeVisible();
    const forbiddenCreate = { code: 'P10606_DENIED', name: 'Denied', ownerOrganizationUnitId: String(companyId),
      facilityTypeId: type, assetStatusId: status, reason };
    await call(scoped(root), 403, forbiddenCreate, readerAuth);
    await click('Amend');
    await expect(inspector.locator('[data-fac-section=summary] form')).toBeVisible();
    await fill('name', 'Revised isolated facility');
    await choose('facilityTypeId', terminal);
    await save(row + '/profile');
    await click('Correct ownership');
    await choose('ownerOrganizationUnitId', unit);
    await save(row + '/ownership');
    await click('Change status');
    await choose('assetStatusId', reviewed);
    await save(row + '/status');
    await click('Change parent facility');
    await choose('parentFacilityId', outlet.facilityId);
    await save(row + '/parent');
    await click('Change location');
    await choose('mode', 'ASSIGN');
    await choose('sourceFacilityId', station.facilityId);
    await save(row + '/location');
    const assigned = await call(scoped(row), 200, undefined, bearer);
    expect(assigned.locationId).toBe(stationBefore.locationId);
    expect(assigned).toMatchObject({ ownerOrganizationUnitId: unit, assetStatus: { id: reviewed }, parentFacilityId: outlet.facilityId });
    await click('Change location');
    await fill('latitudeDeg', '35.125');
    await fill('longitudeDeg', '3.125');
    await fill('nameEn', 'Replacement point');
    await save(row + '/location');
    const replaced = await call(scoped(row), 200, undefined, bearer);
    expect(replaced.locationId).not.toBe(assigned.locationId);
    expect(replaced.location).toMatchObject({ latitudeDeg: 35.125, longitudeDeg: 3.125 });
    expect((await call(scoped(stationPath), 200, undefined, bearer)).location).toEqual(stationBefore.location);
    await call(scoped(row + '/location'), 409, { mode: 'CLEAR', expectedVersion: assigned.version, reason }, bearer, 'PUT');
    await click('Change location');
    await choose('mode', 'CLEAR');
    await save(row + '/location');
    expect((await call(scoped(row), 200, undefined, bearer)).locationId).toBeNull();
    await click('External counterparties');
    await click('Link counterparty');
    await choose('partyId', supplier);
    await choose('partyRoleId', partyRole);
    const association = await save(row + '/parties', 201, 'POST');
    const linkedParty = (await call(scoped(row + '/parties'), 200, undefined, bearer)).items.find((item: { associationId: string }) => item.associationId === association.associationId);
    expect(linkedParty.party).toMatchObject({ id: supplier, code: 'P10605_SAMPLE' });
    await expect(inspector.locator('[data-fac-section="parties"] [data-record="' + association.associationId + '"]')).toContainText(linkedParty.party.label);
    await click('Unlink');
    await save(row + '/parties/' + association.associationId + '/unlink', 200, 'POST');
    expect((await call(scoped(row), 200, undefined, bearer)).supplierPartyId).toBe(supplier);
    // W15-A: exercise the real HTTP contract with the independently admitted manager.
    async function verifyConnection(peerPath: string, peerId: string, sameType: boolean) {
      const origin = await call(scoped(row), 200, undefined, bearer);
      const peer = await call(scoped(peerPath), 200, undefined, bearer);
      expect(origin.facilityType.id === peer.facilityType.id).toBe(sameType);
      const link = { peerFacilityId: peerId, expectedVersion: origin.version, reason };
      await call(scoped(row + '/connections'), 403, link, readerAuth);
      await call(scoped(row + '/connections'), 409, { ...link, peerFacilityId: created.facilityId }, bearer);
      const ack = await call(scoped(row + '/connections'), 201, link, bearer);
      expect(ack).toMatchObject({ facilityId: created.facilityId, connectionVersion: '0' });
      expect(BigInt(ack.facilityVersion)).toBe(BigInt(origin.version) + 1n);
      const cursor = (BigInt(ack.connectionId) - 1n).toString();
      const pagePath = (path: string) => scoped(path + '/connections') + '&afterId=' + cursor;
      const forward = await call(pagePath(row), 200, undefined, readerAuth);
      const reverse = await call(pagePath(peerPath), 200, undefined, bearer);
      expect(forward.items).toContainEqual(expect.objectContaining({ connectionId: ack.connectionId,
        version: ack.connectionVersion, peer: expect.objectContaining({ facilityId: peerId }) }));
      expect(reverse.items).toContainEqual(expect.objectContaining({ connectionId: ack.connectionId,
        version: ack.connectionVersion, peer: expect.objectContaining({ facilityId: created.facilityId }) }));
      await call(scoped(row + '/connections'), 403, undefined, writerAuth);
      await call(scoped(peerPath + '/connections'), 409, { peerFacilityId: created.facilityId, expectedVersion: peer.version, reason }, bearer);
      await call(scoped(row + '/connections'), 409, link, bearer);
      const unlink = scoped(row + '/connections/' + ack.connectionId + '/unlink');
      await call(unlink, 409, { expectedVersion: (BigInt(ack.connectionVersion) + 1n).toString(), reason }, bearer);
      await call(unlink, 403, { expectedVersion: ack.connectionVersion, reason }, readerAuth);
      const removed = await call(unlink, 200, { expectedVersion: ack.connectionVersion, reason }, bearer);
      expect(removed).toMatchObject({ facilityId: created.facilityId, connectionId: ack.connectionId, connectionVersion: null });
      for (const path of [row, peerPath]) {
        const current = await call(pagePath(path), 200, undefined, bearer);
        expect(current.items.some((item: { connectionId: string }) => item.connectionId === ack.connectionId)).toBe(false);
        await call(scoped(path), 200, undefined, bearer);
      }
    }
    await verifyConnection(stationPath, station.facilityId, false);
    // W15-B: recorded composition, explicit transitions and independent grants.
    const outletPath = root + '/' + outlet.facilityId;
    const childCursor = (BigInt(created.facilityId) - 1n).toString();
    const childrenPath = (parentPath: string) => scoped(parentPath + '/children') + '&afterId=' + childCursor + '&limit=1';
    const childBefore = await call(scoped(row), 200, undefined, bearer);
    expect(childBefore.parentFacilityId).toBe(outlet.facilityId);
    const initialChildren = await call(childrenPath(outletPath), 200, undefined, readerAuth);
    expect(initialChildren.items).toEqual([expect.objectContaining({ facilityId: created.facilityId, version: childBefore.version })]);
    await call(childrenPath(outletPath), 403, undefined, writerAuth);
    const parentCommand = scoped(row + '/parent');
    const transfer = { parentFacilityId: station.facilityId, expectedCurrentParentId: outlet.facilityId,
      expectedVersion: childBefore.version, reason };
    await call(parentCommand, 403, transfer, readerAuth, 'PUT');
    await call(parentCommand, 409, { ...transfer, expectedCurrentParentId: '0' }, bearer, 'PUT');
    await call(parentCommand, 409, { ...transfer, parentFacilityId: created.facilityId }, bearer, 'PUT');
    const transferred = await call(parentCommand, 200, transfer, bearer, 'PUT');
    expect(transferred.facilityId).toBe(created.facilityId);
    expect(BigInt(transferred.version)).toBeGreaterThan(BigInt(childBefore.version));
    expect(await call(scoped(row), 200, undefined, bearer)).toMatchObject({ parentFacilityId: station.facilityId, version: transferred.version });
    expect((await call(childrenPath(stationPath), 200, undefined, readerAuth)).items).toEqual([
      expect.objectContaining({ facilityId: created.facilityId, version: transferred.version })]);
    expect((await call(childrenPath(outletPath), 200, undefined, bearer)).items).toEqual([]);
    const detach = { parentFacilityId: null, expectedCurrentParentId: station.facilityId, expectedVersion: transferred.version, reason };
    await call(parentCommand, 409, { ...detach, expectedVersion: childBefore.version }, bearer, 'PUT');
    await call(parentCommand, 403, detach, readerAuth, 'PUT');
    const detached = await call(parentCommand, 200, detach, bearer, 'PUT');
    expect(await call(scoped(row), 200, undefined, bearer)).toMatchObject({ facilityId: created.facilityId, parentFacilityId: null, version: detached.version });
    expect((await call(childrenPath(stationPath), 200, undefined, bearer)).items).toEqual([]);
    // Restore the original fixture relationship for the remaining existing scenario.
    const restored = await call(parentCommand, 200, { parentFacilityId: outlet.facilityId,
      expectedCurrentParentId: '0', expectedVersion: detached.version, reason }, bearer, 'PUT');
    expect(await call(scoped(row), 200, undefined, bearer)).toMatchObject({ parentFacilityId: outlet.facilityId, version: restored.version });
    expect((await call(childrenPath(outletPath), 200, undefined, bearer)).items).toEqual([
      expect.objectContaining({ facilityId: created.facilityId, version: restored.version })]);
    await click('All facilities');
    await select('R07_STATION', station.name);
    await click('Amend');
    await fill('name', 'P10606 revised station');
    await choose('facilityTypeId', terminal);
    await save(stationPath + '/profile');
    await verifyConnection(stationPath, station.facilityId, true);
    await click('Change location');
    await fill('latitudeDeg', '34.125');
    await fill('longitudeDeg', '2.125');
    await save(stationPath + '/location');
    await click('Products');
    await click('Link product');
    await choose('productId', product);
    const linked = await save(stationPath + '/products', 201, 'POST');
    const linkedProduct = (await call(scoped(stationPath + '/products'), 200, undefined, bearer)).items.find((item: { associationId: string }) => item.associationId === linked.associationId);
    expect(linkedProduct.product).toMatchObject({ id: product, code: 'P10606_PRODUCT' });
    await expect(inspector.locator('[data-fac-section="products"] [data-record="' + linked.associationId + '"]')).toContainText(linkedProduct.product.label);
    async function companyMapFacilities() {
      const items = [];
      let cursor: string | null = null;
      do {
        const batch = await call('/network/map/facilities?language=en' + (cursor ? '&afterId=' + cursor : ''), 200);
        items.push(...batch.items);
        cursor = batch.nextAfterId;
      } while (cursor !== null);
      return items;
    }
    const map = await companyMapFacilities();
    expect(map.find((item: { assetId: string }) => item.assetId === 'facility:' + station.facilityId)).toMatchObject({
      label: 'P10606 revised station', facilityTypeCode: 'TERMINAL', productCodes: expect.arrayContaining(['P10606_PRODUCT']),
      location: { latitudeDeg: 34.125, longitudeDeg: 2.125 },
    });
    expect(map.find((item: { assetId: string }) => item.assetId === 'facility:' + created.facilityId)).toMatchObject({ label: 'Revised isolated facility', location: null });
    // The preceding GIS revocation case intentionally leaves IDENTITY_ADMIN map-only.
    // Restore its earlier synthetic network.read association through an independent
    // authorized catalog actor, not an SQL grant or a Facility authority shortcut.
    const catalogRole = await call('/platform/roles', 201, {
      code: 'P10606_NETWORK_CATALOG', displayName: 'Synthetic network catalog restoration', platformRole: true, reason,
    });
    for (const key of ['platform-role-permission.associate', 'platform-role-permission.remove']) {
      const permission = catalog.find((p: { code: string }) => p.code === key);
      expect(permission).toMatchObject({ supported: true, platformPermission: true });
      await call('/platform/roles/' + catalogRole.id + '/permissions/' + permission.id + '/associate', 204, { reason });
    }
    const catalogGrant = await call(writer + '/platform-role-grants', 201, { roleId: catalogRole.id, reason });
    const curator = await login('facility-writer');
    const network = catalog.find((p: { code: string }) => p.code === 'network.read');
    expect(network).toMatchObject({ supported: true, platformPermission: false });
    const permissionPath = '/platform/roles/' + identity.roleId + '/permissions/' + network.id;
    await call(permissionPath + '/associate', 204, { reason }, curator);
    try {
      await openPath(page, '/network/assets/facility:' + station.facilityId);
      // W15: exercise the admitted information-first workspace against the real API.
      await expect(page.getByRole('heading', { level: 1, name: 'P10606 revised station', exact: true })).toBeVisible();
      const facilityWorkspace = page.locator('.facility-workspace').filter({ has: page.locator('.asset-tabs') });
      const facilityTabs = facilityWorkspace.locator('.asset-tabs');
      await expect(facilityTabs.getByRole('link', { name: 'Information', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(facilityTabs.getByRole('link', { name: 'Composition', exact: true })).toBeVisible();
      const lifecycleGrid=facilityWorkspace.locator('[data-fac-section="lifecycle"] .fac-values');
      if (await lifecycleGrid.count()) {
        await expect(lifecycleGrid.locator(':scope > div')).toHaveCount(4);
        const columns=await lifecycleGrid.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
        expect(columns).toBe(4);
      }
      await expect(facilityTabs.getByRole('link', { name: 'Alarms', exact: true })).toBeVisible();
      await expect(facilityTabs.getByRole('button', { name: 'Telemetry', exact: true })).toBeDisabled();
      await call('/workspace/network/assets/facility:' + station.facilityId + '?language=en', 200);
      await call('/workspace/network/assets/facility:' + created.facilityId + '?language=en', 403);
      // A direct URL must not bypass operational admission or disclose owner content.
      await openPath(page, '/network/assets/facility:' + created.facilityId);
      await expect(page.getByRole('alert').filter({ hasText: 'This data is unavailable to your account.' })).toBeVisible();
      await expect(page.locator('.facility-management-embedded')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Revised isolated facility', exact: true })).toHaveCount(0);
    } finally {
      await call(permissionPath + '/remove', 204, { reason }, curator);
      await call(writer + '/platform-role-grants/' + catalogGrant.id + '/revoke', 204, { reason });
    }
    await inspector.locator('[data-fac-section="products"] [data-record="' + linked.associationId + '"]').getByRole('button', { name: 'Unlink', exact: true }).click();
    await save(stationPath + '/products/' + linked.associationId + '/unlink', 200, 'POST');
    await click('Record lifecycle dates');
    await fill('decommissioningDate', '2025-01-01');
    await fill('retirementDate', '2025-02-01');
    await save(stationPath + '/lifecycle');
    const retiredMap = await companyMapFacilities();
    expect(retiredMap.some((item: { assetId: string }) => item.assetId === 'facility:' + station.facilityId)).toBe(false);
    await expect(target.getByRole('button', { name: /delete/i })).toHaveCount(0);
    // The retired station is absent from the operational map but remains
    // independently readable by the engineering owner.
    const stationDetail=await call(scoped(stationPath),200,undefined,bearer);
    await verifyLiveRegisterDetail(target,'/network/facilities',stationDetail.code,stationDetail.name,
      '/network/assets/facility%3A'+station.facilityId,stationPath,companyId);
    const facilityReload=responseFor(target,root,'GET');
    await openPath(target,'/network/facilities');
    expect((await facilityReload).status()).toBe(200);
    await call(scoped(reader + '/role-grants/' + readerGrant.id + '/revoke'), 204, { reason });
    await call(scoped(row), 403, undefined, readerAuth);
    await call(scoped(manager + '/role-grants/' + grants.readGrant.id + '/revoke'), 204, { reason });
    await call(scoped(stationPath), 403, undefined, bearer);
    await openPath(target,'/profile');
    await openPath(target,'/network/assets/facility:'+station.facilityId);
    await expect(target.getByText('This data is unavailable to your account.').first()).toBeVisible();
    await expect(target.getByRole('heading', { name: /P10606 revised station/ })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('Core network management with independent grants and recorded map readback @p10607', async ({ page, browser, baseURL }) => {
  test.setTimeout(150000);
  const password = process.env.HYFLO_NETWORK_PASSWORD;
  if (!password) throw new Error('Use the isolated Network runner');
  const root = '/topology/systems';
  const reason = 'Synthetic Network verification';
  await page.goto('/management');
  const profile = responseFor(page, '/me/profile', 'GET');
  await signIn(page, smokePassword());
  const actor = await profile;
  const { companyId, userId } = await actor.json();
  const admin = (await actor.request().allHeaders()).authorization;
  const scope = '?companyId=' + companyId;
  const scoped = (path: string) => path + scope;
  async function call(path: string, status: number, data?: object, auth = admin, method = data ? 'POST' : 'GET') {
    const response = await page.request.fetch(identityPath + path, { headers: { Authorization: auth }, method, data });
    expect(response.status(), path).toBe(status);
    if (status < 300 && status !== 204) return response.json();
  }
  const docs = await (await page.request.get('/hyflo/api/api-docs', { headers: { Authorization: admin } })).json();
  expect(JSON.stringify(docs.paths['/v1/topology/systems'].get.responses['200'])).toContain('SystemPage');
  const systemPath = root + '/{systemId}';
  const segmentPath = systemPath + '/pipelines/{pipelineId}/segments/{segmentId}';
  for (const [path, method, status, request, response] of [
    [root, 'post', '201', 'SystemCreate', 'TopologyCommandResult'],
    [segmentPath + '/chainage', 'put', '200', 'SegmentChainage', 'TopologyCommandResult'],
    [segmentPath + '/coordinates/{coordinateId}', 'put', '200', 'CoordinateCorrection', 'TopologyCommandResult'],
    [systemPath + '/connections', 'post', '201', 'ConnectionCreate', 'TopologyCommandResult'],
    [systemPath + '/facilities/{associationId}/unlink', 'post', '200', 'VersionedReason', 'TopologyCommandResult'],
    ['/identity/users/{userId}/role-grants/network-manager-initialize', 'post', '201', 'InitializeNetworkManagerRequest', 'NetworkManagerAppointmentResponse'],
  ]) {
    const operation = docs.paths['/v1' + path][method];
    expect(operation.requestBody.content['application/json'].schema.$ref).toBe('#/components/schemas/' + request);
    expect(JSON.stringify(operation.responses[status].content)).toContain('#/components/schemas/' + response + '"');
  }
  await call(scoped(root), 403);
  async function prepare(username: string) {
    const user = await call(scoped('/identity/users'), 201, { username, email: username + '@example.invalid', userTypeCode: 'HUMAN', reason });
    const base = '/identity/users/' + user.id;
    await call(scoped(base + '/credential/initialize'), 204, { password, reason });
    await call(scoped(base + '/activate'), 200, { reason });
    return base;
  }
  const manager = await prepare('network-manager');
  const reader = await prepare('network-reader');
  const writer = await prepare('network-writer');
  const catalog = await call('/platform/permissions', 200);
  async function role(code: string, key: string) {
    const created = await call('/platform/roles', 201, { code, displayName: code, platformRole: false, reason });
    const permission = catalog.find((p: { code: string }) => p.code === key);
    expect(permission).toMatchObject({ supported: true, platformPermission: false });
    await call('/platform/roles/' + created.id + '/permissions/' + permission.id + '/associate', 204, { reason });
    return created.id;
  }
  const readRole = await role('P10607_READ', 'topology.read');
  const manageRole = await role('P10607_MANAGE', 'topology.manage');
  const held = await call(scoped('/identity/users/' + userId + '/role-grants'), 200);
  const identity = held.find((g: { roleCode: string }) => g.roleCode === 'IDENTITY_ADMIN');
  expect(identity).toBeDefined();
  const expiry = new Date(Date.now() + 3600000).toISOString().slice(0, 19) + 'Z';
  const end = new Date(Date.now() + 1800000).toISOString().slice(0, 19) + 'Z';
  const button = (target: Page, name: string) => target.getByRole('button', { name, exact: true });
  await button(page, 'First manager appointments').click();
  await button(page, 'First network manager').click();
  const appointment = page.getByRole('form', { name: 'First manager appointments' });
  await chooseNamedAccount(page, manager.split('/').at(-1)!);
  await appointment.getByLabel('Prepared read role').selectOption(String(readRole));
  await appointment.getByLabel('Prepared manage role').selectOption(String(manageRole));
  await appointment.getByRole('checkbox', { name: /network-manager.*P10607_READ.*P10607_MANAGE/ }).check();
  await appointment.getByLabel('Reason').fill(reason);
  const appointed = responseFor(page, manager + '/role-grants/network-manager-initialize');
  await button(page, 'Submit').click();
  const response = await appointed;
  expect(response.status()).toBe(201);
  const grants = await response.json();
  expect(grants.readGrant).toMatchObject({ roleId: readRole, companyId, scopeType: 'GLOBAL', validTo: null, revokedAt: null });
  expect(grants.manageGrant).toMatchObject({ roleId: manageRole, companyId, scopeType: 'GLOBAL', validTo: null, revokedAt: null });
  expect(grants.readGrant.id).not.toBe(grants.manageGrant.id);
  await expect(page.getByText('Server confirmed the action.', { exact: false })).toBeVisible();

  const temporary = await call(scoped(manager + '/role-grants'), 201, { roleId: identity.roleId, validTo: expiry, reason });
  const context = await browser.newContext({ baseURL });
  try {
    const target = await context.newPage();
    target.setDefaultTimeout(10000);
    await target.goto('/network/pipeline-systems');
    await target.getByLabel('Username').fill('network-manager');
    try { await target.getByLabel('Password', { exact: true }).fill(password); }
    catch { throw new Error('Could not enter the disposable manager credential'); }
    const admitted = responseFor(target, root, 'GET');
    await button(target, 'Sign in').click();
    const list = await admitted;
    expect(list.status()).toBe(200);
    const bearer = (await list.request().allHeaders()).authorization;
    await openOwnerPath(target,'/profile');
    await verifyLiveRegister(target,'Pipeline Systems','/topology/systems',companyId);
    await verifyLiveRegister(target,'Pipelines','/topology/pipelines',companyId);

    async function login(username: string) {
      const result = await page.request.post(identityPath + '/auth/login', { data: { username, password } });
      expect(result.status()).toBe(200);
      return 'Bearer ' + (await result.json()).accessToken;
    }
    const readerAuth = await login('network-reader');
    const writerAuth = await login('network-writer');
    await call(scoped(root), 403, undefined, readerAuth);
    const readerGrant = await call(scoped(reader + '/role-grants'), 201, { roleId: readRole, validTo: end, reason }, bearer);
    await call(scoped(writer + '/role-grants'), 201, { roleId: manageRole, validTo: end, reason }, bearer);
    await call(scoped(manager + '/role-grants/' + temporary.id + '/revoke'), 204, { reason });
    await call(scoped(root), 200, undefined, readerAuth);
    await call(scoped(root), 403, undefined, writerAuth);
    const referenceLabels = new Map<string, string>();
    async function lookup(kind: string, code: string) {
      const rows = await call(scoped('/topology/lookups/' + kind), 200, undefined, bearer);
      const row = rows.items.find((item: { code: string }) => item.code === code);
      expect(row, kind + ':' + code).toBeDefined();
      referenceLabels.set(kind + ":" + String(row.id), row.label);
      return String(row.id);
    }
    const owner = String(companyId), unit = await lookup('owners', 'P106_LIVE_UNIT');
    const type = await lookup('system-types', 'R07_TRANSPORT'), alternateType = await lookup('system-types', 'P10607_SYSTEM');
    const lineType = await lookup('pipeline-types', 'R07_GAS'), alternateLine = await lookup('pipeline-types', 'P10607_LINE');
    const status = await lookup('operational-statuses', 'R07_OPERATING'), reviewed = await lookup('operational-statuses', 'P10607_STATUS');
    const departure = await lookup('facilities', 'R07_OUTLET'), arrival = await lookup('facilities', 'R0745_FAC_1');
    const unlocated = await lookup('facilities', 'P10606_SAMPLE');
    const party = await lookup('parties', 'P10605_SAMPLE'), product = await lookup('products', 'P10606_PRODUCT');
    const link = await lookup('connection-types', 'R07_LINK'), flow = await lookup('flow-directions', 'R07_FORWARD');
    const directory=await call(scoped(root),200,undefined,bearer);
    const frozen=directory.items.find((row:{code:string})=>row.code==='R07_ALPHA');
    expect(frozen.revisionBlocked).toBe(true);
    await openOwnerPath(target,'/network/pipeline-systems/'+encodeURIComponent('pipeline-system:'+frozen.systemId));
    await expect(target.getByRole('note')).toContainText('Revision recorded');
    await expect(target.locator('.net-management [data-action]')).toHaveCount(0);
    await expect(target.locator('.asset-tabs').getByText('Nodes',{exact:true})).toHaveCount(0);
    await expect(target.locator('.asset-tabs').getByText('Connections',{exact:true})).toHaveCount(0);
    await call(scoped(root), 403, { code: 'P10607_DENIED', nameEn: 'Denied', pipelineSystemTypeId: type,
      ownerOrganizationUnitId: owner, operationalStatusId: status, reason }, readerAuth);
    const area = target.getByRole('main');
  const form = area.locator('form.org-command,form.pipeline-inline-editor');
  const systemRoute=(id:string,view='information')=>'/network/pipeline-systems/'+encodeURIComponent('pipeline-system:'+id)+'?view='+view;
  const pipeRoute=(id:string,tab='')=>'/network/pipelines/'+id+(tab?'/'+tab:'');
  let currentSystem='',currentPipe='',version='';
  const section=async(name:string)=>{
    if(name==='systems')return openOwnerPath(target,currentSystem?systemRoute(currentSystem):'/network/pipeline-systems');
    if(name==='pipelines')return openOwnerPath(target,systemRoute(currentSystem,'pipelines'));
    if(name==='segments'||name==='coordinates')return openOwnerPath(target,pipeRoute(currentPipe,'segments'));
    if(name==='suppliers')return openOwnerPath(target,pipeRoute(currentPipe,'suppliers'));
    if(name==='facilities')return openOwnerPath(target,systemRoute(currentSystem,'facilities'));
    if(name==='nodes'||name==='connections')return openOwnerPath(target,'/management/network-records?systemId='+currentSystem+'&section='+name);
  };
  const record=(id:string)=>area.locator('[data-record="'+id+'"]');
  const selectedRecord=(id:string)=>area.locator('[data-selected-record="'+id+'"]');
  const openRecord=async(id:string)=>{
    if(id===currentPipe)return openOwnerPath(target,pipeRoute(id));
    if(id===currentSystem||id==='1')return openOwnerPath(target,systemRoute(id));
    await record(id).getByRole('button').click();
  };
  const back=async(_level:number)=>{await openOwnerPath(target,systemRoute(currentSystem));};
  async function save(path:string,action:string,fields:Record<string,string>,id?:string,conflict=false):Promise<string>{
    const parts=path.split('/');
    const systemId=parts[3],pipeId=parts[5],segmentId=parts[7];
    const kind=parts[8]??parts[6]??parts[4]??'systems';
    let active=area;
    if(action==='create'&&(path==='/topology/systems'||kind==='pipelines')){
      await openOwnerPath(target,'/network/'+(kind==='pipelines'?'pipelines':'pipeline-systems')+'/new');
      if(kind==='pipelines')await record(systemId).getByRole('button').click();
    }else if(kind==='systems'||['profile','ownership','status','lifecycle','product'].includes(kind)&&!pipeId){
      await openOwnerPath(target,systemRoute(systemId));
      await area.locator('[data-action="'+(action==='lifecycle'?'lifecycle':'profile')+'"]').click();
    }else if(parts[4]==='pipelines'&&pipeId&&!['segments','suppliers','coordinates'].includes(parts[6]??'')){
      await openOwnerPath(target,pipeRoute(pipeId));
      const key=action==='technical'?'technical':action==='endpoints'?'endpoints':'summary';
      await area.locator('[data-section-edit="'+key+'"]').first().click();
    }else if(parts[4]==='pipelines'&&parts[6]==='segments'){
      await openOwnerPath(target,pipeRoute(pipeId,'segments'));
      if(segmentId&&kind!=='segments'){
        const selected=selectedRecord(segmentId);
        if(!(await selected.count()))await expect(selected).toBeVisible();
        if(kind==='coordinates'){
          active=selected.getByRole('region',{name:'Coordinates',exact:true});
          const toggle=active.getByRole('button',{expanded:false});
          if(await toggle.count())await toggle.click();
          if(id) {
            await expect(active.locator('.coordinate-inline-heading')).toBeVisible();
            for(let cursor=0;cursor<100&&!(await record(id).count());cursor++){
              const next=active.getByRole('button',{name:'Next page',exact:true});
              await expect(next).toBeEnabled();await next.click();
              await expect(active.locator('.coordinate-inline-heading')).toBeVisible();
            }
            await expect(record(id)).toBeVisible();
          }
          await (id?record(id):active).locator('[data-action="'+action+'"]').click();
        }else {
          const key=['profile','manager','status','endpoints'].includes(action)?'profile':action;
          await selected.locator('[data-action="'+key+'"]').click();
        }
      }else if(action==='create')await area.locator('[data-action=create]').first().click();
      else {
        const key=['profile','manager','status','endpoints'].includes(action)?'profile':action;
        await selectedRecord(segmentId).locator('[data-action="'+key+'"]').click();
      }
    }else {
      if(parts[4]==='pipelines'&&parts[6]==='suppliers')await openOwnerPath(target,pipeRoute(pipeId,'suppliers'));
      else await section(parts[4]);
      if(parts[4]==='facilities') {
        const register=area.locator('.system-facility-workspace .coordinate-inline-register');
        await expect(register.locator('.coordinate-inline-heading')).toBeVisible();
        const control=id?register.locator('[data-record="'+id+'"]'):register;
        await expect(control.locator('[data-action="'+action+'"]')).toBeEnabled();
        await control.locator('[data-action="'+action+'"]').click();
      } else {
        if(id&&!(await selectedRecord(id).count()))await record(id).getByRole('button').click();
        await area.locator('[data-action="'+action+'"]').click();
      }
    }
    const connectionCommand = parts[4] === 'connections';
    for(const [name,value] of Object.entries(fields)){
      const field=form.locator('[name="'+name+'"]');
      if (connectionCommand && name === 'pipelineId') {
        // The pipeline selects the catalogue, not a field in ConnectionCreate/Correction.
        const segmentsRead = target.waitForResponse(r => {
          const url = new URL(r.url());
          return r.request().method() === 'GET' &&
            url.pathname.endsWith('/v1/topology/systems/' + systemId + '/pipelines/' + value + '/segments') &&
            url.searchParams.get('companyId') === String(companyId);
        }, {timeout:15000});
        await chooseOwnerField(target,field,value);
        await expect(field).toHaveValue(value);
        expect((await segmentsRead).status()).toBe(200);
      } else if(name.endsWith('Id')||name==='from'||name==='to')await chooseOwnerField(target,field,value);
      else await field.fill(value);
    }
    await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
    const connectionEndpoints: Record<string, {nodeId: string} | {newNode: {code: string; name: string; facilityId: string | null}}> = {};
    if (connectionCommand) {
      for (const side of ['from', 'to'] as const) {
        const mode = await form.locator('[name="'+side+'"]').inputValue();
        if (action === 'create') {
          expect(mode).toBe('new');
          expect(fields[side]).toBe('new');
          const code = fields[side+'.code'], name = fields[side+'.name'], facilityId = fields[side+'.facilityId'];
          await expect(form.locator('[name="'+side+'.code"]')).toHaveValue(code);
          await expect(form.locator('[name="'+side+'.name"]')).toHaveValue(name);
          await expect(form.locator('[name="'+side+'.facilityId"]')).toHaveValue(facilityId);
          connectionEndpoints[side] = {newNode: {code, name, facilityId: facilityId || null}};
        } else {
          expect(mode).toBe('existing');
          const nodeId = await form.locator('[name="'+side+'.nodeId"]').inputValue();
          expect(nodeId).toMatch(/^[1-9][0-9]*$/);
          connectionEndpoints[side] = {nodeId};
        }
      }
    }
    await form.locator('[name=reason]').fill(reason);
    const confirm=form.getByRole('checkbox');
    if(await confirm.count())await confirm.check();
    const method=action==='create'||action==='unlink'?'POST':'PUT';
    const pending=target.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/v1'+path)&&r.request().method()===method,{timeout:15000});
    await form.getByRole('button',{name:'Submit',exact:true}).click();
    const response=await pending;
    expect(new URL(response.url()).search).toBe('?companyId='+companyId);
    const body=response.request().postDataJSON();
    expect(body.expectedVersion).toBe(version||undefined);
    expect(body.reason).toBe(reason);
    if (connectionCommand) {
      const keys = ['from','to','pipelineSegmentId','connectionTypeId','flowDirectionId','expectedVersion','reason'];
      if (action === 'create') keys.push('code');
      expect(Object.keys(body).sort()).toEqual(keys.sort());
      expect(body).not.toHaveProperty('pipelineId');
      expect(body.from).toEqual(connectionEndpoints.from);
      expect(body.to).toEqual(connectionEndpoints.to);
      if (Object.hasOwn(fields,'pipelineSegmentId')) {
        expect(body.pipelineSegmentId).toBe(fields.pipelineSegmentId || null);
      }
    }
    for(const [name,value] of Object.entries(fields)){
      if (connectionCommand && name === 'pipelineId') continue;
      if(name.includes('.')||name==='from'||name==='to')continue;
      const actual=body[name];
      if(value==='')expect(actual??'').toBe('');
      else if(name.endsWith('Id')||name==='sequence')expect(String(actual)).toBe(value);
      else if(/Km$|Mm$|Deg$|elevationM$|Capacity$/.test(name))expect(String(actual).replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'')).toBe(value);
      else expect(actual).toBe(value);
    }
    expect(response.status(),path).toBe(conflict?409:action==='create'?201:200);
    if(conflict){await expect(area.getByRole('alert')).toBeVisible();await expect(form).toHaveCount(0);return '';}
    const result=await response.json();version=result.version;
    const resource=String(result.resourceId);
    if(action==='create'&&path==='/topology/systems'){
      currentSystem=resource;await expect(target).toHaveURL(new RegExp('/network/pipeline-systems/pipeline-system%3A'+resource+'$'));
    }else if(action==='create'&&kind==='pipelines'){
      currentPipe=resource;await expect(target).toHaveURL(new RegExp('/network/pipelines/'+resource+'$'));
    }else if(kind==='coordinates'){
      await expect(form).toHaveCount(0);
      await expect(selectedRecord(segmentId).getByRole('region',{name:'Coordinates',exact:true}).locator('[data-action=create]')).toBeEnabled();
    }else{
      await expect(area.locator('[data-saved="'+resource+'"]')).toBeVisible();
      await expect(form).toHaveCount(0);
    }
    if (connectionCommand) {
      const recorded = selectedRecord(resource);
      if (Object.hasOwn(fields,'pipelineSegmentId')) {
        await expect(recorded.locator('[data-value="pipelineSegmentId"]')).toHaveText(fields.pipelineSegmentId || 'Not recorded');
      }
      for (const side of ['from','to'] as const) {
        const expected = connectionEndpoints[side];
        const nodeValue = recorded.locator('[data-value="'+side+'NodeId"]');
        if ('nodeId' in expected) await expect(nodeValue).toHaveText(expected.nodeId);
        else await expect(nodeValue).toHaveText(/^[1-9][0-9]*$/);
      }
    }

    return resource;
  }
  const systemId = await save(root, 'create', { code: 'P10607_SYS', nameEn: 'Synthetic system', pipelineSystemTypeId: type,
      ownerOrganizationUnitId: owner, operationalStatusId: status });
    const system = root + '/' + systemId;
    await save(system + '/profile', 'profile', { nameEn: 'Reviewed system', pipelineSystemTypeId: alternateType });
    await save(system + '/ownership', 'ownership', { ownerOrganizationUnitId: unit });
    await save(system + '/status', 'status', { operationalStatusId: reviewed });
    await save(system + '/lifecycle', 'lifecycle', { commissioningDate: '2020-01-01' });
    await save(system + '/product', 'product', { productId: product });
    await section('pipelines');
    const pipeId = await save(system + '/pipelines', 'create', { code: 'P10607_PIPE', name: 'Synthetic line', pipelineTypeId: lineType,
      ownerOrganizationUnitId: owner, operationalStatusId: status, nominalDiameter: 'DN500', lengthKm: '12' });
    const pipe = system + '/pipelines/' + pipeId;
    await save(pipe + '/profile', 'profile', { name: 'Reviewed line', pipelineTypeId: alternateLine });
    await save(pipe + '/technical', 'technical', { nominalDiameter: 'DN600', lengthKm: '11', designCapacity: '1234567890123.123456' });
    const endpoints = { departureFacilityId: departure, arrivalFacilityId: arrival };
    await save(pipe + '/endpoints', 'endpoints', endpoints);
    await save(pipe + '/ownership', 'ownership', { ownerOrganizationUnitId: unit });
    await save(pipe + '/status', 'status', { operationalStatusId: reviewed });
    const dates = { installationDate: '2020-01-02', commissioningDate: '2020-02-01' };
    await save(pipe + '/lifecycle', 'lifecycle', dates);
  // W12: registered pipeline and operational navigation share one canonical route.
  await openRecord(pipeId);
  await expect(target).toHaveURL(new RegExp('/network/pipelines/' + pipeId + '$'));
  const canonical = target.locator('.pipeline-workspace');
  const summaryEdit = canonical.locator('[data-section-edit=summary]');
  await expect(summaryEdit).toHaveCount(1);
  await expect(summaryEdit).toBeVisible();
  await expect(summaryEdit).toHaveText('');
  await summaryEdit.click();
  await expect(canonical.locator('[data-action="profile"]')).toHaveCount(0);
  const inline = canonical.locator('form.pipeline-inline-editor');
  await expect(inline).toBeVisible();
  await expect(inline.locator('[data-value=name] input')).toBeVisible();
  await inline.locator('[name=name]').fill('Reviewed line W12');
  await expect(inline.locator('textarea[name=reason]')).toHaveAttribute('rows', '3');
  await expect(inline.locator('textarea[name=reason]')).toHaveAttribute('maxlength', '255');
  await expect(inline.locator('.pipeline-inline-actions').getByRole('button', { name: 'Submit' })).toBeVisible();
  await expect(inline.locator('.pipeline-inline-actions').getByRole('button', { name: 'Cancel' })).toBeVisible();
  await inline.locator('textarea[name=reason]').fill(reason);
  await expect(inline.getByRole('checkbox')).toHaveCount(0);
  await expect(inline.locator('[aria-busy=true]')).toHaveCount(0);
  const w12Response = target.waitForResponse(r => new URL(r.url()).pathname.endsWith('/v1' + pipe + '/profile') && r.request().method() === 'PUT', { timeout: 15000 });
  await inline.getByRole('button', { name: 'Submit' }).click();
  const w12Ack = await w12Response;
  expect(w12Ack.status()).toBe(200);
  expect(new URL(w12Ack.url()).search).toBe('?companyId=' + companyId);
  expect(w12Ack.request().postDataJSON().expectedVersion).toBe(version);
  expect(w12Ack.request().postDataJSON().reason).toBe(reason);
  version = (await w12Ack.json()).version;
  await expect(canonical.locator('[data-owner-ack="' + pipeId + '"]')).toHaveAttribute('data-owner-version', version);
  // W13 refinement: cancel a cleared facility without publishing a command.
  const endpointSection = canonical.locator('.pipeline-endpoints');
  const endpointWrites: string[] = [];
  const observeEndpointWrite = (request: import('@playwright/test').Request) => {
    if (new URL(request.url()).pathname.endsWith('/v1' + pipe + '/endpoints') && request.method() !== 'GET') {
      endpointWrites.push(request.method());
    }
  };
  target.on('request', observeEndpointWrite);
  try {
    for (const field of Object.keys(endpoints)) {
      const cell = endpointSection.locator('[data-value="' + field + '"]');
      const original = (await cell.innerText()).trim();
      expect(original).not.toBe('');
      expect(original).not.toBe('Not recorded');
      await endpointSection.locator('[data-section-edit=endpoints]').click();
      const editor = endpointSection.locator('form.pipeline-inline-editor');
      await expect(editor.getByRole('combobox')).toHaveCount(2);
      await expect(editor.getByRole('button', { name: /Next page|First page|Previous page/ })).toHaveCount(0);
      const input = cell.getByRole('combobox');
      await expect(input).toHaveValue(original);
      await input.focus();
      await cell.getByRole('button', { name: 'Clear', exact: true }).click({ timeout: 10000 });
      await expect(input).toHaveValue('');
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(editor).toHaveCount(0);
      await expect(cell).toHaveText(original);
      await endpointSection.locator('[data-section-edit=endpoints]').click();
      await expect(cell.getByRole('combobox')).toHaveValue(original);
      await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(editor).toHaveCount(0);
    }
    expect(endpointWrites).toEqual([]);
    // Starting an edit clears the previous command receipt, not the aggregate version.
    await expect(canonical.locator('.pipeline-owner-version')).toHaveAttribute('data-owner-version', version);
    await expect(canonical.locator('[data-owner-ack]')).toHaveCount(0);
    // Verify persisted state independently of the workspace projection using the admitted manager.
    expect(await call(scoped(system), 200, undefined, bearer)).toMatchObject({ systemId, version });
    expect(await call(scoped(pipe), 200, undefined, bearer)).toMatchObject({
      systemId, pipelineId: pipeId, version, ...endpoints,
    });
  } finally {
    target.off('request', observeEndpointWrite);
  }
  // W13: exercise independently admitted engineering tabs against the live API.
  const engineeringTabs = canonical.locator('.asset-tabs');
  await expect(engineeringTabs.getByText('Linked facilities', { exact: true })).toHaveCount(0);
  await expect(engineeringTabs.getByRole('link', { name: 'Coordinates', exact: true })).toHaveCount(0);
  await expect(engineeringTabs.getByRole('link', { name: 'Suppliers', exact: true })).toHaveCount(0);
  await expect(engineeringTabs.getByRole('button', { name: 'Alarms', exact: true })).toBeDisabled();
  await expect(engineeringTabs.locator(':scope > :last-child')).toHaveText('Alarms');
  for (const [label, suffix, readPath] of [
    ['Segments', 'segments', pipe + '/segments'],
  ]) {
    const link = engineeringTabs.getByRole('link', { name: label, exact: true });
    const readback = target.waitForResponse(r => new URL(r.url()).pathname.endsWith('/v1' + readPath)
      && r.request().method() === 'GET', { timeout: 15000 });
    await link.click();
    await expect(target).toHaveURL(new RegExp('/network/pipelines/' + pipeId + '/' + suffix + '$'));
    await expect(link).toHaveAttribute('aria-current', 'page');
    const response = await readback;
    expect(response.status()).toBe(200);
    expect(new URL(response.url()).searchParams.get('companyId')).toBe(String(companyId));
  }
  await engineeringTabs.getByRole('link', { name: 'Information', exact: true }).click();
  await expect(target).toHaveURL(new RegExp('/network/pipelines/' + pipeId + '$'));
  await expect(canonical.getByRole('link',{name:'Engineering records'})).toHaveCount(0);
  await expect(canonical.locator('[data-value=name]')).toContainText('Reviewed line W12');

    await section('segments');
    await expect(area.locator('.pipeline-segment-workspace')).toBeVisible();
    const segmentId = await save(pipe + '/segments', 'create', { code: 'P10607_SEG', name: 'Synthetic section',
      outsideDiameterMm: '500', wallThicknessMm: '10', lengthKm: '10', startPointKm: '0', endPointKm: '10', operationalStatusId: status });
    const segment = pipe + '/segments/' + segmentId;
    await save(segment + '/profile', 'profile', { name: 'Reviewed section' });
    await save(segment + '/technical', 'technical', { outsideDiameterMm: '600', lengthKm: '9', roughnessMm: '0.123456' });
    await save(segment + '/chainage', 'chainage', { endPointKm: '9' });
    await save(segment + '/endpoints', 'endpoints', endpoints);
    await save(segment + '/manager', 'manager', { managerOrganizationUnitId: unit });
    await save(segment + '/status', 'status', { operationalStatusId: reviewed });
    await save(segment + '/lifecycle', 'lifecycle', dates);
    await section('coordinates');
    await expect(area.getByRole('link', { name: 'Segments', exact: true })).toHaveAttribute('aria-current', 'page');
    const coords = segment + '/coordinates';
    const first = await save(coords, 'create', { sequence: '1', latitudeDeg: '35.1234567', longitudeDeg: '3', elevationM: '200', chainageKm: '0' });
    await save(coords + '/' + first, 'correct', { elevationM: '201' }, first);
    const middle = await save(coords, 'create', { sequence: '2', latitudeDeg: '35.15', longitudeDeg: '3.03' });
    await expect(area.locator('form.pipeline-inline-editor')).toHaveCount(0);
    const last = await save(coords, 'create', { sequence: '3', latitudeDeg: '35.17', longitudeDeg: '3.06', elevationM: '220', chainageKm: '9' });
    expect((await call(scoped(coords), 200, undefined, bearer)).items.map((r: { coordinateId: string }) => r.coordinateId))
      .toEqual([first, middle, last]);
    await back(2);
    // W13-B: exercise embedded coordinates with the admitted engineering origin retained.
    await openRecord(pipeId);
    await canonical.locator('.asset-tabs').getByRole('link', { name: 'Segments', exact: true }).click();
    await expect(canonical.locator('[data-record="' + segmentId + '"] button')).toHaveCount(0);
    const segmentDetail = canonical.locator('[data-selected-record="' + segmentId + '"]');
    await expect(segmentDetail.locator('.segment-position bdi')).toHaveText('1 / 1');
    await expect(segmentDetail.getByRole('button', { name: 'Previous segment', exact: true })).toBeDisabled();
    await expect(segmentDetail.getByRole('button', { name: 'Next segment', exact: true })).toBeDisabled();
    const sections = segmentDetail.locator('section.pipeline-inline-section');
    await expect(sections).toHaveCount(4);
    const summarySection = segmentDetail.locator('section.pipeline-inline-section[aria-label="Summary"]');
    await expect(summarySection.locator('button[data-action]')).toHaveCount(1);
    await expect(summarySection.locator('.record-fields')).toBeVisible();
    const embedded = segmentDetail.getByRole('region', { name: 'Coordinates', exact: true });
    const suppliersRegion = segmentDetail.getByRole('region', { name: 'Suppliers', exact: true });
    const supplierToggle = suppliersRegion.getByRole('button', { name: /Suppliers/ });
    await expect(supplierToggle).toHaveAttribute('aria-expanded', 'false');
    const supplierRead = target.waitForResponse(r => new URL(r.url()).pathname.endsWith('/v1' + pipe + '/suppliers') && r.request().method() === 'GET');
    await supplierToggle.click();
    const supplierResponse = await supplierRead;
    expect(supplierResponse.status()).toBe(200);
    expect(new URL(supplierResponse.url()).searchParams.get('companyId')).toBe(String(companyId));
    await expect(supplierToggle).toHaveAttribute('aria-expanded', 'true');
    await supplierToggle.click();
    const toggle = embedded.getByRole('button', { name: /Coordinates/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(embedded.locator('[data-record]')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const coordinatePager = embedded.locator('.management-toolbar-line .segment-position');
    await expect(coordinatePager.locator('bdi')).toHaveText('1');
    await expect(coordinatePager.getByRole('button', { name: 'Previous page', exact: true })).toBeDisabled();
    await expect(coordinatePager.getByRole('button', { name: 'Next page', exact: true })).toBeDisabled();
    const coordinateRow = embedded.locator('[data-record="' + first + '"]');
    await expect(coordinateRow).toBeVisible();
    await expect(coordinateRow.locator('[data-value=sequence]')).toHaveText('1');
    await expect(coordinateRow.locator('[data-value=latitudeDeg]')).toHaveText('35.1234567');
    await expect(coordinateRow.locator('[data-value=elevationM]')).toHaveText('201.000');
    await coordinateRow.locator('[data-action=correct]').click();
    await coordinateRow.locator('[name=elevationM]').fill('202');
    await expect(coordinateRow.locator('.coordinate-inline-edit-fields .coordinate-inline-row')).toHaveCount(1);
    const coordinateReason = coordinateRow.getByRole('textbox', { name: 'Reason', exact: true });
    await expect(coordinateReason).toBeVisible();
    await expect(coordinateReason).toHaveAttribute('placeholder', 'Reason');
    await expect(coordinateReason).toHaveAttribute('required', '');
    await expect(coordinateReason).toHaveAttribute('maxlength', '255');
    await expect(coordinateRow.locator('.coordinate-inline-reason')).toHaveText('');
    await expect(coordinatePager.getByRole('button', { name: 'Previous page', exact: true })).toBeDisabled();
    await expect(coordinatePager.getByRole('button', { name: 'Next page', exact: true })).toBeDisabled();
    await coordinateRow.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(coordinateRow.locator('[data-value=elevationM]')).toHaveText('201.000');
    expect((await call(scoped(system), 200, undefined, bearer)).version).toBe(version);
    expect((await call(scoped(coords), 200, undefined, bearer)).items.map((r: { coordinateId: string }) => r.coordinateId))
      .toEqual([first, middle, last]);
    await expect(canonical.getByRole('link',{name:'Engineering records'})).toHaveCount(0);
    await section('suppliers');
    const suppliers = pipe + '/suppliers';
    const supplier = await save(suppliers, 'create', { partyId: party, pipelineSegmentId: segmentId, contractReference: 'SYNTHETIC' });
    await save(suppliers + '/' + supplier, 'correct', { batchReference: 'BATCH1', pipelineSegmentId: '' }, supplier);
    await back(1);
    await section('connections');
    const connections = system + '/connections';
    const edge = await save(connections, 'create', { code: 'P10607_EDGE', from: 'new', 'from.code': 'P10607_FROM',
      'from.name': 'Synthetic origin', 'from.facilityId': departure, to: 'new', 'to.code': 'P10607_TO',
      'to.name': 'Synthetic destination', 'to.facilityId': arrival, pipelineId: pipeId, pipelineSegmentId: segmentId,
      connectionTypeId: link, flowDirectionId: flow });
    const origin = await selectedRecord(edge).locator('[data-value=fromNodeId]').innerText();
    await save(connections + '/' + edge, 'correct', { pipelineSegmentId: '' }, edge);
    await save(connections + '/' + edge, 'correct', { pipelineId: pipeId, pipelineSegmentId: segmentId }, edge);
    await back(1);
    await section('nodes');
    await save(system + '/nodes/' + origin, 'correct', { name: 'Reviewed origin' }, origin);
    await back(1);
    await section('facilities');
    const links = system + '/facilities';
    const dependent = await save(links, 'create', { facilityId: departure });
    const safe = await save(links, 'create', { facilityId: unlocated });
    await save(links + '/' + dependent + '/unlink', 'unlink', {}, dependent, true);
    const badParent = root + '/' + directory.items.find((row: { code: string }) => row.code === 'R07_BETA').systemId;
    const other = await call(scoped(badParent), 200, undefined, bearer);
    await call(scoped(badParent + '/pipelines/' + pipeId), 403, undefined, bearer);
    await call(scoped(badParent + '/pipelines/' + pipeId + '/status'), 403,
      { operationalStatusId: status, expectedVersion: other.version, reason }, bearer, 'PUT');
    const foreign = system + '?companyId=99999999';
    await call(foreign, 403, undefined, bearer);
    await call(system + '/status?companyId=99999999', 403, { operationalStatusId: status, expectedVersion: version, reason }, bearer, 'PUT');
    await call(scoped(system + '/status'), 409, { operationalStatusId: status, expectedVersion: '0', reason }, bearer, 'PUT');
    await call(scoped(system + '/status'), 400, { operationalStatusId: '0', expectedVersion: version, reason }, bearer, 'PUT');
    await call(scoped(segment + '/endpoints'), 409, { departureFacilityId: arrival, arrivalFacilityId: departure,
      expectedVersion: version, reason }, bearer, 'PUT');
    expect((await call(scoped(system), 200, undefined, bearer)).version).toBe(version);
    // Restore the map reader's independent network permission for this journey only.
    const catalogRole = await call('/platform/roles', 201, {
      code: 'P10607_NETWORK_CATALOG', displayName: 'Synthetic network catalog restoration', platformRole: true, reason,
    });
    for (const key of ['platform-role-permission.associate', 'platform-role-permission.remove']) {
      const permission = catalog.find((p: { code: string }) => p.code === key);
      expect(permission).toMatchObject({ supported: true, platformPermission: true });
      await call('/platform/roles/' + catalogRole.id + '/permissions/' + permission.id + '/associate', 204, { reason });
    }
    const catalogGrant = await call(writer + '/platform-role-grants', 201, { roleId: catalogRole.id, reason });
    const curator = await login('network-writer');
    const network = catalog.find((p: { code: string }) => p.code === 'network.read');
    expect(network).toMatchObject({ supported: true, platformPermission: false });
    const permissionPath = '/platform/roles/' + identity.roleId + '/permissions/' + network.id;
    await call(permissionPath + '/associate', 204, { reason }, curator);
    try {
      const geometry = '/workspace/network/pipelines/' + pipeId + '/geometry?language=en';
      await openPath(page, '/network/map');
      await page.getByRole('button', { name: 'Find map assets', exact: true }).click();
      await page.getByRole('searchbox', { name: 'Name or code' }).fill('P10607_PIPE');
      await button(page, 'Open asset').click();
      await expect(page.getByText('DN600', { exact: true })).toBeVisible();
      const route = await call(geometry, 200);
      expect(route.segments[0].points).toMatchObject([
        { sequence: 1, elevationM: 201, chainageKm: 0 }, { sequence: 2, elevationM: null, chainageKm: null },
        { sequence: 3, elevationM: 220, chainageKm: 9 },
      ]);
      const tabs = page.getByRole('navigation', { name: 'Views', exact: true });
      const elevationCatalogue = responseFor(page, '/workspace/network/pipelines/' + pipeId + '/schematic', 'GET');
      await tabs.getByRole('link', { name: 'Elevation profile' }).click();
      expect((await elevationCatalogue).status()).toBe(200);
      await expect(page.getByRole('region', { name: 'Longitudinal elevation profile' }).getByRole('img', { name: 'Elevation (m) · Chainage (km)', exact: true })).toBeVisible();
      await tabs.getByRole('link', { name: 'Physical Diagram' }).click();
      await expect(page.locator('.physical')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Inspect recorded topology', exact: true })).toHaveCount(0);
      await openPath(page, new URL(page.url()).pathname + '/evidence');
      await expect(page.getByRole('region', { name: 'Network schematic' })).toBeVisible();
      async function mapRows(kind: string) {
        const rows = [];
        let cursor: string | null = null;
        do {
          const batch = await call('/network/map/' + kind + '?language=en' + (cursor ? '&afterId=' + cursor : ''), 200);
          rows.push(...batch.items);
          cursor = batch.nextAfterId;
        } while (cursor);
        return rows;
      }
      const linkOnly = (await mapRows('facilities')).find(row => row.assetId === 'facility:' + unlocated);
      expect(linkOnly).toMatchObject({ assetId: 'facility:' + unlocated, location: null });
      expect((await mapRows('pipelines')).find(row => row.pipelineId === pipeId)).toMatchObject({ productCode: 'P10606_PRODUCT' });
      await save(links + '/' + safe + '/unlink', 'unlink', {}, safe);
      await expect(record(safe)).toHaveCount(0);
      expect((await mapRows('facilities')).find(row => row.assetId === 'facility:' + unlocated)).toMatchObject({ location: null });
      await back(1);
      await section('pipelines');
      await openRecord(pipeId);
      await expect(target).toHaveURL(new RegExp('/network/pipelines/' + pipeId + '$'));
      await expect(target.locator('.pipeline-workspace').getByRole('link',{name:'Engineering records',exact:true})).toHaveCount(0);
      await save(pipe + '/lifecycle', 'lifecycle', { decommissioningDate: '2024-01-01', retirementDate: '2025-01-01' });
      expect((await mapRows('pipelines')).some(row => row.pipelineId === pipeId)).toBe(false);
      await call(geometry, 403);
    } finally {
      await call(permissionPath + '/remove', 204, { reason }, curator);
      await call(writer + '/platform-role-grants/' + catalogGrant.id + '/revoke', 204, { reason });
    }
    const independentPipe=await call(scoped('/topology/pipelines/'+pipeId),200,undefined,bearer);
    expect(independentPipe).toEqual(await call(scoped(pipe),200,undefined,bearer));
    const systemDetail=await call(scoped(system),200,undefined,bearer);
    await verifyLiveRegisterDetail(target,'/network/pipeline-systems',systemDetail.code,systemDetail.nameEn,
      '/network/pipeline-systems/pipeline-system%3A'+systemId,system,companyId);
    await verifyLiveRegisterDetail(target,'/network/pipelines',independentPipe.code,independentPipe.name,
      '/network/pipelines/'+pipeId,'/topology/pipelines/'+pipeId,companyId);
    const networkReload=responseFor(target,root,'GET');
    await openPath(target,'/network/pipeline-systems');
    expect((await networkReload).status()).toBe(200);
    await call(scoped(reader + '/role-grants/' + readerGrant.id + '/revoke'), 204, { reason });
    await call(scoped('/topology/pipelines/'+pipeId),403,undefined,readerAuth);
    await call(scoped(system), 403, undefined, readerAuth);
    await call(scoped(manager + '/role-grants/' + grants.readGrant.id + '/revoke'), 204, { reason });
    await call(scoped(system), 403, undefined, bearer);
    await openPath(target,'/profile');
    await openPath(target,systemRoute(systemId));
    await expect(area.getByText('This data is unavailable to your account.').first()).toBeVisible();
    await expect(area.locator('.canonical-information')).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('Core equipment management with independent grants and retained composition @p10608', async ({ page, browser, baseURL }) => {
  // The W15-D extension adds a separate protected-configuration workflow to W15-C.
  // Keep a finite allowance, with bounded per-request failures and stage evidence.
  test.setTimeout(260000);
  const p10608Start = Date.now();
  const checkpoint = (stage: string) => console.info(`[P10608] ${stage} elapsed=${Date.now() - p10608Start}ms`);
  const password = process.env.HYFLO_EQUIPMENT_PASSWORD;
  if (!password) throw new Error('Use the isolated Equipment runner');
  const root = '/equipment', reason = 'Synthetic equipment verification';
  await page.goto('/management');
  const profile = responseFor(page,'/me/profile','GET');
  await signIn(page,smokePassword());
  const actor = await profile, { companyId, userId } = await actor.json();
  const admin = (await actor.request().allHeaders()).authorization;
  const scoped = (path: string) => path + (path.includes('?') ? '&' : '?') + 'companyId=' + companyId;
  async function call(path: string, status: number, data?: object, auth = admin, method = data ? 'POST' : 'GET') {
    const at = Date.now();
    // Fail with the exact operation rather than let the outer scenario timeout mask it.
    let response;
    try {
      response = await page.request.fetch(identityPath + path, {
        headers: { Authorization: auth }, method, data, timeout: 20000,
      });
    } catch (error) {
      checkpoint(`request failure ${method} ${path}`);
      throw error;
    }
    const elapsed = Date.now() - at;
    if (elapsed > 2000) console.info(`[P10608] slow ${method} ${path} ${elapsed}ms status=${response.status()}`);
    expect(response.status(), `${method} ${path}`).toBe(status);
    if (status < 300 && status !== 204) return response.json();
  }
  const docs = await (await page.request.get('/hyflo/api/api-docs',{ headers: { Authorization: admin } })).json();
  const masterPath = root + '/{equipmentId}';
  expect(JSON.stringify(docs.paths['/v1/facilities/{facilityId}/equipment'].get.responses['200'])).toContain('EquipmentPage');
  expect(JSON.stringify(docs.paths['/v1/equipment'].get.responses['200'])).toContain('EquipmentPage');
  for (const [path,method,status,request,response] of [
    [root,'post','201','EquipmentCreate','EquipmentCommandResult'],
    [masterPath+'/profile','put','200','EquipmentProfile','EquipmentCommandResult'],
    [masterPath+'/ownership','put','200','EquipmentOwnership','EquipmentCommandResult'],
    [masterPath+'/status','put','200','EquipmentStatus','EquipmentCommandResult'],
    [masterPath+'/lifecycle','put','200','EquipmentLifecycle','EquipmentCommandResult'],
    [masterPath+'/installations','post','201','InstallationCreate','EquipmentCommandResult'],
    [masterPath+'/installations/{installationId}/commission','put','200','InstallationCommission','EquipmentCommandResult'],
    [masterPath+'/installations/{installationId}/remove','put','200','InstallationRemove','EquipmentCommandResult'],
    [masterPath+'/attributes','post','201','AttributeCreate','EquipmentCommandResult'],
    [masterPath+'/attributes/{valueId}/supersede','post','201','AttributeSupersede','EquipmentCommandResult'],
    [masterPath+'/attributes/{valueId}/end','put','200','AttributeEnd','EquipmentCommandResult'],
    ['/identity/users/{userId}/role-grants/equipment-manager-initialize','post','201','InitializeEquipmentManagerRequest','EquipmentManagerAppointmentResponse'],
  ]) {
    const op = docs.paths['/v1'+path][method];
    expect(op.requestBody.content['application/json'].schema.$ref).toBe('#/components/schemas/'+request);
    expect(JSON.stringify(op.responses[status].content)).toContain('#/components/schemas/'+response+'"');
  }
  await call(scoped(root),403);
  async function prepare(username: string) {
    // Keep synthetic accounts inside the API's User.normalizeUsername contract.
    expect(username, 'P10608 fixture username').toMatch(/^[a-zA-Z0-9._-]{3,20}$/);
    const user = await call(scoped('/identity/users'),201,{ username,email:username+'@example.invalid',userTypeCode:'HUMAN',reason });
    const path = '/identity/users/'+user.id;
    await call(scoped(path+'/credential/initialize'),204,{password,reason});
    await call(scoped(path+'/activate'),200,{reason});
    return path;
  }
  const manager = await prepare('equipment-manager'), reader = await prepare('equipment-reader'), writer = await prepare('equipment-writer');
  // A separate catalog actor can amend a granted company role without acquiring its business permissions.
  const catalogCurator = await prepare('equipment-curator');
  checkpoint('disposable identities provisioned');
  const catalog = await call('/platform/permissions',200);
  async function role(code: string, permissionCode: string) {
    const created = await call('/platform/roles',201,{code,displayName:code,platformRole:false,reason});
    const permission = catalog.find((p: {code:string}) => p.code===permissionCode);
    expect(permission).toMatchObject({supported:true,platformPermission:false});
    await call('/platform/roles/'+created.id+'/permissions/'+permission.id+'/associate',204,{reason});
    return created.id;
  }
  const readRole = await role('P10608_READ','equipment.read'), manageRole = await role('P10608_MANAGE','equipment.manage');
  const held = await call(scoped('/identity/users/'+userId+'/role-grants'),200);
  const identity = held.find((g: {roleCode:string})=>g.roleCode==='IDENTITY_ADMIN');
  expect(identity).toBeDefined();
  const expiry = new Date(Date.now()+3600000).toISOString().slice(0,19)+'Z', end = new Date(Date.now()+1800000).toISOString().slice(0,19)+'Z';
  const button = (target: Page,name: string) => target.getByRole('button',{name,exact:true});
  await button(page,'First manager appointments').click();
  await button(page,'First equipment manager').click();
  const appointment = page.getByRole('form',{name:'First manager appointments'});
  await chooseNamedAccount(page, manager.split('/').at(-1)!);
  await appointment.getByLabel('Prepared read role').selectOption(String(readRole));
  await appointment.getByLabel('Prepared manage role').selectOption(String(manageRole));
  await appointment.getByRole('checkbox',{name:/equipment-manager.*P10608_READ.*P10608_MANAGE/}).check();
  await appointment.getByLabel('Reason').fill(reason);
  const appointed = responseFor(page,manager+'/role-grants/equipment-manager-initialize');
  await button(page,'Submit').click();
  const response = await appointed;
  expect(response.status()).toBe(201);
  const grants = await response.json();
  expect(grants.readGrant).toMatchObject({roleId:readRole,companyId,scopeType:'GLOBAL',validTo:null,revokedAt:null});
  expect(grants.manageGrant).toMatchObject({roleId:manageRole,companyId,scopeType:'GLOBAL',validTo:null,revokedAt:null});
  expect(grants.readGrant.id).not.toBe(grants.manageGrant.id);
  await expect(page.getByText('Server confirmed the action.',{exact:false})).toBeVisible();

  const temporary = await call(scoped(manager+'/role-grants'),201,{roleId:identity.roleId,validTo:expiry,reason});
  checkpoint('equipment manager appointed');
  const context = await browser.newContext({baseURL});
  try {
    const target = await context.newPage();
    await target.goto('/network/equipment');
    await target.getByLabel('Username').fill('equipment-manager');
    try { await target.getByLabel('Password',{exact:true}).fill(password); }
    catch { throw new Error('Could not enter the disposable manager credential'); }
    const admitted = responseFor(target,root,'GET');
    await button(target,'Sign in').click();
    const list = await admitted;
    expect(list.status()).toBe(200);
    const bearer = (await list.request().allHeaders()).authorization;
    await openOwnerPath(target,'/profile');
    await verifyLiveRegister(target,'Equipment','/equipment',companyId);

    async function login(username:string) {
      const result = await page.request.post(identityPath+'/auth/login',{data:{username,password},timeout:20000});
      expect(result.status()).toBe(200);
      return 'Bearer '+(await result.json()).accessToken;
    }
    const readerAuth = await login('equipment-reader'), writerAuth = await login('equipment-writer');
    await call(scoped(root),403,undefined,readerAuth);
    const readerGrant = await call(scoped(reader+'/role-grants'),201,{roleId:readRole,validTo:end,reason},bearer);
    const writerManageGrant = await call(scoped(writer+'/role-grants'),201,{roleId:manageRole,validTo:end,reason},bearer);
    await call(scoped(manager+'/role-grants/'+temporary.id+'/revoke'),204,{reason});
    await call(scoped(root),200,undefined,readerAuth);
    await call(scoped(root),403,undefined,writerAuth);
    async function lookup(kind:string,code:string,args:Record<string,string>={},authority=bearer,prefix=root+'/lookups/') {
      let cursor='0';
      for (let pageIndex = 0; pageIndex < 100; pageIndex++) {
        const query = new URLSearchParams({...args,afterId:cursor});
        const batch = await call(scoped(prefix+kind+'?'+query.toString()),200,undefined,authority);
        expect(Array.isArray(batch.items), `${kind} lookup page items`).toBe(true);
        const row = batch.items.find((item:{code:string})=>item.code===code);
        if (row) return row;
        const next: string | null = batch.nextAfterId ?? null;
        if (!next) throw new Error('Missing eligible synthetic selector '+kind+':'+code);
        if (!/^[1-9][0-9]*$/.test(next) || BigInt(next) <= BigInt(cursor)) {
          throw new Error('Nonadvancing synthetic lookup cursor '+kind);
        }
        cursor = next;
      }
      throw new Error('Synthetic lookup exceeded 100 pages '+kind+':'+code);
    }
    const owner = String(companyId), unit = (await lookup('owners','P106_LIVE_UNIT')).id;
    const type = (await lookup('equipment-types','P10608_PUMP')).id;
    const model = (await lookup('models','P10608_MODEL',{equipmentTypeId:type})).id;
    const status = (await lookup('asset-statuses','R07_IN_SERVICE')).id, reviewed = (await lookup('asset-statuses','P10606_REVIEWED')).id;
    // P1-06.06 deliberately retired R07_STATION. Use current admitted hosts instead.
    const outlet = (await lookup('facilities','R07_OUTLET')).id, other = (await lookup('facilities','R0745_FAC_1')).id;
    const frozen = await lookup('systems','R07_ALPHA');
    expect(frozen.revisionBlocked).toBe(true);
    const branch = await lookup('pipelines','R07_BRANCH',{systemId:frozen.id});
    const frozenSegment = await lookup('segments','R07_ROUTE_BRANCH',{systemId:frozen.id,pipelineId:branch.id});
    expect(frozenSegment.revisionBlocked).toBe(true);
    const numeric = (await lookup('definitions','P10608_NUM',{equipmentTypeId:type})).id;
    const text = (await lookup('definitions','P10608_TEXT',{equipmentTypeId:type})).id;
    const bool = (await lookup('definitions','P10608_BOOL',{equipmentTypeId:type})).id;
    const date = (await lookup('definitions','P10608_DATE',{equipmentTypeId:type})).id;
    const measure = (await lookup('units','P10608_UNIT',{equipmentAttributeDefinitionId:numeric})).id;
    await call(scoped(root),403,{code:'P10608_DENIED',name:'Denied',ownerOrganizationUnitId:owner,equipmentModelId:model,assetStatusId:status,reason},readerAuth);

    // Reuse the independent authorized catalog restoration from .06/.07.
    // The frozen fixture lacks segment endpoints and the .07 test retires its new pipeline.
    // Build a separate eligible synthetic host through the accepted topology API; never edit a frozen graph.
    const catalogRole = await call('/platform/roles',201,{code:'P10608_CATALOG',displayName:'Synthetic host and composition access',platformRole:true,reason});
    for (const key of ['platform-role-permission.associate','platform-role-permission.remove']) {
      const permission = catalog.find((p:{code:string})=>p.code===key);
      expect(permission).toMatchObject({supported:true,platformPermission:true});
      await call('/platform/roles/'+catalogRole.id+'/permissions/'+permission.id+'/associate',204,{reason});
    }
    const catalogGrant = await call(catalogCurator+'/platform-role-grants',201,{roleId:catalogRole.id,reason});
    const curator = await login('equipment-curator');
    const restored:string[] = [];
    checkpoint('catalog curator granted');
    try {
      const existing = await call('/platform/roles/'+identity.roleId+'/permissions',200);
      for (const key of ['network.read','topology.read','topology.manage']) {
        if (existing.some((p:{code:string})=>p.code===key)) continue;
        const permission = catalog.find((p:{code:string})=>p.code===key);
        expect(permission).toMatchObject({supported:true,platformPermission:false});
        const path = '/platform/roles/'+identity.roleId+'/permissions/'+permission.id;
        await call(path+'/associate',204,{reason},curator);
        restored.push(path);
      }
      // W15-C: extend only the disposable roles through the authorized catalog curator.
      const compositionAt = (day:string) => scoped('/facilities/'+outlet+'/equipment?asOfDate='+day+'&limit=100');
      await call(compositionAt('2021-01-01'),403,undefined,readerAuth);
      for (const [roleId,key] of [[readRole,'facility.read'],[readRole,'equipment-installation.manage']]) {
        const permission = catalog.find((p:{code:string})=>p.code===key);
        expect(permission).toMatchObject({supported:true,platformPermission:false});
        const path = '/platform/roles/'+roleId+'/permissions/'+permission.id;
        await call(path+'/associate',204,{reason},curator);
        restored.push(path);
      }
      await openOwnerPath(target,'/management/equipment-references');
      await call(compositionAt('2021-01-01'),200,undefined,readerAuth);
      await call(compositionAt('2021-01-01'),403,undefined,writerAuth);
      checkpoint('facility composition authorizations established');
      const top = '/topology/systems', topLookup = '/topology/lookups/';
      const systemType = (await lookup('system-types','R07_TRANSPORT',{},admin,topLookup)).id;
      const pipelineType = (await lookup('pipeline-types','R07_GAS',{},admin,topLookup)).id;
      const operating = (await lookup('operational-statuses','R07_OPERATING',{},admin,topLookup)).id;
      const system = await call(scoped(top),201,{code:'P10608_HOST',nameEn:'Synthetic dual placement host',pipelineSystemTypeId:systemType,
        ownerOrganizationUnitId:owner,operationalStatusId:operating,reason});
      const host = top+'/'+system.systemId;
      const pipe = await call(scoped(host+'/pipelines'),201,{code:'P10608_PIPE',name:'Synthetic dual line',pipelineTypeId:pipelineType,
        nominalDiameter:'DN500',lengthKm:'5',ownerOrganizationUnitId:owner,operationalStatusId:operating,
        departureFacilityId:outlet,arrivalFacilityId:other,expectedVersion:system.version,reason});
      const segment = await call(scoped(host+'/pipelines/'+pipe.resourceId+'/segments'),201,{code:'P10608_SEG',name:'Synthetic dual segment',
        outsideDiameterMm:'500',wallThicknessMm:'10',lengthKm:'5',startPointKm:'0',endPointKm:'5',departureFacilityId:outlet,
        arrivalFacilityId:other,operationalStatusId:operating,expectedVersion:pipe.version,reason});
      const dualSystem = await lookup('systems','P10608_HOST');
      const dualPipe = await lookup('pipelines','P10608_PIPE',{systemId:dualSystem.id});
      const dualSegment = await lookup('segments','P10608_SEG',{systemId:dualSystem.id,pipelineId:dualPipe.id});
      expect(dualSegment).toMatchObject({id:segment.resourceId,departureFacilityId:outlet,arrivalFacilityId:other});
      checkpoint('synthetic topology host created');
      const frozenPath = top+'/'+frozen.id;
      const frozenBefore = await call(scoped(frozenPath),200);
      const geometryPath = '/workspace/network/pipelines/'+branch.id+'/geometry?language=en';
      const geometryBefore = await call(geometryPath,200);
      const schematicPath = '/workspace/network/pipelines/'+branch.id+'/schematic';
      const schematicBefore = await call(schematicPath,200);
      expect(schematicBefore.latestPublishedRevision).toBeTruthy();

      const area = target.locator('.equipment-management'), form = area.locator('.org-command');
      const types = area;
      const selectedType = types.locator('[data-type-record="' + type + '"] button');
      // The synthetic catalog is bounded; use its actual continuation if needed.
      for (let p = 0; p < 20 && !(await selectedType.count()); p++) {
        const register = types.getByRole('region', { name: 'Equipment type register', exact: true });
        await expect(register.locator('.eq-register')).toBeVisible();
        if (await selectedType.count()) break;
        const nextPage = register.getByRole('button', { name: 'Next page', exact: true });
        if (!(await nextPage.count())) break;
        await nextPage.click();
        await expect(register.locator('.eq-register')).toBeVisible();
      }
      await selectedType.click();
      await types.locator('[data-type-section=models]').click();
      await expect(types.getByRole('region', { name: 'Models', exact: true }).locator('[data-catalog-record="' + model + '"]')).toContainText('MODEL-10608');
      await types.locator('[data-type-section=definitions]').click();
      const definitions = types.getByRole('region', { name: 'Attribute definitions', exact: true });
      await expect(definitions.locator('[data-catalog-record="' + numeric + '"]')).toContainText('NUMERIC');
      await expect(definitions.locator('[data-catalog-record="' + bool + '"]')).toContainText('BOOLEAN');
      await expect(definitions.locator('[data-catalog-record="' + bool + '"] button')).toHaveCount(0);
      await definitions.locator('[data-definition-record="' + numeric + '"]').click();
      await expect(types.getByRole('region', { name: 'Compatible units', exact: true }).locator('[data-catalog-record="' + measure + '"]')).toContainText('bar');
      await expect(types.locator('[data-action]')).toHaveCount(0);
      await openOwnerPath(target,'/network/equipment/new');
      checkpoint('catalog view checked');
      const section = (name:string)=>area.locator('[data-section="'+name+'"]').click();
      const record = (id:string)=>area.locator('[data-record="'+id+'"]');
      let version:string|undefined, equipmentId='', row='';
      async function save(action:string,path:string,fields:Record<string,string>,child?:string,conflict=false) {
        if(action==='lifecycle') await area.getByRole('button',{name:'Information',exact:true}).click();
        if(action!=='create')await (child?record(child):area).locator('[data-action="'+action+'"]').click();
        for (const [name,value] of Object.entries(fields)) {
          const field=form.locator('[name="'+name+'"]');
          if (name.endsWith('Id')||['mode','booleanValue'].includes(name)) await chooseOwnerField(target,field,value);
          else await field.fill(value);
        }
        await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
        await form.getByLabel('Reason').fill(reason);
        await expect(form.getByRole('checkbox')).toHaveCount(0);
        const method=['create','install','attribute','supersede'].includes(action)?'POST':'PUT';
        const pending=responseFor(target,path,method);
        await form.getByRole('button',{name:'Submit'}).click();
        const response=await pending;
        expect(new URL(response.url()).searchParams.get('companyId')).toBe(String(companyId));
        expect(response.request().postDataJSON()).toMatchObject({reason});
        expect(response.request().postDataJSON().expectedVersion).toBe(version);
        expect(response.status(),path).toBe(conflict?409:method==='POST'?201:200);
        if(conflict){
          await expect(area.getByRole('alert')).toBeVisible();
          await expect(form).toHaveCount(0);
          return '';
        }
        const result=await response.json();
        version=result.version;
        equipmentId=result.equipmentId;
        row=root+'/'+equipmentId;
        if(action==='create')await expect(target).toHaveURL(new RegExp('/network/equipment/'+equipmentId+'$'));
        else await expect(area.getByText('Server confirmed the action.',{exact:true})).toBeVisible();
        await expect(form).toHaveCount(0);
        expect((await call(scoped(row),200,undefined,bearer)).version).toBe(version);
        return String(result.resourceId);
      }
      await save('create',root,{code:'P10608_EQUIPMENT',name:'Synthetic pump',equipmentTypeId:type,equipmentModelId:model,
        ownerOrganizationUnitId:owner,assetStatusId:status,manufacturingDate:'2020-01-01'});
      await save('profile',row+'/profile',{name:'P10608 revised pump',serialNumber:'SERIAL-08',manufacturingDate:'2019-01-01'});
      await save('ownership',row+'/ownership',{ownerOrganizationUnitId:unit});
      await save('status',row+'/status',{assetStatusId:reviewed});
      expect(await call(scoped(row),200,undefined,bearer)).toMatchObject({equipmentModelId:model,code:'P10608_EQUIPMENT',
        name:'P10608 revised pump',ownerOrganizationUnitId:unit,assetStatusId:reviewed});
      await call(scoped(row+'/profile'),409,{name:'Stale',serialNumber:null,batchNumber:null,manufacturingDate:null,expectedVersion:'0',reason},bearer,'PUT');
      await section('installations');
      await call(scoped(row+'/installations'),403,{installationDate:'2021-01-01',facilityId:outlet,expectedVersion:version,reason},writerAuth);
      const placement=await save('install',row+'/installations',{installationDate:'2021-01-01',facilityId:outlet});
      const recorded = await call(compositionAt('2021-01-01'),200,undefined,bearer);
      expect(recorded.items).toContainEqual(expect.objectContaining({installationId:placement,equipmentId,equipmentVersion:version,installationDate:'2021-01-01'}));
      expect((await call(compositionAt('2020-12-31'),200,undefined,bearer)).items.some((v:{installationId:string})=>v.installationId===placement)).toBe(false);

      const composition='/network/assets/facility:'+outlet+'/composition';
      await openPath(page,composition);
      await expect(page.getByText(/P10608 revised pump/)).toBeVisible();
      await save('commission',row+'/installations/'+placement+'/commission',{commissioningDate:'2022-01-01'},placement,true);
      const from='2020-01-01T00:00:00.123456Z', boundary='2023-01-01T00:00:00.123456Z';
      await section('attributes');
      const value=await save('attribute',row+'/attributes',{equipmentAttributeDefinitionId:numeric,numericValue:'1234567890123.123456',measurementUnitId:measure,effectiveFrom:from});
      const optional=await save('attribute',row+'/attributes',{equipmentAttributeDefinitionId:text,textValue:'Retained private value',effectiveFrom:from});
      const flagId=await save('attribute',row+'/attributes',{equipmentAttributeDefinitionId:bool,booleanValue:'false',effectiveFrom:from});
      await save('attribute',row+'/attributes',{equipmentAttributeDefinitionId:date,dateValue:'2020-02-29',effectiveFrom:from});
      const attrs=async()=> (await call(scoped(row+'/attributes'),200,undefined,bearer)).items;
      expect((await attrs()).find((v:{valueId:string})=>v.valueId===value)).toMatchObject({numericValue:'1234567890123.123456',effectiveFrom:from});
      expect((await attrs()).find((v:{valueId:string})=>v.valueId===flagId)).toMatchObject({booleanValue:false,measurementUnitId:null});
      const invalid={equipmentAttributeDefinitionId:numeric,numericValue:'1.25',textValue:null,booleanValue:null,dateValue:null,
        measurementUnitId:measure,effectiveFrom:from,effectiveTo:null,expectedVersion:version,reason};
      await call(scoped(row+'/attributes'),400,{...invalid,booleanValue:false},bearer);
      await call(scoped(row+'/attributes'),400,{...invalid,measurementUnitId:null},bearer);
      await call(scoped(row+'/attributes'),409,invalid,bearer);
      await section('installations');
      await save('commission',row+'/installations/'+placement+'/commission',{commissioningDate:'2022-01-01'},placement);
      await section('attributes');
      const successor=await save('supersede',row+'/attributes/'+value+'/supersede',{numericValue:'4.25',measurementUnitId:measure,effectiveFrom:boundary},value);
      expect((await attrs()).find((v:{valueId:string})=>v.valueId===value)).toMatchObject({numericValue:'1234567890123.123456',effectiveTo:boundary});
      await save('end',row+'/attributes/'+successor+'/end',{effectiveTo:'2023-06-01T00:00:00Z'},successor,true);
      await save('end',row+'/attributes/'+optional+'/end',{effectiveTo:boundary},optional);
      expect((await attrs()).find((v:{valueId:string})=>v.valueId===optional)).toMatchObject({textValue:'Retained private value',effectiveTo:boundary});
      await section('installations');
      checkpoint('equipment commands and installations verified');
      // W15-D: actual API-backed port provisioning and immutable configuration history.
      // Admit the positive facility permission through catalog governance, not unsupported delegation.
      const configuration = scoped('/facilities/'+outlet+'/configuration');
      const revisions = scoped('/facilities/'+outlet+'/configuration/revisions');
      const revisionPath = (id:string) => scoped('/facilities/'+outlet+'/configuration/revisions/'+id);
      const ports = scoped(row+'/ports');
      const initialConfiguration = await call(configuration,200,undefined,bearer);
      expect(initialConfiguration).toMatchObject({version:'0',revisionId:null,revisionNumber:'0',completeness:'EMPTY',graph:{members:[],hydraulic:[],mechanical:[]}});
      await call(configuration,403,undefined,writerAuth);
      await call(revisions,403,undefined,writerAuth);
      await call(ports,403,undefined,writerAuth);
      const portInput = {code:'W15D_OUT',direction:'OUTLET',compatibilityKey:'GAS',required:true,expectedVersion:version,reason};
      await call(ports,403,portInput,readerAuth);
      const deniedReplacement = {expectedVersion:initialConfiguration.version,reason,installationIds:[placement],hydraulic:[],mechanical:[]};
      await call(configuration,403,deniedReplacement,readerAuth,'PUT');
      // First prove the writer remains denied while it still holds equipment.manage.
      await call(configuration,403,deniedReplacement,writerAuth,'PUT');
      checkpoint('configuration negative access verified');
      // The business-role editor must not amplify the writer. Revoke its disposable
      // equipment.manage grant before adding facility.manage to the manager's role.
      // The independent catalog curator holds neither business role.
      await call(scoped(writer+'/role-grants/'+writerManageGrant.id+'/revoke'),204,{reason});
      const facilityManage = catalog.find((p:{code:string})=>p.code==='facility.manage');
      expect(facilityManage).toMatchObject({supported:true,platformPermission:false});
      const facilityManagePath = '/platform/roles/'+manageRole+'/permissions/'+facilityManage.id;
      await call(facilityManagePath+'/associate',204,{reason},curator);
      restored.push(facilityManagePath);
      checkpoint('facility manage permission associated');
      await call(configuration,403,undefined,writerAuth);
      // Refresh remounts EquipmentTabs and clears the selected record and section.
      // Equipment rights have not changed: preserve the selected workspace while
      // authoritative API commands below establish the newly granted facility right.
      await expect(area.locator('[data-section=ports]')).toBeVisible({timeout:5000});
      await area.locator('[data-section="ports"]').click({timeout:5000});
      checkpoint('port panel opened with retained equipment selection');
      await area.locator('[data-action="port-create"]').click({timeout:5000});
      const portForm = area.getByRole('form',{name:'Add port',exact:true});
      await portForm.locator('[name=code]').fill(portInput.code);
      await portForm.locator('[name=direction]').selectOption('OUTLET');
      await portForm.locator('[name=compatibilityKey]').fill('GAS');
      await portForm.locator('[name=required]').check();
      await portForm.locator('[name=reason]').fill(reason);
      const portResponse = responseFor(target,row+'/ports','POST');
      await portForm.getByRole('button',{name:'Save',exact:true}).click();
      const portReceipt = await portResponse;
      expect(portReceipt.status()).toBe(201);
      expect(portReceipt.request().postDataJSON()).toEqual(portInput);
      const portAck = await portReceipt.json();
      checkpoint('browser port creation acknowledged');
      version = portAck.version;
      await expect(area.locator('[data-port-record="'+portAck.resourceId+'"]')).toContainText('W15D_OUT');
      expect(await call(ports,200,undefined,readerAuth)).toMatchObject({equipmentId,version,items:[{portId:portAck.resourceId,equipmentId,code:'W15D_OUT',direction:'OUTLET',compatibilityKey:'GAS',required:true}]});
      await call(ports,409,{...portInput,code:'W15D_STALE'},bearer);
      await openPath(target, '/network/assets/facility:'+outlet+'/composition');
      const physical = target.locator('.fac-physical-configuration');
      await physical.getByRole('button',{name:/Physical configuration/}).click();
      await expect(physical.getByText(/Revision: 0/)).toBeVisible();
      await physical.getByRole('button',{name:'Edit physical configuration'}).click();
      const members = physical.getByRole('combobox',{name:'Equipment members'});
      await members.selectOption(placement);
      await members.locator('..').getByRole('button',{name:'+',exact:true}).click();
      await expect(physical.getByText('W15D_OUT',{exact:true})).toBeVisible();
      await physical.getByRole('textbox',{name:'Reason',exact:true}).fill(reason);
      const configurationReply=responseFor(target,'/facilities/'+outlet+'/configuration','PUT');
      await physical.getByRole('button',{name:'Submit',exact:true}).click();
      const configurationReceipt=await configurationReply;
      expect(configurationReceipt.status()).toBe(200);
      expect(configurationReceipt.request().postDataJSON()).toEqual(deniedReplacement);
      const firstConfiguration=await configurationReceipt.json();
      await expect(physical.getByText(/Revision: 1/)).toBeVisible();
      await target.getByRole('link',{name:'Physical Diagram',exact:true}).click();
      const diagram=target.locator('.fac-physical-diagram');
      await expect(diagram).toContainText('Revision: 1');
      await expect(diagram.locator('[data-equipment-node="'+equipmentId+'"]')).toContainText('P10608_EQUIPMENT');
      await expect(diagram.locator('[data-edge-kind]')).toHaveCount(0);
      await target.getByRole('link',{name:'Composition',exact:true}).click();
      await physical.getByRole('button',{name:/Physical configuration/}).click();
      await expect(physical.getByText(/Revision: 1/)).toBeVisible();
      expect(firstConfiguration).toMatchObject({facilityId:outlet,revisionNumber:'1',completeness:'INCOMPLETE',graph:{members:[{installationId:placement,equipmentId,ports:[{portId:portAck.resourceId,code:'W15D_OUT',direction:'OUTLET',compatibilityKey:'GAS',required:true}]}],hydraulic:[],mechanical:[]}});
      expect(await call(configuration,200,undefined,readerAuth)).toEqual(firstConfiguration);
      await call(configuration,409,{...deniedReplacement,installationIds:[]},bearer,'PUT');
      await call(configuration,400,{...deniedReplacement,expectedVersion:firstConfiguration.version,hydraulic:[{source:{installationId:placement,portId:portAck.resourceId},target:{installationId:placement,portId:portAck.resourceId}}]},bearer,'PUT');
      expect(await call(configuration,200,undefined,bearer)).toEqual(firstConfiguration);
      await physical.getByRole('button',{name:'Edit physical configuration'}).click();
      await physical.getByRole('button',{name:'Unlink P10608 revised pump',exact:true}).click();
      await physical.getByRole('textbox',{name:'Reason',exact:true}).fill(reason);
      const clearReply=responseFor(target,'/facilities/'+outlet+'/configuration','PUT');
      await physical.getByRole('button',{name:'Submit',exact:true}).click();
      const clearReceipt=await clearReply;
      expect(clearReceipt.status()).toBe(200);
      expect(clearReceipt.request().postDataJSON()).toEqual({...deniedReplacement,expectedVersion:firstConfiguration.version,installationIds:[]});
      const cleared=await clearReceipt.json();
      await expect(physical.getByText(/Revision: 2/)).toBeVisible();
      expect(cleared).toMatchObject({revisionNumber:'2',completeness:'EMPTY',graph:{members:[],hydraulic:[],mechanical:[]}});
      expect(await call(configuration,200,undefined,bearer)).toEqual(cleared);
      expect(await call(revisionPath(firstConfiguration.revisionId),200,undefined,readerAuth)).toEqual(firstConfiguration);
      expect((await call(revisions,200,undefined,readerAuth)).items).toEqual([firstConfiguration,cleared]);
      checkpoint('configuration history verified');
      await call(revisionPath(firstConfiguration.revisionId),403,undefined,writerAuth);
      await openPath(target,'/network/equipment/'+equipmentId);
      await section('installations');
      await save('remove',row+'/installations/'+placement+'/remove',{removalDate:'2024-01-01'},placement);
      expect((await call(compositionAt('2024-01-01'),200,undefined,bearer)).items.some((v:{installationId:string})=>v.installationId===placement)).toBe(false);
      await openPath(page,'/network/assets/facility:'+outlet);
      await expect(page.getByRole('region',{name:'Composition',exact:true})).toHaveCount(0);
      const afterRemoval = responseFor(page,'/workspace/network/assets/facility:'+outlet+'/composition','GET');
      await openPath(page,composition);
      expect((await afterRemoval).status()).toBe(200);
      await expect(page.getByRole('region',{name:'Composition',exact:true}).getByRole('heading',{name:'Current equipment',exact:true})).toBeVisible();
      await expect(page.getByText(/P10608 revised pump/)).toHaveCount(0);
      const placed=await save('install',row+'/installations',{installationDate:'2024-01-01',removalDate:'2025-01-01',mode:'segment',
        systemId:frozen.id,pipelineId:branch.id,pipelineSegmentId:frozenSegment.id});
      expect(await call(scoped(frozenPath),200)).toEqual(frozenBefore);
      expect(await call(geometryPath,200)).toEqual(geometryBefore);
      expect((await call(schematicPath,200)).latestPublishedRevision).toEqual(schematicBefore.latestPublishedRevision);
      const dual=await save('install',row+'/installations',{installationDate:'2025-01-01',commissioningDate:'2025-02-01',
        removalDate:'2026-01-01',mode:'dual',systemId:dualSystem.id,pipelineId:dualPipe.id,pipelineSegmentId:dualSegment.id,facilityId:outlet});
      const history=(await call(scoped(row+'/installations'),200,undefined,bearer)).items;
      expect(history.find((v:{installationId:string})=>v.installationId===placed)).toMatchObject({facilityId:null,pipelineSegmentId:frozenSegment.id,revisionBlocked:true});
      expect(history.find((v:{installationId:string})=>v.installationId===dual)).toMatchObject({facilityId:outlet,pipelineSegmentId:dualSegment.id,
        installationDate:'2025-01-01',commissioningDate:'2025-02-01',removalDate:'2026-01-01'});
      await call(scoped(row+'/installations/9223372036854775807/remove'),403,{removalDate:'2026-02-01',expectedVersion:version,reason},bearer,'PUT');
      await call(scoped(root+'/9223372036854775807'),403,undefined,bearer);
      const today=new Date().toISOString().slice(0,10);
      await save('lifecycle',row+'/lifecycle',{decommissioningDate:today,retirementDate:today});
      expect(await call(scoped(row),200,undefined,bearer)).toMatchObject({decommissioningDate:today,retirementDate:today});
      await openPath(page,'/network/assets/facility:'+outlet);
      await expect(page.getByRole('region',{name:'Composition',exact:true})).toHaveCount(0);
      const afterRetirement = responseFor(page,'/workspace/network/assets/facility:'+outlet+'/composition','GET');
      await openPath(page,composition);
      expect((await afterRetirement).status()).toBe(200);
      await expect(page.getByRole('region',{name:'Composition',exact:true}).getByRole('heading',{name:'Current equipment',exact:true})).toBeVisible();
      await expect(page.getByText(/P10608 revised pump/)).toHaveCount(0);
      await verifyLiveRegisterDetail(target,'/network/equipment','P10608_EQUIPMENT','P10608 revised pump',
        '/network/equipment/'+equipmentId,row,companyId);
      const equipmentReload=responseFor(target,root,'GET');
      await openPath(target,'/network/equipment');
      expect((await equipmentReload).status()).toBe(200);
      await call(scoped(reader+'/role-grants/'+readerGrant.id+'/revoke'),204,{reason});
      await call(scoped(row),403,undefined,readerAuth);
      await call(scoped(manager+'/role-grants/'+grants.readGrant.id+'/revoke'),204,{reason});
      await call(scoped(row),403,undefined,bearer);
      await openPath(target,'/profile');
      await openPath(target,'/network/equipment/'+equipmentId);
      await expect(target.getByRole('main').getByRole('alert')).toHaveText('This data is unavailable to your account.');
      await expect(target.locator('.canonical-information')).toHaveCount(0);
      checkpoint('equipment revocation and protected UI verified');
    } finally {
      checkpoint('permission cleanup started');
      for (const path of restored.reverse()) await call(path+'/remove',204,{reason},curator);
      await call(catalogCurator+'/platform-role-grants/'+catalogGrant.id+'/revoke',204,{reason});
    }
  } finally {
    checkpoint('browser context closing');
    await context.close();
  }
});


test('P1-04E.02 configures and rereads facility symbols @p104e02',async({page,browser,baseURL})=>{
  const password=process.env.HYFLO_P104D_CURATOR_PASSWORD,creatorPassword=process.env.HYFLO_P104E02_CREATOR_PASSWORD;
  const ids=process.env.HYFLO_P101_FIXTURE_IDS;
  if(!password||!creatorPassword||!ids||!/^[1-9][0-9]*(,[1-9][0-9]*){6}$/.test(ids))throw Error('Missing isolated symbol fixture');
  const [pipelineId,,stationId]=ids.split(',');
  const base='/platform/facility-classification';
  const path='/management/facility-symbols';
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle r="16" cx="32" cy="32" stroke="currentColor" fill="none"/></svg>';
  const otherSvg=svg.replace('r="16"','r="22"');
  const actorContext=await browser.newContext({baseURL});
  const viewer=await actorContext.newPage();
  async function login(target:Page,username:string,secret:string){
    await target.goto(path);
    await target.getByLabel('Username').fill(username);
    await target.getByLabel('Password',{exact:true}).fill(secret);
    await target.getByRole('button',{name:'Sign in'}).click();
    await expect(target.locator('.symbol-management')).toBeVisible();
  }
  const management=(target:Page)=>target.locator('.symbol-management');
  const editor=(target:Page)=>management(target).getByRole('form',{name:'Symbol configuration'});
  async function submitted(target:Page,endpoint:string,method:'POST'|'PUT',label:string,status:number){
    const received=responseFor(target,endpoint,method);
    await editor(target).getByRole('button',{name:label,exact:true}).click();
    const response=await received;expect(response.status()).toBe(status);
    expect(response.headers()['cache-control']).toContain('no-store');
    return {response,body:await response.json()};
  }
  async function direct(response:Response,path:string,method:'POST'|'PUT',data:object,status:number){
    const authorization=(await response.request().allHeaders()).authorization;
    const result=await response.request().frame().page().request.fetch(identityPath+path,{method,data,headers:{Authorization:authorization}});
    expect(result.status()).toBe(status);
    expect(result.headers()['cache-control']).toContain('no-store');
  }
  async function selectType(code:string){
    const item=management(page).getByRole('button',{name:new RegExp('· '+code+'$')});
    await expect(item).toBeVisible();await item.click();
  }
  async function assignType(code:string,symbolId:string){
    await selectType(code);
    await management(page).getByRole('button',{name:'Assign or clear symbol',exact:true}).click();
    await editor(page).getByLabel('Graphical symbols',{exact:true}).selectOption(symbolId);
    const pending=page.waitForResponse(res=>new URL(res.url()).pathname.startsWith(identityPath+base+'/types/')&&
      new URL(res.url()).pathname.endsWith('/symbol')&&res.request().method()==='PUT');
    await editor(page).getByRole('button',{name:'Assign or clear symbol',exact:true}).click();
    const response=await pending;expect(response.status()).toBe(200);
    const row=await response.json();
    expect(row.code).toBe(code);expect(row.graphicalSymbolRef?.symbolId??null).toBe(symbolId||null);
    return row;
  }
  try{
    await login(page,'p104d-curator',password);
    await management(page).getByRole('button',{name:'Create symbol',exact:true}).click();
    await editor(page).getByLabel('Code',{exact:true}).fill('P104E02_SYMBOL');
    await editor(page).getByLabel('Name (EN)').fill('Synthetic industrial symbol');
    await editor(page).getByLabel('SVG content').fill('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><script/></svg>');
    await expect(editor(page).getByRole('button',{name:'Create symbol',exact:true})).toBeDisabled();
    await editor(page).getByLabel('SVG content').fill(svg);
    await expect(editor(page).locator('[data-validated-symbol]')).toHaveCount(1);
    const created=await submitted(page,base+'/symbols','POST','Create symbol',201);
    const symbolId=created.body.symbolId as string;
    expect(symbolId).toMatch(/^[1-9][0-9]*$/);
    expect(created.body).toMatchObject({code:'P104E02_SYMBOL',version:'0',active:true,referencingTypeCount:0});
    await direct(created.response,base+'/symbols','POST',{code:'P104E02_INVALID',nameEn:'Invalid',svgContent:'<script/>'},400);
    await expect(management(page).getByText('Confirmed in current register',{exact:false})).toBeVisible();
    await management(page).getByRole('button',{name:'Facility types',exact:true}).click();
    const assigned=await assignType('CS',symbolId);
    expect(assigned.graphicalSymbolRef).toEqual({symbolId,version:'0'});
    // Use the already-authorized isolated R07 network actor, not the symbol curator's authority.
    const networkLogin=await page.request.post(identityPath+'/auth/login',{data:{username:account,password:smokePassword()}});
    expect(networkLogin.status()).toBe(200);
    const networkHeaders={Authorization:'Bearer '+(await networkLogin.json()).accessToken};
    const contexts=await page.request.get(identityPath+'/workspace/network/contexts',{headers:networkHeaders});
    expect(contexts.status()).toBe(200);
    const alpha=(await contexts.json()).items.find((row:{label:string})=>row.label==='R07 Alpha');
    expect(alpha?.contextId).toMatch(/^pipeline-system:[1-9][0-9]*$/);
    const scope='?scopeId='+encodeURIComponent(alpha.contextId);
    const assetId='facility:'+stationId;
    const legacyPage=await page.request.get(identityPath+'/network/assets'+scope+'&q=R07_STATION',{headers:networkHeaders});
    const legacyDetail=await page.request.get(identityPath+'/network/assets/'+encodeURIComponent(assetId)+scope,{headers:networkHeaders});
    for(const response of [legacyPage,legacyDetail]){
      expect(response.status()).toBe(200);
      expect(response.headers()['cache-control']).toContain('no-store');
    }
    const listed=(await legacyPage.json()).items.find((row:{assetId:string})=>row.assetId===assetId);
    const detailed=(await legacyDetail.json()).asset;
    for(const row of [listed,detailed]){
      expect(Object.keys(row).sort()).toEqual(['assetId','code','label','facilityTypeCode','location','graphicalSymbolRef'].sort());
      expect(row.assetId).toBe(assetId);
      expect(row.graphicalSymbolRef).toEqual({symbolId,version:'0'});
    }
    await login(viewer,'p104e02-creator',creatorPassword);
    await expect(management(viewer).getByRole('alert')).toContainText('unavailable to your account');
    await management(viewer).getByRole('button',{name:'Facility types',exact:true}).click();
    await management(viewer).getByRole('button',{name:'Create facility type',exact:true}).click();
    await editor(viewer).getByLabel('Code',{exact:true}).fill('P104E02_TYPE');
    await editor(viewer).getByLabel('Name (EN)').fill('Synthetic reusable facility type');
    await editor(viewer).getByLabel('Graphical symbols',{exact:true}).selectOption(symbolId);
    const reused=await submitted(viewer,base+'/types','POST','Create facility type',201);
    expect(reused.body.graphicalSymbolRef).toEqual({symbolId,version:'0'});
    await direct(reused.response,base+'/symbols/'+symbolId,'PUT',{nameEn:'Denied',svgContent:otherSvg,expectedVersion:'0'},403);
    await openPath(viewer,'/network/map');
    const marker=viewer.locator('.gis-facility[data-asset-id="facility:'+stationId+'"]');
    await expect(marker.locator('[data-validated-symbol] circle')).toHaveAttribute('r','16');
    await viewer.getByRole('button',{name:'Find map assets',exact:true}).click();
    await viewer.getByRole('searchbox',{name:'Name or code'}).fill('R07_PIPE');
    const focus=responseFor(viewer,'/network/map/focus/pipeline:'+pipelineId,'GET');
    await viewer.getByRole('button',{name:'Filter',exact:true}).click();
    const focused=await focus;expect(focused.status()).toBe(200);
    expect((await focused.json()).facilityIds).toContain('facility:'+stationId);
    await expect(marker.locator('[data-validated-symbol] circle')).toHaveAttribute('r','16');
    await viewer.getByRole('button',{name:'Clear filter',exact:true}).first().click();
    await management(page).getByRole('button',{name:'Graphical symbols',exact:true}).click();
    await management(page).getByRole('button',{name:/Synthetic industrial symbol.*P104E02_SYMBOL/}).click();
    await expect(management(page).getByRole('button',{name:'Retire symbol',exact:true})).toBeDisabled();
    await management(page).getByRole('button',{name:'Amend symbol',exact:true}).click();
    await editor(page).getByLabel('SVG content').fill(otherSvg);
    const amended=await submitted(page,base+'/symbols/'+symbolId,'PUT','Amend symbol',200);
    expect(amended.body).toMatchObject({symbolId,version:'1',referencingTypeCount:2});
    await direct(amended.response,base+'/symbols/'+symbolId,'PUT',{nameEn:'Stale',svgContent:svg,expectedVersion:'0'},409);
    await direct(amended.response,base+'/symbols/'+symbolId+'/retire','POST',{expectedVersion:'1'},409);
    await openPath(viewer,'/overview');await openPath(viewer,'/network/map');
    await expect(marker.locator('[data-validated-symbol] circle')).toHaveAttribute('r','22');
    await management(page).getByRole('button',{name:'Facility types',exact:true}).click();
    await assignType('CS','');await assignType('P104E02_TYPE','');
    await management(page).getByRole('button',{name:'Graphical symbols',exact:true}).click();
    await management(page).getByRole('button',{name:/Synthetic industrial symbol.*P104E02_SYMBOL/}).click();
    await management(page).getByRole('button',{name:'Retire symbol',exact:true}).click();
    const retired=await submitted(page,base+'/symbols/'+symbolId+'/retire','POST','Retire symbol',200);
    expect(retired.body).toMatchObject({symbolId,version:'2',active:false,referencingTypeCount:0});
    await openPath(viewer,'/overview');await openPath(viewer,'/network/map');
    await expect(marker).toBeVisible();await expect(marker.locator('[data-validated-symbol]')).toHaveCount(0);
    await expect(marker.locator('.gis-facility-symbol > span')).toHaveText('C');
  }finally{await actorContext.close();}
});

test('@r09 records and rereads a scoped manual observation with independent access', async ({page,browser,baseURL})=>{
  test.setTimeout(90_000);
  const password=process.env.HYFLO_R09_PASSWORD,fixture=process.env.HYFLO_R09_FIXTURE;
  if(!password||!fixture||!baseURL)throw Error('Missing isolated R09 browser fixture');
  const f=JSON.parse(fixture) as {company:number;system:number;empty:number;pointId:string;bindingId:string;unit:string;accepted:string;good:string;
    actors:Record<string,{userId:number;roleId:number;grantId:number;username:string}>};
  const root='/telemetry/systems/'+f.system,query='?companyId='+f.company;
  async function login(target:Page,user:string,secret:string){
    await target.goto(baseURL+'/operations');
    await target.getByLabel('Username').fill(user);
    await target.getByLabel('Password',{exact:true}).fill(secret);
    await target.getByRole('button',{name:'Sign in'}).click();
    await expect(target.getByRole('heading',{name:'Operations',exact:true})).toBeVisible();
    const systemSelector=target.getByRole('combobox',{name:'Pipeline system',exact:true});
    await expect(systemSelector).toBeVisible();
    await expect(systemSelector.locator('option[value="pipeline-system:'+f.system+'"]')).toHaveCount(1);
    await systemSelector.selectOption('pipeline-system:'+f.system);
  }
  await login(page,f.actors.capture.username,password);
  await expect(page.getByText('No recorded observations.',{exact:true})).toBeVisible();
  await page.getByLabel('Measurement point',{exact:true}).selectOption(f.pointId);
  const observedAt=new Date(Date.now()-60000).toISOString();
  await page.getByLabel('Observation time (UTC, ISO 8601)').fill(observedAt);
  await page.getByLabel('Value',{exact:true}).fill('63.125000001');
  await page.getByLabel('Physical quantity basis').selectOption('pressure');
  await page.getByLabel('Pressure basis',{exact:true}).selectOption('ABSOLUTE');
  let original:unknown,recordedId:string|undefined,posts=0;
  const target=baseURL+identityPath+root+'/observations'+query;
  // Forward the actual first mutation to the API, then drop only its browser response.
  // No intercepted fixture response is used for a protected read or acknowledged write.
  await page.route(target,async route=>{
    if(route.request().method()!=='POST')return route.continue();
    posts++;
    if(posts!==1)return route.continue();
    original=route.request().postDataJSON();
    const response=await route.fetch({maxRetries:0});
    expect(response.status()).toBe(201);
    const raw=await response.json();
    recordedId=raw.id;
    expect(raw).toMatchObject({pointId:f.pointId,bindingId:f.bindingId,numericValue:'63.125000001',qualificationState:'PENDING',sourceKind:'MANUAL'});
    await route.abort('failed');
  });
  await page.getByRole('button',{name:'Record observation'}).click();
  await expect(page.getByRole('button',{name:'Retry same submission'})).toBeVisible();
  const replay=responseFor(page,root+'/observations','POST');
  await page.getByRole('button',{name:'Retry same submission'}).click();
  const replayResponse=await replay;
  expect(replayResponse.status()).toBe(200);
  expect(replayResponse.request().postDataJSON()).toEqual(original);
  expect((await replayResponse.json()).id).toBe(recordedId);
  await expect(page.getByText('Measurement recorded by the API.',{exact:true})).toBeVisible();
  await expect(page.locator('.tel-history tbody')).toContainText('63.125000001');
  await expect(page.locator('.tel-detail')).toContainText(recordedId!);
  expect(posts).toBe(2);
  await page.unroute(target);
  await page.reload();
  // Existing session is intentionally memory-only; reload requires a fresh sign-in.
  await expect(page.getByLabel('Username').or(page.getByRole('heading',{name:'Operations',exact:true}))).toBeVisible();
  if(await page.getByLabel('Username').isVisible())await login(page,f.actors.capture.username,password);
  else await page.getByLabel('Pipeline system',{exact:true}).selectOption('pipeline-system:'+f.system);
  await expect(page.locator('.tel-history tbody')).toContainText('63.125000001');
  await expect(page.locator('.tel-history tbody tr')).toHaveCount(1);
  const apiRoot='http://127.0.0.1:18080/hyflo/api/v1';
  async function token(username:string,secret:string){
    const response=await page.request.post(apiRoot+'/auth/login',{data:{username,password:secret}});
    expect(response.status()).toBe(200);return (await response.json()).accessToken as string;
  }
  const assessor=await token(f.actors.assessor.username,password);
  const assessment=await page.request.post(apiRoot+root+'/observations/'+recordedId+'/assessment'+query,{
    headers:{Authorization:'Bearer '+assessor},data:{validationStatusId:f.accepted,qualityFlagId:f.good,reason:'Synthetic independent assessment'}});
  expect(assessment.status()).toBe(201);
  const qualified=await assessment.json();
  expect(qualified).toMatchObject({id:recordedId,qualificationState:'ACCEPTED',numericValue:'63.125000001'});
  const reader=await browser.newPage({baseURL});
  try{
    await login(reader,f.actors.reader.username,password);
    await expect(reader.locator('.tel-history tbody')).toContainText('Accepted');
    await expect(reader.locator('.tel-history tbody')).toContainText('MANUAL');
    await expect(reader.locator('.tel-history tbody')).toContainText('GOOD');
    await expect(reader.getByRole('button',{name:'Record observation'})).toHaveCount(0);
    await reader.getByLabel('Pipeline system',{exact:true}).selectOption('pipeline-system:'+f.empty);
    await expect(reader.getByText('No recorded observations.',{exact:true})).toBeVisible();
    await reader.getByLabel('Pipeline system',{exact:true}).selectOption('pipeline-system:'+f.system);
    await expect(reader.locator('.tel-history tbody')).toContainText('63.125000001');
    const admin=await token(account,smokePassword());
    const revoked=await page.request.post(apiRoot+'/identity/users/'+f.actors.reader.userId+'/role-grants/'+f.actors.reader.grantId+'/revoke'+query,{headers:{Authorization:'Bearer '+admin}});
    expect(revoked.status()).toBe(204);
    await reader.getByRole('button',{name:'Observation details #'+recordedId}).click();
    await expect(reader.getByRole('alert')).toHaveText('This data is unavailable to your account.');
    await expect(reader.locator('.tel-history tbody')).toHaveCount(0);
    await reader.getByRole('button',{name:'Refresh access and records',exact:true}).click();
    await expect(reader.getByRole('alert')).toHaveText('This data is unavailable to your account.');
    await expect(reader.locator('.tel-history tbody')).toHaveCount(0);
  }finally{await reader.close();}
});
