import { expect, test, type Page, type Locator } from '@playwright/test';
import { sizedPath } from '../src/components/register/PageSizeSelector';
import { page as organizationPage } from '../src/modules/organization/organizationApi';

test('page size preserves request scope and legacy-array continuation', () => {
  const path = '/identity/roles?companyId=7&afterId=10';
  expect(sizedPath(path, 100)).toBe(path);
  expect(sizedPath(path, 25)).toBe(path + '&limit=25');
  expect(sizedPath('/topology/systems?page=0&size=25', 50, 25, 'size')).toBe('/topology/systems?page=0&size=50');
  const rows = Array.from({length: 10}, (_, i) => ({id: i + 11}));
  const decode = (value: unknown) => value as {id:number};
  expect(organizationPage(rows, decode, 10, true, 10).nextAfterId).toBe(20);
  expect(organizationPage(rows.slice(0, 9), decode, 10, true, 10).nextAfterId).toBeNull();
  expect(() => organizationPage([...rows, {id:21}], decode, 10, true, 10)).toThrow();
});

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


const api = '**/hyflo/api/v1';
const scopePath = /\/hyflo\/api\/v1\/me\/operating-scopes(?:\?|$)/;
const emptyScopes = { items: [], nextAfterId: null };

test.beforeEach(async ({ page }) => {
  await page.route('**/hyflo/api/v1/network/map/inventory', route => { throw new Error('Unexpected landing inventory request: ' + route.request().url()); });
  await page.route(scopePath, (route) => route.fulfill({ json: emptyScopes }));
  await page.route('**/hyflo/api/v1/workspace/overview/inventory*', route => route.fulfill({ json: emptyScopes }));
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
  await expect(page.getByRole('button', { name: 'Network', exact: true })).toBeVisible();
  expect(await page.evaluate(() => ({
    session: Object.fromEntries(Object.entries(sessionStorage)), local: Object.fromEntries(Object.entries(localStorage)),
  }))).toEqual({ session: { 'hyflow-locale': 'en', 'hyflow-sidebar-collapsed': 'false' }, local: {} });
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

test('loads the authorized register only on entry and pages opaque server IDs', async ({ page }) => {
  await mockScopeSession(page);
  let releaseFirst!: () => void;
  const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const start = 9007199254740993n;
  const id = (offset: number) => String(start + BigInt(offset));
  const items = Array.from({ length: 100 }, (_, i) => scopeItem(id(i), 'Pipeline system ' + (i + 1)));
  const additional = scopeItem(id(100), 'Another authorized system');
  let discoveryReads = 0;
  await page.route(scopePath, async (route) => {
    discoveryReads++;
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
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  expect(discoveryReads).toBe(0);
  await page.locator('#desktop-nav [data-group=administration] > button').click();
  await page.getByRole('link', { name: 'Operating scopes' }).click();
  await expect(page.getByRole('status')).toHaveText('Loading operating scopes…');
  await expect(picker(page)).toHaveCount(0);
  releaseFirst();
  await expect(page.getByRole('rowheader', { name: items[0].label, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Load more scopes' }).click();
  await expect(page.getByRole('rowheader', { name: additional.label })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load more scopes' })).toHaveCount(0);
  await expect(picker(page)).toHaveCount(0);
  await page.locator('#desktop-nav [data-group=network] > button').click();
  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  expect(discoveryReads).toBe(2);
});

test('retries an unavailable scope register without selecting a sole result', async ({ page }) => {
  await mockScopeSession(page);
  const sole = scopeItem('20', 'Authorized system');
  await page.route(scopePath, (route) => route.fulfill({ json: { items: [sole], nextAfterId: null } }));
  await page.route(scopePath, (route) => route.fulfill({ status: 503 }), { times: 1 });
  await page.goto('/administration');
  await signIn(page);
  await expect(page.getByRole('alert')).toHaveText('Operating scopes could not be loaded.');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('rowheader', { name: sole.label })).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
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
  await expect(page.getByRole('rowheader', { name: initial.label })).toBeVisible();
  const requested = page.waitForRequest((request) => new URL(request.url()).searchParams.get('afterId') === '30');
  await page.getByRole('button', { name: 'Load more scopes' }).click();
  await requested;

  await page.getByRole('button', { name: 'Reload scopes' }).click();
  await expect(page.getByRole('status')).toHaveText('No operating scopes are assigned to your account.');
  releasePage();
  await attemptedPage;
  await expect(page.getByRole('rowheader', { name: 'Stale continuation' })).toHaveCount(0);
  await expect(picker(page)).toHaveCount(0);
  await page.locator('#desktop-nav [data-group=network] > button').click();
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
  await page.goto('/administration');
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
  await expect(page.getByRole('rowheader', { name: /System ten|Authorized system/ })).toHaveCount(1);
  await expect(page.getByRole('rowheader', { name: 'Company ten' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Load more companies' }).click();
  await expect(page.getByRole('rowheader', { name: 'Second company' })).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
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
    await expect(page.getByRole('rowheader', { name: /System ten|Authorized system/ })).toHaveCount(1);
    await expect(page.getByRole('rowheader', { name: 'Invalid' })).toHaveCount(0);
    await expect(picker(page)).toHaveCount(0);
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
  await expect(page.getByRole('rowheader', { name: /System ten|Authorized system/ })).toHaveCount(1);
  await expect(page.getByRole('rowheader', { name: 'Company ten' })).toHaveCount(1);
});

const managementDate = '2024-06-01';
const managementCompany = {
  id: 1, code: 'R02', nameAr: null, nameFr: null, nameEn: 'Synthetic company', label: 'Synthetic company',
  parentId: null, typeId: 1, typeCode: 'COMPANY', statusId: 1, statusCode: 'ACTIVE', validFrom: managementDate, validTo: null,
};
const managementUnit = {
  ...managementCompany, id: 2, code: 'OPS', nameEn: 'Operations', label: 'Operations', parentId: 1,
  typeId: 2, typeCode: 'DIVISION',
};
const managementPosition = {
  id: 3, code: 'ENG', titleAr: null, titleFr: null, titleEn: 'Engineer', descriptionAr: null,
  descriptionFr: null, descriptionEn: null, label: 'Engineer', levelId: 5, levelCode: 'LEVEL', statusId: 1, statusCode: 'ACTIVE',
};
const managementEmployee = {
  id: 4, employeeNumber: 'E-1', firstNameAr: null, lastNameAr: null, firstNameLt: 'Fixture', lastNameLt: 'Employee',
  email: 'fixture@example.invalid', phone: '555', employeeTypeId: 6, statusCode: 'ACTIVE',
  hiredOn: managementDate, employmentEndsOn: null,
};
const managementAssignment = {
  id: 5, employeeId: 4, unitId: 2, positionId: 3, assignmentTypeId: 7,
  statusCode: 'ACTIVE', validFrom: managementDate, validTo: null,
};
const orgPage = (items: unknown[], nextAfterId: number | null = null) => ({ items, nextAfterId });

async function mockManagementIdentity(page: Page, type: () => string = () => 'HUMAN',
  actor: () => { userId: number; companyId: number; tokenId?: number } = () => ({ userId: 8, companyId: 1 })) {
  await page.route(api + '/auth/login', route => route.fulfill({ json: tokens(actor().tokenId ?? 1) }));
  await page.route(api + '/auth/logout', route => route.fulfill({ status: 204 }));
  await page.route(api + '/me/profile', route => {
    const { userId, companyId } = actor();
    return route.fulfill({ json: {
      userId, companyId, username: 'qa.operator', email: null, userTypeCode: type(), userStatusCode: 'ACTIVE',
    } });
  });
}

async function chooseOrganizationRecord(page: Page, label: string, option: string) {
  const picker = page.getByRole('combobox', { name: label, exact: true });
  await picker.click();
  await page.getByRole('listbox', { name: label, exact: true }).getByRole('option', { name: option, exact: true }).click();
}
async function chooseNamedAccount(page: Page, id: string) {
  await page.getByRole('combobox', { name: 'Named account', exact: true }).click();
  await page.getByRole('listbox', { name: 'Named account', exact: true }).locator('[role=option][data-choice-id="' + id + '"]').click();
}
async function submitManagement(page: Page, formName: string, reason = 'Synthetic correction') {
  const form = page.getByRole('form', { name: formName, exact: true });
  await form.getByLabel('Reason', { exact: true }).fill(reason);
  await form.getByRole('button', { name: 'Submit' }).click();
}

test('organization management uses admitted company records and named commands @p10603', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockManagementIdentity(page);
  await page.route('**/hyflo/api/v1/network/map/**', route => route.fulfill({ status: 403 }));
  const writes: { path: string; method: string; body: object }[] = [];
  let employee = { ...managementEmployee };
  let assignments = [{ ...managementAssignment }];
  let position = { ...managementPosition };
  let unit = { ...managementUnit };
  let privateMode: 'ok' | 'mismatch' | 'denied' | 'unavailable' = 'ok';
  const savedPersonal = { employeeId: 4, birthDate: '1994-06-15', birthPlaceAr: null, birthPlaceLt: 'Private town',
    addressAr: null, addressLt: null, birthLocalityId: 999, addressLocalityId: null, nationalityCountryId: 13 };
  let watchedLookupLocale = '';
  let expectedLanguage = 'en';
  const reads: string[] = [];
  const otherEmployee = { ...managementEmployee, id: 9, employeeNumber: 'E-9', firstNameLt: 'Other' };
  let otherPending = false;
  let otherSettled = false;
  let releaseOther!: () => void;
  const delayedOther = new Promise<void>(resolve => { releaseOther = resolve; });
  let pageHistory = false;
  let parentPending = false, parentSettled = false;
  let releaseParent!: () => void;
  const delayedParent = new Promise<void>(resolve => { releaseParent = resolve; });
  let geoPending = false, geoSettled = false;
  let releaseGeo!: () => void;
  const delayedGeo = new Promise<void>(resolve => { releaseGeo = resolve; });
  let countryPending = false, countrySettled = false;
  let releaseCountry!: () => void;
  const delayedCountry = new Promise<void>(resolve => { releaseCountry = resolve; });
  const geoRequests: string[] = [];
  const country = (id: number, label: string) => ({ id, code: 'CTR' + id, label, active: true });
  const state = (id: number, countryId: number, countryLabel: string) => ({ id, code: 'STATE' + id, label: 'Same state', active: true, countryId, countryLabel });
  const district = (id: number, stateId: number, countryId: number, countryLabel: string) =>
    ({ id, code: 'DIST' + id, label: 'District ' + id, active: true, stateId, stateLabel: 'Same state', countryId, countryLabel });
  const locality = (id: number, districtId = 31) => ({ id, code: 'CITY' + id, label: 'Sample city ' + id, active: true,
    districtId, districtLabel: 'District ' + districtId, stateId: districtId === 33 ? 22 : 21, stateLabel: 'Same state',
    countryId: districtId === 33 ? 16 : 13, countryLabel: districtId === 33 ? 'Second country' : 'Sample country' });
  await page.route(/\/hyflo\/api\/v1\/(?:me\/permissions|organization\/|platform\/positions)/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.split('/v1')[1];
    const method = request.method();
    expect(url.searchParams.get('companyId')).toBe(path.startsWith('/platform') ? null : '1');
    expect(request.headers()['accept-language']).toBe(expectedLanguage);
    if (method !== 'GET') {
      const body = request.postDataJSON();
      writes.push({ path, method, body });
      if (path === '/organization/units') return route.fulfill({ status: 201, json: unit });
      if (path === '/organization/units/2') {
        unit = { ...unit, nameEn: body.nameEn, label: body.nameEn };
        return route.fulfill({ json: unit });
      }
      if (path === '/organization/employees') return route.fulfill({ status: 201, json: employee });
      if (path.endsWith('/transfer')) {
        const transferred = { ...managementAssignment, id: 6, unitId: body.unitId, validFrom: body.effectiveOn };
        assignments = [{ ...managementAssignment, statusCode: 'ENDED', validTo: body.effectiveOn }, transferred];
        return route.fulfill({ status: 201, json: transferred });
      }
      if (path === '/organization/employees/4') {
        employee = { ...employee, firstNameLt: body.firstNameLt };
        return route.fulfill({ json: employee });
      }
      if (path.endsWith('/terminate')) {
        employee = { ...employee, statusCode: 'TERMINATED' };
        return route.fulfill({ json: employee });
      }
      if (path === '/platform/positions') return route.fulfill({ status: 201, json: position });
      if (path.endsWith('/deactivate')) {
        position = { ...position, statusCode: 'INACTIVE' };
        return route.fulfill({ json: position });
      }
      if (path === '/platform/positions/3') {
        position = { ...position, titleEn: body.titleEn, label: body.titleEn };
        return route.fulfill({ json: position });
      }
    }
    reads.push(path);
    if (path === '/me/permissions') return route.fulfill({ json: { companyId: 1, permissionCodes: ['organization.read', 'organization.manage'] } });
    if (path === '/organization/units/1') return route.fulfill({ json: managementCompany });
    if (path === '/organization/units/2') return route.fulfill({ json: unit });
    if (path === '/organization/units') {
      const search = url.searchParams.get('search');
      const after = url.searchParams.get('afterId');
      if (search === 'stale-parent') {
        parentPending = true;
        await delayedParent;
        await route.fulfill({ json: orgPage([{ ...unit, id: 91, nameEn: 'Stale parent', label: 'Stale parent' }]) }).catch(() => undefined);
        parentSettled = true;
        return;
      }
      if (search === 'forbidden-parent') return route.fulfill({ status: 403 });
      const result = after === '1' ? orgPage([unit]) : search === 'OPS' ? orgPage([unit]) :
        search === 'unsafe' ? orgPage([{ ...unit, id: 9007199254740992 }]) :
        search === 'hierarchy' ? orgPage([
          { ...unit, id: 11, code: 'ORPHAN', parentId: 99 },
          { ...unit, id: 12, code: 'CYCLE-A', parentId: 13 },
          { ...unit, id: 13, code: 'CYCLE-B', parentId: 12 },
          { ...unit, id: 14, code: 'SELF', parentId: 14 },
          { ...unit, id: 15, code: 'CHILD', parentId: 16 },
          { ...unit, id: 16, code: 'PARENT', parentId: 1 },
        ]) : orgPage([managementCompany], 1);
      return route.fulfill({ json: result });
    }
    if (path === '/organization/employees/9/assignments') {
      otherPending = true;
      await delayedOther;
      await route.fulfill({ json: orgPage([{ ...managementAssignment, id: 90, employeeId: 9 }]) }).catch(() => undefined);
      otherSettled = true;
      return;
    }
    if (path.endsWith('/assignments')) {
      if (pageHistory && assignments.length > 1) return route.fulfill({ json: url.searchParams.get('afterId') === '5'
        ? orgPage([assignments[1]]) : orgPage([assignments[0]], 5) });
      return route.fulfill({ json: orgPage(assignments) });
    }
    if (path.endsWith('/personal-details')) {
      if (privateMode === 'denied') return route.fulfill({ status: 403 });
      if (privateMode === 'unavailable') return route.fulfill({ status: 503 });
      return route.fulfill({ json: { ...savedPersonal, employeeId: privateMode === 'mismatch' ? 88 : 4 } });
    }
    if (path === '/organization/employees/4') return route.fulfill({ json: employee });
    if (path === '/organization/employees/9') return route.fulfill({ json: otherEmployee });
    if (path === '/organization/employees') return route.fulfill({ json: orgPage([employee, otherEmployee]) });
    if (path === '/platform/positions/3') return route.fulfill({ json: position });
    if (path.endsWith('/positions')) return route.fulfill({ json: orgPage([position]) });
    watchedLookupLocale = request.headers()['accept-language'];
    const catalog = path.split('/').at(-1)!;
    if (['countries', 'states', 'districts', 'localities'].includes(catalog)) {
      geoRequests.push(url.search);
      const selected = url.searchParams.get('selectedId');
      const stateId = Number(url.searchParams.get('stateId'));
      const districtId = Number(url.searchParams.get('districtId'));
      const after = Number(url.searchParams.get('afterId'));
      const term = url.searchParams.get('search') ?? '';
      if (selected) {
        expect(after).toBe(0);
        expect(stateId).toBe(0);
        expect(districtId).toBe(0);
        expect(term).toBe('');
        return route.fulfill({ json: orgPage(catalog === 'countries' && selected === '13' ? [country(13, 'Sample country')] : []) });
      }
      if (catalog === 'countries') {
        if (term === 'stale-nationality') {
          countryPending = true;
          await delayedCountry;
          await route.fulfill({ json: orgPage([country(98, 'Stale nationality')]) }).catch(() => undefined);
          countrySettled = true;
          return;
        }
        return route.fulfill({ json: orgPage([country(13, 'Sample country'), country(16, 'Second country')]
          .filter(item => item.label.toLowerCase().startsWith(term.toLowerCase()))) });
      }
      if (catalog === 'states') return route.fulfill({ json: orgPage([state(21, 13, 'Sample country'), state(22, 16, 'Second country')]) });
      if (catalog === 'districts') {
        expect([21, 22]).toContain(stateId);
        if (stateId === 22 && !geoSettled) {
          geoPending = true;
          await delayedGeo;
          await route.fulfill({ json: orgPage([district(33, 22, 16, 'Second country')]) }).catch(() => undefined);
          geoSettled = true;
          return;
        }
        return route.fulfill({ json: orgPage(stateId === 21 ? [district(31, 21, 13, 'Sample country'), district(32, 21, 13, 'Sample country')] : [district(33, 22, 16, 'Second country')]) });
      }
      expect([31, 32, 33]).toContain(districtId);
      expect(stateId).toBe(districtId === 33 ? 22 : 21);
      if (districtId === 32) return route.fulfill({ json: orgPage([locality(302, 33)]) }); // deliberately mismatched parent
      if (districtId === 33) return route.fulfill({ json: orgPage([locality(303, 33)]) });
      const rows = Array.from({ length: 102 }, (_, i) => locality(100 + i)).filter(item => item.id > after);
      return route.fulfill({ json: orgPage(rows.slice(0, 100), rows.length > 100 ? rows[99].id : null) });
    }
    const choices: Record<string, [number, string, string, boolean | null]> = {
      'position-statuses': [1, 'ACTIVE', 'Active', true],
      'unit-types': [2, 'DIVISION', 'Division', true], 'unit-statuses': [1, 'ACTIVE', 'Active', true],
      'employee-types': [6, 'PERMANENT', 'Permanent', null], 'position-levels': [5, 'LEVEL', 'Engineer level', null],
      'assignment-types': [7, 'PRIMARY', 'Primary', null],
    };
    const [id, code, label, active] = choices[path.split('/').at(-1)!];
    return route.fulfill({ json: orgPage([{ id, code, label, active }]) });
  });

  await page.goto('/login');
  await signIn(page);
  await expect(page).toHaveURL(/\/map$/);
  await expect(page.getByRole('combobox', { name: 'Operating scope' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Administration', exact: true }).click();
  await page.getByRole('link', { name: 'Organization', exact: true }).click();
  await expect(page.locator('.management-header').getByRole('heading', { name: 'Synthetic company' })).toBeVisible();
  await expect.poll(async () => {
    const title = await page.getByRole('heading', { name: 'Organization', exact: true }).boundingBox();
    const company = await page.getByRole('heading', { name: 'Synthetic company', exact: true }).boundingBox();
    return Boolean(title && company && Math.abs(title.y + title.height / 2 - company.y - company.height / 2) < 25);
  }).toBe(true);
  const primary = page.getByRole('tablist', { name: 'Organization' });
  await expect(primary.getByRole('tab')).toHaveText(['Organization units', 'Shared positions', 'Employees', 'Assignments']);
  await expect(primary.getByRole('tab', { name: 'Organization units' })).toHaveAttribute('aria-selected', 'true');
  await primary.getByRole('tab', { name: 'Organization units' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(primary.getByRole('tab', { name: 'Shared positions' })).toBeFocused();
  await expect(primary.getByRole('tab', { name: 'Organization units' })).toHaveAttribute('aria-selected', 'true');
  expect(reads.some(path => path.startsWith('/platform/positions') || path.startsWith('/organization/employees'))).toBe(false);
  const companyReads = reads.filter(path => path === '/me/permissions' || path === '/organization/units/1').length;
  await page.keyboard.press('Enter');
  await expect(primary.getByRole('tab', { name: 'Shared positions' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.management-header-context')).toHaveCount(0);
  expect(reads.filter(path => path === '/me/permissions' || path === '/organization/units/1').length).toBe(companyReads);
  await expect(page.getByRole('button', { name: 'Engineer', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'ENG — Engineer', exact: true })).toHaveCount(0);
  await primary.getByRole('tab', { name: 'Organization units' }).click();
  await page.getByRole('button', { name: 'Next page' }).click();
  const register = page.getByRole('region', { name: 'Record register', exact: true });
  const detail = page.getByRole('region', { name: 'Record details', exact: true });
  const pageSize = register.getByRole('combobox', { name: 'Page size', exact: true });
  await expect(pageSize).toHaveValue('100');
  const resizedRead = page.waitForRequest(request => {
    const url = new URL(request.url());
    return url.pathname.endsWith('/organization/units') && url.searchParams.get('limit') === '25' &&
      (!url.searchParams.get('afterId') || url.searchParams.get('afterId') === '0');
  });
  await pageSize.selectOption('25');
  await resizedRead;
  await expect(pageSize).toHaveValue('25');
  await pageSize.selectOption('100');
  await expect(register.getByRole('button', { name: 'Next page', exact: true })).toBeVisible();
  await register.getByRole('button', { name: 'Next page', exact: true }).click();
  const rootBranch = register.getByRole('button', { name: 'Expand branch: Synthetic company', exact: true });
  await expect(rootBranch).toHaveAttribute('aria-expanded', 'false');
  await expect(register.getByRole('button', { name: 'Operations', exact: true })).toHaveCount(0);
  await rootBranch.click();
  await expect(register.getByRole('button', { name: 'Collapse branch: Synthetic company', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await register.getByRole('button', { name: 'Collapse branch: Synthetic company', exact: true }).click();
  await expect(register.getByRole('button', { name: 'Operations', exact: true })).toHaveCount(0);
  await rootBranch.click();
  await register.getByRole('button', { name: 'Operations', exact: true }).click();
  const selectedHeading = detail.getByRole('heading', { name: 'Operations', exact: true });
  await expect(selectedHeading).toBeVisible();
  await expect(selectedHeading).toBeFocused();
  await expect(register.locator('.management-toolbar').getByRole('button', { name: 'Create', exact: true })).toBeVisible();
  await expect(detail.locator('.management-record-header').getByRole('button', { name: 'Amend', exact: true })).toBeVisible();
  await expect.poll(async () => {
    const left = await register.boundingBox(), right = await detail.boundingBox();
    return Boolean(left && right && left.x + left.width <= right.x + 1 && Math.abs(left.y - right.y) < 5);
  }).toBe(true);
  await detail.getByRole('button', { name: 'Amend', exact: true }).click();
  await expect(detail.getByRole('heading', { name: 'Amend Operations', exact: true })).toBeFocused();
  await expect(detail.getByLabel('Code', { exact: true })).toHaveValue('OPS');
  await expect(detail.getByLabel('Code', { exact: true })).toHaveJSProperty('readOnly', true);
  await expect(detail.getByRole('form', { name: 'Amend', exact: true }).locator('fieldset.org-fields > .management-fields-row')).toHaveCount(4);
  await expect.poll(async () => {
    const en = await detail.getByLabel('English name').boundingBox(), fr = await detail.getByLabel('French name').boundingBox();
    const ar = await detail.getByLabel('Arabic name').boundingBox();
    return Boolean(en && fr && ar && Math.abs(en.y - fr.y) < 5 && Math.abs(en.y - ar.y) < 5);
  }).toBe(true);
  await expect(detail.getByRole('heading', { name: 'General information', exact: true })).toHaveCount(0);
  await detail.getByLabel('English name').fill('Discarded draft');
  await detail.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(detail.getByRole('button', { name: 'Amend', exact: true })).toBeFocused();
  await expect(selectedHeading).toBeVisible();
  expect(writes).toHaveLength(0);
  const search = page.getByRole('textbox', { name: 'Search' });
  await search.fill('hierarchy');
  await search.press('Enter');
  const hierarchy = page.getByRole('list', { name: 'Organization units' });
  await expect(hierarchy.locator('button[data-record-id]')).toHaveText([
    'Synthetic company', 'Operations', 'Operations', 'Operations', 'Operations', 'Operations', 'Operations',
  ]);
  expect(await hierarchy.locator('button[data-record-id]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-record-id'))))
    .toEqual(['1', '16', '15', '11', '12', '13', '14']);
  await expect(hierarchy.locator('[aria-expanded]')).toHaveCount(0);
  await expect(hierarchy.getByText(/Parent chain incomplete/)).toHaveCount(1);
  await expect(hierarchy.getByText(/Parent chain contains a cycle/)).toHaveCount(3);
  await expect(hierarchy.getByText(/#99/)).toHaveCount(0);
  await expect(hierarchy.getByText(/Unavailable/)).toBeVisible();
  await search.fill('unsafe');
  await search.press('Enter');
  await expect(page.getByRole('alert').getByText('Workspace data could not be loaded.')).toBeVisible();
  await search.fill('OPS');
  await search.press('Enter');
  await page.getByRole('region', { name: 'Record register', exact: true }).getByRole('button', { name: 'Operations', exact: true }).click();
  await page.getByRole('button', { name: 'Amend' }).click();
  await page.getByLabel('English name').fill('Field operations');
  await submitManagement(page, 'Amend');
  await expect(page.getByRole('heading', { name: 'Field operations' })).toBeVisible();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByLabel('Code', { exact: true }).fill('OPS');
  await expect(page.getByRole('form', { name: 'Create', exact: true }).locator('fieldset.org-fields > .management-fields-row')).toHaveCount(4);
  await page.getByLabel('English name').fill('Field operations');
  const parent = page.getByRole('combobox', { name: 'Parent unit', exact: true });
  await expect(parent).toHaveCount(1);
  await expect(page.locator('select[name=parentId]')).toHaveCount(0);
  await expect.poll(async () => {
    const en = await page.getByLabel('English name').boundingBox(), fr = await page.getByLabel('French name').boundingBox();
    const ar = await page.getByLabel('Arabic name').boundingBox(), reason = await page.getByLabel('Reason').boundingBox();
    return Boolean(en && fr && ar && reason && Math.abs(en.y - fr.y) < 5 && Math.abs(en.y - ar.y) < 5 && reason.width > en.width * 2);
  }).toBe(true);
  await parent.fill('unselected');
  await page.getByLabel('Reason', { exact: true }).fill('Synthetic correction');
  await page.getByLabel('Unit type', { exact: true }).selectOption('2');
  await page.getByLabel('Status', { exact: true }).selectOption('1');
  await page.getByRole('form', { name: 'Create', exact: true }).getByRole('button', { name: 'Submit' }).click();
  expect(writes).toHaveLength(1);
  await parent.fill('stale-parent');
  await expect.poll(() => parentPending).toBe(true);
  await parent.fill('');
  const parentResults = page.getByRole('listbox', { name: 'Parent unit' });
  await expect(parentResults.getByRole('option', { name: 'Synthetic company' })).toBeVisible();
  await parentResults.locator('..').getByRole('button', { name: 'Next page' }).click();
  await expect(parentResults.getByRole('option', { name: 'Field operations' })).toBeVisible();
  await parent.fill('new-search');
  await expect(parentResults.getByRole('option', { name: 'Synthetic company' })).toBeVisible();
  await parent.press('ArrowDown');
  await parent.press('Enter');
  await expect(page.locator('input[name=parentId]')).toHaveValue('1');
  releaseParent();
  await expect.poll(() => parentSettled).toBe(true);
  await parent.click();
  await expect(parentResults.getByRole('option', { name: 'Stale parent' })).toHaveCount(0);
  await expect(page.locator('input[name=parentId]')).toHaveValue('1');
  await parent.press('Escape');
  await page.getByLabel('Unit type', { exact: true }).selectOption('2');
  await page.getByLabel('Status', { exact: true }).selectOption('1');
  await submitManagement(page, 'Create');
  await expect(page.getByRole('heading', { name: 'Field operations' })).toBeVisible();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('combobox', { name: 'Parent unit', exact: true }).fill('forbidden-parent');
  await expect(page.getByRole('alert').filter({ hasText: 'This data is unavailable to your account.' })).toBeVisible();
  await expect(page.getByRole('form', { name: 'Create', exact: true })).toHaveCount(0);
  expect(writes).toHaveLength(2);

  await page.getByRole('tab', { name: 'Employees', exact: true }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByLabel('Employee number').fill('E-1');
  await page.getByLabel('Latin given name').fill('Fixture');
  await page.getByLabel('Latin surname').fill('Employee');
  await page.getByLabel('Email', { exact: true }).fill('fixture@example.invalid');
  await page.getByLabel('Phone', { exact: true }).fill('555');
  await page.getByLabel('Employee type').selectOption('6');
  await chooseOrganizationRecord(page, 'Organization unit', 'Synthetic company');
  await chooseOrganizationRecord(page, 'Position', 'Engineer');
  await page.getByLabel('Assignment type').selectOption('7');
  const employeeForm = page.getByRole('form', { name: 'Create', exact: true });
  await expect(employeeForm.locator('fieldset.org-fields > .management-fields-row')).toHaveCount(4);
  await expect(employeeForm.getByLabel('Status', { exact: true })).toHaveJSProperty('readOnly', true);
  await expect.poll(async () => {
    const fields = await Promise.all(['Latin given name', 'Latin surname', 'Arabic given name', 'Arabic surname']
      .map(name => employeeForm.getByLabel(name, { exact: true }).boundingBox()));
    return fields.every(box => box && Math.abs(box.y - fields[0]!.y) < 5);
  }).toBe(true);
  const birth = employeeForm.getByRole('group', { name: 'Birth locality', exact: true });
  const residence = employeeForm.getByRole('group', { name: 'Residence locality', exact: true });
  const stateSelect = birth.getByLabel('State', { exact: true });
  const districtSelect = birth.getByLabel('District', { exact: true });
  const localitySelect = birth.locator('select[name=birthLocalityId]');
  await expect(districtSelect).toBeDisabled();
  await expect(localitySelect).toBeDisabled();
  await stateSelect.selectOption({ label: 'Same state — Second country' });
  await expect.poll(() => geoPending).toBe(true);
  await stateSelect.selectOption({ label: 'Same state — Sample country' });
  await districtSelect.selectOption('31');
  await localitySelect.selectOption({ label: 'Sample city 201' });
  await expect(localitySelect).toHaveValue('201');
  expect(geoRequests.some(query => new URLSearchParams(query).get('afterId') === '199')).toBe(true);
  await expect(residence.getByLabel('District', { exact: true })).toBeDisabled();
  releaseGeo();
  await expect.poll(() => geoSettled).toBe(true);
  await expect(districtSelect.locator('option[value="33"]')).toHaveCount(0);
  await districtSelect.selectOption('32');
  await expect(birth.getByRole('alert')).toContainText('Workspace data could not be loaded.');
  await expect(employeeForm.getByRole('button', { name: 'Submit' })).toBeDisabled();
  await districtSelect.selectOption('31');
  await localitySelect.selectOption('201');
  await residence.getByLabel('State', { exact: true }).selectOption('22');
  await residence.getByLabel('District', { exact: true }).selectOption('33');
  await residence.locator('select[name=addressLocalityId]').selectOption('303');
  await expect(localitySelect).toHaveValue('201');
  const nationality = employeeForm.getByRole('combobox', { name: 'Nationality', exact: true });
  await nationality.fill('stale-nationality');
  await expect(employeeForm.getByRole('button', { name: 'Submit' })).toBeDisabled();
  await expect.poll(() => countryPending).toBe(true);
  await nationality.fill('Second');
  const nationalityList = employeeForm.getByRole('listbox', { name: 'Nationality', exact: true });
  await nationalityList.getByRole('option', { name: 'Second country', exact: true }).click();
  releaseCountry();
  await expect.poll(() => countrySettled).toBe(true);
  await expect(nationality).toHaveValue('Second country');
  await nationality.click();
  await expect(nationalityList.getByRole('option', { name: 'Stale nationality' })).toHaveCount(0);
  await nationality.press('Escape');
  await expect(employeeForm.getByRole('region', { name: 'Personal details' }).getByRole('button', { name: 'Next page' })).toHaveCount(0);
  // The existing create fixture intentionally omits optional personal values.
  await birth.getByRole('button', { name: 'Clear selection' }).click();
  await residence.getByRole('button', { name: 'Clear selection' }).click();
  await nationality.locator('..').locator('..').getByRole('button', { name: 'Clear selection' }).click();
  await submitManagement(page, 'Create');
  await expect(page.getByRole('heading', { name: 'Assignment history' })).toBeVisible();
  await page.getByRole('button', { name: 'Amend' }).click();
  await expect(page.getByLabel('Birthplace (Latin)')).toHaveValue('Private town');
  await expect(page.locator('select[name=birthLocalityId]')).toHaveValue('999');
  const employeeAmend = page.getByRole('form', { name: 'Amend', exact: true });
  await expect(employeeAmend.locator('fieldset.org-fields > .management-fields-row')).toHaveCount(4);
  await expect(employeeAmend.getByLabel('Employee number')).toHaveValue('E-1');
  await expect(employeeAmend.getByLabel('Employee number')).toHaveJSProperty('readOnly', true);
  await expect(employeeAmend.getByRole('region', { name: 'Current placement' })).toContainText('Engineer');
  await expect(employeeAmend.getByRole('combobox', { name: 'Nationality', exact: true })).toHaveValue('Sample country');
  const savedBirth = employeeAmend.getByRole('group', { name: 'Birth locality', exact: true });
  await savedBirth.getByLabel('State', { exact: true }).selectOption('21');
  await expect(employeeAmend.getByRole('button', { name: 'Submit' })).toBeDisabled();
  await savedBirth.getByRole('button', { name: 'Clear selection' }).click();
  await expect(employeeAmend.getByLabel(/Confirm removal/)).toBeVisible();
  await employeeAmend.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Amend' }).click();
  await expect(page.locator('select[name=birthLocalityId]')).toHaveValue('999');
  await expect(page.getByText('Record ID', { exact: true })).toHaveCount(0);
  await page.getByLabel('Latin given name').fill('Updated');
  await submitManagement(page, 'Amend');
  await expect(page.getByRole('heading', { name: 'Updated Employee' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Assignment history' }).locator('[data-assignment="5"]')).toContainText('ACTIVE');
  for (const mode of ['mismatch', 'unavailable', 'denied'] as const) {
    privateMode = mode;
    await page.getByRole('button', { name: 'E-9 — Other Employee' }).click();
    await expect(page.getByRole('alert').filter({ hasText: mode === 'denied' ?
      'This data is unavailable to your account.' : 'Workspace data could not be loaded.' })).toBeVisible();
    await expect(page.getByText('Private town')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Amend', disabled: false })).toHaveCount(0);
    if (mode === 'denied') await page.getByRole('button', { name: 'Refresh access and records' }).click();
    privateMode = 'ok';
    await page.getByRole('button', { name: 'E-1 — Updated Employee' }).click();
    await expect(page.getByText('Private town')).toBeVisible();
  }
  const beforeAssignments = reads.filter(path => path.endsWith('/assignments')).length;
  await primary.getByRole('tab', { name: 'Assignments' }).click();
  const assignmentPanel = page.getByRole('tabpanel', { name: 'Assignments' });
  await expect(assignmentPanel.getByRole('button', { name: 'E-9 — Other Employee' })).toBeVisible();
  await expect(assignmentPanel.getByRole('heading', { name: 'Assignment history' })).toHaveCount(0);
  expect(reads.filter(path => path.endsWith('/assignments')).length).toBe(beforeAssignments);
  await assignmentPanel.getByRole('button', { name: 'E-9 — Other Employee' }).click();
  await expect.poll(() => otherPending).toBe(true);
  await assignmentPanel.getByRole('button', { name: 'E-1 — Updated Employee' }).click();
  const historyTable = assignmentPanel.getByRole('table', { name: 'Assignment history' });
  const historyRow = (id: number) => historyTable.locator('[data-assignment="' + id + '"]');
  await expect(historyRow(5)).toContainText('ACTIVE');
  releaseOther();
  await expect.poll(() => otherSettled).toBe(true);
  await expect(historyRow(90)).toHaveCount(0);
  await expect(historyRow(5)).toContainText(managementDate);
  await primary.getByRole('tab', { name: 'Employees' }).click();
  await page.getByRole('button', { name: 'E-1 — Updated Employee' }).click();
  await page.getByRole('button', { name: 'View assignments' }).click();
  await expect(primary.getByRole('tab', { name: 'Assignments' })).toHaveAttribute('aria-selected', 'true');
  await expect(assignmentPanel.getByRole('heading', { name: 'Updated Employee' })).toBeVisible();
  await expect(assignmentPanel.getByRole('button', { name: 'Create', exact: true })).toHaveCount(0);
  await expect(assignmentPanel.getByRole('button', { name: 'Amend', exact: true })).toHaveCount(0);
  pageHistory = true;
  await page.getByRole('button', { name: 'Transfer assignment' }).click();
  await chooseOrganizationRecord(page, 'Organization unit', 'Synthetic company');
  await chooseOrganizationRecord(page, 'Position', 'Engineer');
  await page.getByLabel('Assignment type').selectOption('7');
  await submitManagement(page, 'Transfer assignment');
  await expect(historyRow(5)).toContainText('ENDED');
  await assignmentPanel.getByRole('button', { name: 'Next page' }).click();
  await expect(historyRow(6)).toContainText('ACTIVE');
  await expect(historyRow(6)).toContainText(assignments[1].validFrom);
  await primary.getByRole('tab', { name: 'Employees' }).click();
  await page.getByRole('button', { name: 'E-1 — Updated Employee' }).click();
  await page.getByRole('button', { name: 'Terminate employment' }).click();
  await page.getByRole('form', { name: 'Terminate employment' }).getByRole('checkbox').check();
  await submitManagement(page, 'Terminate employment');
  await expect(page.getByRole('definition').getByText('TERMINATED')).toBeVisible();

  await page.getByRole('tab', { name: 'Shared positions' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByLabel('Code', { exact: true }).fill('ENG');
  await page.getByLabel('English title').fill('Engineer');
  await expect(page.getByRole('form', { name: 'Create', exact: true }).locator('fieldset.org-fields > .management-fields-row')).toHaveCount(3);
  await expect.poll(async () => {
    const en = await page.getByLabel('English title').boundingBox(), fr = await page.getByLabel('French title').boundingBox();
    const ar = await page.getByLabel('Arabic title').boundingBox();
    return Boolean(en && fr && ar && Math.abs(en.y - fr.y) < 5 && Math.abs(en.y - ar.y) < 5);
  }).toBe(true);
  await page.getByLabel('Position level').selectOption('5');
  await submitManagement(page, 'Create');
  await expect(page.getByRole('heading', { name: 'Engineer' })).toBeVisible();
  await page.getByRole('button', { name: 'Amend' }).click();
  await expect(page.getByLabel('Code', { exact: true })).toHaveValue('ENG');
  await expect(page.getByLabel('Code', { exact: true })).toHaveJSProperty('readOnly', true);
  await expect(page.getByRole('form', { name: 'Amend', exact: true }).locator('fieldset.org-fields > .management-fields-row')).toHaveCount(3);
  await page.getByLabel('English title').fill('Engineer II');
  await submitManagement(page, 'Amend');
  await expect(page.getByRole('heading', { name: 'Engineer II' })).toBeVisible();
  await page.getByRole('button', { name: 'Deactivate position' }).click();
  await page.getByRole('form', { name: 'Deactivate position' }).getByRole('checkbox').check();
  await submitManagement(page, 'Deactivate position');
  await expect(page.getByRole('definition').getByText('INACTIVE')).toBeVisible();
  expect(watchedLookupLocale).toBe('en');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Engineer II', exact: true }).click();
  await expect(detail.getByRole('heading', { name: 'Engineer II', exact: true })).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await detail.getByRole('button', { name: 'Amend', exact: true }).click();
  await expect(detail.getByRole('form', { name: 'Amend', exact: true })).toBeVisible();
  await detail.getByRole('button', { name: 'Cancel', exact: true }).click();
  await detail.getByRole('button', { name: 'Back to records', exact: true }).click();
  await expect(register.getByRole('button', { name: 'Engineer II', exact: true })).toBeFocused();
  expectedLanguage = 'fr';
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('fr');
  await page.getByRole('button', { name: 'Créer', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Niveau du poste' })).toBeVisible();
  await expect.poll(() => watchedLookupLocale).toBe('fr');
  await expect(page.getByRole('tab', { name: 'Affectations', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expectedLanguage = 'ar';
  await page.getByRole('combobox', { name: 'Langue', exact: true }).selectOption('ar');
  await expect(page.getByRole('tab', { name: 'التعيينات', exact: true })).toBeVisible();
  await expect(page.getByRole('form', { name: 'إنشاء', exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.dir === 'rtl' && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(writes.map(({ path, method }) => method + ' ' + path)).toEqual([
    'PUT /organization/units/2', 'POST /organization/units', 'POST /organization/employees',
    'PUT /organization/employees/4', 'POST /organization/employees/4/assignments/transfer',
    'POST /organization/employees/4/terminate', 'POST /platform/positions', 'PUT /platform/positions/3',
    'POST /platform/positions/3/deactivate',
  ]);
  expect(writes[0].body).toEqual({ nameAr: null, nameFr: null, nameEn: 'Field operations', reason: 'Synthetic correction' });
  expect(writes[1].body).toEqual({ code: 'OPS', nameAr: null, nameFr: null, nameEn: 'Field operations', parentId: 1,
    typeId: 2, statusId: 1, validTo: null, reason: 'Synthetic correction' });
  expect(writes[2].body).toEqual({ employeeNumber: 'E-1', firstNameAr: null, lastNameAr: null, firstNameLt: 'Fixture', lastNameLt: 'Employee',
    email: 'fixture@example.invalid', phone: '555', employeeTypeId: 6, hiredOn: new Date().toISOString().slice(0, 10),
    employmentEndsOn: null, unitId: 1, positionId: 3, assignmentTypeId: 7, reason: 'Synthetic correction' });
  expect(writes[3].body).toEqual({ firstNameAr: null, lastNameAr: null, firstNameLt: 'Updated', lastNameLt: 'Employee',
    email: 'fixture@example.invalid', phone: '555', employeeTypeId: 6, reason: 'Synthetic correction' });
  expect(writes[4].body).toEqual({ unitId: 1, positionId: 3, assignmentTypeId: 7,
    effectiveOn: assignments[1].validFrom, reason: 'Synthetic correction' });
  expect(writes[5].body).toEqual({ reason: 'Synthetic correction' });
  expect(writes[6].body).toEqual({ code: 'ENG', titleAr: null, titleFr: null, titleEn: 'Engineer', descriptionAr: null,
    descriptionFr: null, descriptionEn: null, positionLevelId: 5, reason: 'Synthetic correction' });
  expect(writes[7].body).toEqual({ titleAr: null, titleFr: null, titleEn: 'Engineer II', descriptionAr: null,
    descriptionFr: null, descriptionEn: null, positionLevelId: 5, reason: 'Synthetic correction' });
  expect(writes[8].body).toEqual({ reason: 'Synthetic correction' });
});

test('organization admission and appointments clear protected state and never replay commands @p10603', async ({ page }) => {
  let userType = 'HUMAN';
  let actorCompany = 1;
  let actorId = 8;
  let tokenId = 1;
  await mockManagementIdentity(page, () => userType, () => ({ userId: actorId, companyId: actorCompany, tokenId }));
  let latestCompany = '';
  let permissionReads = 0;
  let permissionMode: 'allowed' | 'delayed' | 'denied' | 'mismatch' = 'allowed';
  let platformStatus = 403;
  let directoryRead = 0;
  let assignmentDenied = false;
  const commands: string[] = [];
  let delayedPermissionRequested = false;
  let delayedPermissionSettled = false;
  let releasePermission!: () => void;
  const delayedPermission = new Promise<void>(resolve => { releasePermission = resolve; });
  await page.route(/\/hyflo\/api\/v1\/(?:me\/permissions|organization\/|platform\/|identity\/users)/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.split('/v1')[1];
    const company = url.searchParams.get('companyId');
    if (path === '/me/permissions') {
      latestCompany = company ?? '';
      permissionReads++;
      expect(company).toBe(String(actorCompany));
      expect(request.headers().authorization).toBe('Bearer fixture-access-' + tokenId);
      if (permissionMode === 'delayed') {
        delayedPermissionRequested = true;
        const admittedCompany = actorCompany;
        await delayedPermission;
        await route.fulfill({ json: { companyId: admittedCompany, permissionCodes: ['organization.read', 'organization.manage'] } }).catch(() => undefined);
        delayedPermissionSettled = true;
        return;
      }
      if (permissionMode === 'denied') return route.fulfill({ status: 403 });
      return route.fulfill({ json: { companyId: permissionMode === 'mismatch' ? actorCompany + 1 : actorCompany,
        permissionCodes: ['organization.read', 'organization.manager'] } });
    }
    if (path.startsWith('/organization/')) {
      expect(company).toBe(String(actorCompany));
      expect(request.headers().authorization).toBe('Bearer fixture-access-' + tokenId);
      expect(path).not.toMatch(/personal-details|lookups\/(countries|states|districts|localities)/);
      directoryRead++;
      if (actorCompany === 7) {
        const root = { ...managementCompany, id: 7, code: 'OTHER', nameEn: 'Other synthetic company', label: 'Other synthetic company' };
        const unit = { ...managementUnit, id: 19, parentId: 7, code: 'OTHER_OPS', nameEn: 'Other operations', label: 'Other operations' };
        expect(['/organization/units/7', '/organization/units']).toContain(path);
        return route.fulfill({ json: path === '/organization/units/7' ? root : orgPage([unit]) });
      }
      if (path === '/organization/employees') return route.fulfill({ json: orgPage([managementEmployee]) });
      if (path === '/organization/employees/4') return route.fulfill({ json: managementEmployee });
      if (path === '/organization/employees/4/assignments') return assignmentDenied
        ? route.fulfill({ status: 403 }) : route.fulfill({ json: orgPage([]) });
      return route.fulfill({ json: path === '/organization/units/1' ? managementCompany : orgPage([managementUnit]) });
    }
    if (path === '/identity/users') {
      expect(company).toBe('1');
      expect(url.searchParams.get('userTypeCode')).toBe('HUMAN');
      const candidate = { username: 'named.employee', companyId: 1, userTypeCode: 'HUMAN', userStatusCode: 'ACTIVE' };
      return route.fulfill({ json: [
        { ...candidate, id: 8, username: 'qa.operator' },
        { ...candidate, id: 9, username: 'service.account', userTypeCode: 'SERVICE' },
        { ...candidate, id: 10 },
      ] });
    }
    if (path === '/platform/roles') return route.fulfill({ json: [
      { id: 20, code: 'EXTRA_PERMISSION', displayName: 'Unprepared role', enabled: true, platformRole: false },
      { id: 21, code: 'ORG_ROLE', displayName: 'Organization manager', enabled: true, platformRole: false },
      { id: 22, code: 'POS_ROLE', displayName: 'Position manager', enabled: true, platformRole: true },
    ] });
    if (/^\/platform\/roles\/\d+\/permissions$/.test(path)) {
      const prefix = path.includes('/22/') ? 'platform-position' : 'organization';
      const bundle = [{ id: 1, code: prefix + '.read' }, { id: 2, code: prefix + '.manage' }];
      if (path.includes('/20/')) bundle.push({ id: 3, code: 'other.read' });
      return route.fulfill({ json: bundle });
    }
    if (path.endsWith('-manager-initialize')) {
      commands.push(path);
      const platform = path.includes('position-manager');
      const roleId = platform ? 22 : 21;
      expect(company).toBe(platform ? null : '1');
      expect(request.postDataJSON()).toEqual({ roleId, reason: 'Synthetic correction' });
      return route.fulfill({ status: 201, json: {
        id: 50 + roleId, userId: 10, roleId, roleCode: platform ? 'POS_ROLE' : 'ORG_ROLE',
        companyId: 1, scopeType: 'GLOBAL', grantedBy: 8, reason: 'Synthetic correction',
        validFrom: '2024-06-01T00:00:00Z', validTo: null, revokedAt: null, revokedBy: null,
      } });
    }
    if (path.endsWith('/deactivate')) {
      commands.push(path);
      if (platformStatus === 503) return route.abort('timedout');
      return route.fulfill({ status: platformStatus });
    }
    if (path === '/platform/positions/3') return route.fulfill({ json: managementPosition });
    return route.fulfill({ json: orgPage([managementPosition]) });
  });

  await page.goto('/management');
  await signIn(page);
  await expect(page).toHaveURL(/\/management$/);
  await page.getByRole('button', { name: 'Expand branch: Synthetic company', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Record register', exact: true }).getByRole('button', { name: 'Operations', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Assignments' }).click();
  await page.getByRole('button', { name: 'E-1 — Fixture Employee' }).click();
  await expect(page.getByRole('heading', { name: 'Assignment history' })).toBeVisible();
  await expect(page.getByText('No records on this page.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Transfer assignment' })).toHaveCount(0);
  assignmentDenied = true;
  await page.getByRole('button', { name: 'Refresh access and records' }).click();
  await page.getByRole('button', { name: 'E-1 — Fixture Employee' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'This data is unavailable to your account.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'E-1 — Fixture Employee' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Assignment history' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Organization units' }).click();
  await page.getByRole('button', { name: 'Expand branch: Synthetic company', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Record register', exact: true }).getByRole('button', { name: 'Operations', exact: true })).toBeVisible();
  await expect(page.locator('.management-header').getByRole('heading', { name: 'Synthetic company', exact: true })).toBeVisible();
  await expect(page.locator('input[name=companyId], input[name=company]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open company', exact: true })).toHaveCount(0);
  expect(latestCompany).toBe('1');
  const beforeDeniedRead = directoryRead;
  permissionMode = 'delayed';
  await page.getByRole('button', { name: 'Refresh access and records' }).click();
  await expect.poll(() => delayedPermissionRequested).toBe(true);
  permissionMode = 'denied';
  await page.getByRole('button', { name: 'Refresh access and records' }).click();
  await expect(page.getByText('This data is unavailable to your account.')).toBeVisible();
  releasePermission();
  await expect.poll(() => delayedPermissionSettled).toBe(true);
  await expect(page.getByRole('region', { name: 'Record register', exact: true }).getByRole('button', { name: 'Operations', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toHaveCount(0);
  expect(directoryRead).toBe(beforeDeniedRead);
  permissionMode = 'mismatch';
  await page.getByRole('button', { name: 'Refresh access and records' }).click();
  await expect(page.getByRole('alert')).toContainText('could not be loaded');
  await expect(page.getByRole('region', { name: 'Record register', exact: true }).getByRole('button', { name: 'Operations', exact: true })).toHaveCount(0);
  expect(directoryRead).toBe(beforeDeniedRead);
  permissionMode = 'allowed';

  await page.getByRole('button', { name: 'First manager appointments' }).click();
  for (const name of ['First organization manager', 'First shared position manager', 'First shared party manager',
    'First facility manager', 'First network manager', 'First equipment manager']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('combobox', { name: 'Named account', exact: true }).click();
  await expect(page.getByRole('listbox', { name: 'Named account' }).locator('[data-choice-id="10"]')).toBeVisible();
  await expect(page.getByRole('option', { name: 'service.account' })).toHaveCount(0);
  const appointmentForm = page.getByRole('form', { name: 'First manager appointments' });
  await chooseNamedAccount(page, '10');
  await appointmentForm.getByLabel('Prepared role').selectOption('20');
  await expect(page.getByText('A prepared role with the exact permissions is required.')).toBeVisible();
  await expect(appointmentForm.getByRole('button', { name: 'Submit' })).toHaveCount(0);
  await appointmentForm.getByLabel('Prepared role').selectOption('21');
  await appointmentForm.getByRole('checkbox', { name: /named.employee/ }).check();
  await submitManagement(page, 'First manager appointments');
  await expect(page.getByText('Server confirmed the action. ORG_ROLE · #71')).toBeVisible();
  await page.getByRole('button', { name: 'First shared position manager' }).click();
  await chooseNamedAccount(page, '10');
  await appointmentForm.getByLabel('Prepared role').selectOption('22');
  await appointmentForm.getByRole('checkbox', { name: /named.employee/ }).check();
  await submitManagement(page, 'First manager appointments');
  await expect(page.getByText('Server confirmed the action. POS_ROLE · #72')).toBeVisible();

  await page.getByRole('tab', { name: 'Shared positions' }).click();
  for (const [status, message] of [
    [403, 'This data is unavailable to your account.'],
    [401, /The server rejected the session/],
    [503, /The outcome is unknown/],
  ] as const) {
    platformStatus = status;
    const positions = page.getByRole('tabpanel', { name: 'Shared positions', exact: true });
    await positions.getByRole('button', { name: 'Engineer', exact: true }).click();
    await positions.getByRole('button', { name: 'Deactivate position', exact: true }).click();
    await page.getByRole('form', { name: 'Deactivate position' }).getByRole('checkbox').check();
    await submitManagement(page, 'Deactivate position');
    await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Engineer' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Create', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Refresh access and records' }).click();
  }
  expect(commands).toEqual([
    '/identity/users/10/role-grants/organization-manager-initialize',
    '/identity/users/10/platform-role-grants/position-manager-initialize',
    '/platform/positions/3/deactivate', '/platform/positions/3/deactivate', '/platform/positions/3/deactivate',
  ]);
  const admittedReads = directoryRead;
  const admittedPermissions = permissionReads;
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  actorCompany = 0;
  actorId = 18;
  tokenId = 2;
  await page.goto('/management');
  await signIn(page);
  await expect(page.getByRole('alert')).toContainText('could not be loaded');
  await expect(page.getByRole('tablist', { name: 'Organization' })).toHaveCount(0);
  expect(directoryRead).toBe(admittedReads);
  expect(permissionReads).toBe(admittedPermissions);
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  actorCompany = 7;
  tokenId = 3;
  await page.goto('/management');
  await signIn(page);
  await expect(page.locator('.management-header').getByRole('heading', { name: 'Other synthetic company', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Expand branch: Other synthetic company', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Other operations', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Record register', exact: true }).getByRole('button', { name: 'Operations', exact: true })).toHaveCount(0);
  await expect(page.locator('input[name=companyId], input[name=company]')).toHaveCount(0);
  expect(latestCompany).toBe('7');
  const otherReads = directoryRead;
  const otherPermissions = permissionReads;
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  userType = 'SERVICE';
  tokenId = 4;
  await page.goto('/management');
  await signIn(page);
  await expect(page.getByText('Management requires a human account.')).toBeVisible();
  expect(directoryRead).toBe(otherReads);
  expect(permissionReads).toBe(otherPermissions);
});

const identityUser = { id: 11, username: 'worker', email: 'worker@example.invalid', companyId: 1, userTypeCode: 'HUMAN', userStatusCode: 'PENDING' };
const identityRole = { id: 22, code: 'EDITOR', displayName: 'Editor', enabled: true, platformRole: true };
const identityDate = '2026-01-01T00:00:00Z';
const identityInterval = { validFrom: identityDate, validTo: null, revokedAt: null, grantedBy: 8, revokedBy: null };
const identityGrant = { ...identityInterval, id: 44, roleId: 22, roleCode: 'EDITOR', reason: 'Operations' };

function identityControls(page: Page) {
  const root = page.locator('.identity');
  const tab = (name: string) => root.getByRole('tab', { name, exact: true });
  const click = (name: string | RegExp) => root.getByRole('button', { name, exact: true }).click();
  const view = (value: string) => root.getByRole('combobox', { name: 'View', exact: true }).selectOption(value);
  async function submit(name: string, fields: Record<string, string> = {}, success = true) {
    await click(name);
    const form = root.getByRole('form', { name, exact: true });
    for (const [key, value] of Object.entries(fields)) {
      const input = form.locator('[name=' + key + ']');
      if (await input.evaluate(element => element.tagName === 'SELECT')) await input.selectOption(value);
      else await input.fill(value);
    }
    if (await form.locator('[name=reason]').count()) await form.locator('[name=reason]').fill('Operations');
    await form.getByRole('checkbox').check();
    await form.getByRole('button', { name: 'Submit' }).click();
    if (success) {
      await expect(form).toHaveCount(0);
      await expect(root.getByText('Server confirmed the action.')).toBeVisible();
    }
  }
  return { root, tab, click, view, submit };
}

test('Identity company admission, credentials, employee links and scoped grants @p10604', async ({ page }) => {
  const company = 7;
  let userType = 'HUMAN';
  let tokenId = 1;
  await mockManagementIdentity(page, () => userType, () => ({ userId: 8, companyId: company, tokenId }));
  const { root, tab, click, submit } = identityControls(page);
  const codes = ['user.read','user.create','user.activate','user.suspend','user.reactivate','credential.initialize',
    'credential.reset','login-session.revoke','user-employee.read','user-employee.associate','user-role-grant.read',
    'user-role-grant.assign','user-role-grant.revoke','identity-catalog.read'];
  const user = { ...identityUser, companyId: company };
  const password = 'synthetic-credential-only';
  const writes: string[] = [];
  let linked: number | null = null;
  let grant: object | undefined;
  let reads = 0;
  let catalogReads = 0;
  let catalogMode: 'valid' | 'malformed' | 'denied' = 'valid';
  let catalogAllowed = true;
  let statusFilter: string | null = null;
  let permissionMode: 'allowed' | 'mismatch' | 'denied' = 'allowed';
  await page.route(api + '/me/permissions*', route => {
    expect(new URL(route.request().url()).searchParams.get('companyId')).toBe(String(company));
    if (permissionMode === 'denied') return route.fulfill({ status: 403 });
    return route.fulfill({ json: { companyId: permissionMode === 'mismatch' ? company + 1 : company,
      permissionCodes: catalogAllowed ? codes : codes.filter(code => code !== 'identity-catalog.read') } });
  });
  await page.route(api + '/identity/user-statuses*', route => {
    catalogReads++;
    expect(new URL(route.request().url()).searchParams.get('companyId')).toBe(String(company));
    if (catalogMode === 'denied') return route.fulfill({ status: 403 });
    return route.fulfill({ json: catalogMode === 'malformed' ? [{ id: 1, code: 'ACTIVE' }] : [
      { id: 1, code: 'PENDING', displayName: 'Awaiting activation' },
      { id: 2, code: 'ACTIVE', displayName: 'Enabled account' },
    ] });
  });
  await page.route(api + '/identity/users**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.split('/identity/users')[1];
    expect(url.searchParams.get('companyId')).toBe(String(company));
    const system = url.searchParams.get('pipelineSystemId');
    if (request.method() === 'GET') {
      reads++;
      if (!path) {
        statusFilter = url.searchParams.get('userStatusCode');
        if (url.searchParams.get('usernamePrefix') === 'wo' || url.searchParams.get('afterId') === '100')
          return route.fulfill({ json: [{ ...user, id: 111 }] });
        return route.fulfill({ json: Array.from({ length: 100 }, (_, index) => ({ ...user, id: index + 1 })) });
      }
      if (path === '/11/employee') return route.fulfill({ json: { userId: 11, employeeId: linked } });
      if (path === '/11/role-grants') return route.fulfill({ json: grant ? [grant] : [] });
      return route.fulfill({ json: user });
    }
    writes.push(path);
    const body = request.postData() ? request.postDataJSON() : null;
    if (!path) {
      expect(body).toEqual({ username: 'worker', email: user.email, userTypeCode: 'HUMAN', reason: 'Operations' });
      return route.fulfill({ status: 201, json: user });
    }
    if (path.endsWith('/activate')) {
      user.userStatusCode = 'ACTIVE';
      return route.fulfill({ json: user });
    }
    if (path.includes('/credential/')) expect(body).toEqual({ password, reason: 'Operations' });
    if (path.endsWith('/link')) { expect(body.employeeId).toBe(9); linked = 9; }
    if (path.endsWith('/unlink')) linked = null;
    if (path === '/11/role-grants') {
      expect(body).toEqual({ roleId: 22, validTo: '2099-01-01T10:30:00Z', reason: 'Operations' });
      grant = { ...identityGrant, userId: 11, companyId: company, validTo: body.validTo,
        scopeType: system ? 'PIPELINE_SYSTEM' : 'GLOBAL', pipelineSystemId: system ?? undefined };
      return route.fulfill({ status: 201, json: grant });
    }
    if (path.endsWith('/44/revoke')) { expect(body).toBeNull(); grant = undefined; }
    return route.fulfill({ status: 204 });
  });
  await page.goto('/management');
  await signIn(page);
  const administration = page.locator('#desktop-nav [data-group=administration] > button');
  await expect(administration).toHaveAttribute('aria-expanded', 'true');
  await page.locator('#desktop-nav').getByRole('link', { name: 'Identity and Access', exact: true }).click();
  await expect(root.getByText('Current company ID: 7', { exact: true })).toBeVisible();
  await expect(root.locator('input[name=company], input[name=companyId]')).toHaveCount(0);
  await expect(root.getByRole('button', { name: 'Open company', exact: true })).toHaveCount(0);
  await expect(root.getByRole('tab')).toHaveText(['Users', 'Groups', 'Roles', 'Permissions', 'Security History']);
  await expect(tab('Users')).toHaveAttribute('aria-selected', 'true');
  await expect(root.getByRole('tabpanel', { name: 'Users' })).toBeVisible();
  await tab('Users').focus();
  await tab('Users').press('ArrowRight');
  await expect(tab('Groups')).toBeFocused();
  await expect(tab('Users')).toHaveAttribute('aria-selected', 'true');
  await tab('Groups').press('End');
  await expect(tab('Security History')).toBeFocused();
  await tab('Security History').press('Home');
  await expect(tab('Users')).toBeFocused();
  const status = root.locator('[name=userStatusCode]');
  await expect(status.locator('option[value=ACTIVE]')).toHaveText('Enabled account');
  await expect(status.locator('option[value=SUSPENDED]')).toHaveCount(0);
  await status.selectOption('ACTIVE');
  await click('Search');
  await expect.poll(() => statusFilter).toBe('ACTIVE');
  await click('Clear filters');
  await expect.poll(() => statusFilter).toBeNull();
  await click('Next page');
  await expect(root.getByText('#111 · worker')).toBeVisible();
  await root.locator('[name=usernamePrefix]').fill('wo');
  await click('Search');
  await expect(root.getByText('#111 · worker')).toBeVisible();
  await submit('Create account', { username: user.username, email: user.email });
  await submit('Initialize password', { password, repeat: password });
  await expect(root.locator('input[type=password]')).toHaveCount(0);
  await submit('Activate');
  await expect(root.getByRole('button', { name: 'Disable' })).toHaveCount(0);
  await submit('Reset password', { password, repeat: password });
  await submit('Revoke sessions');
  await click('Employee link');
  await submit('Link employee', { employeeId: '9' });
  await expect(root.getByText('Employee ID 9')).toBeVisible();
  await submit('Unlink employee');
  await click('Company grants');
  for (const system of ['', '9223372036854775807']) {
    if (system) { await root.locator('[name=system]').fill(system); await click('Open'); }
    await submit('Assign finite grant', { roleId: '22', validTo: '2099-01-01T10:30' });
    await expect(root.getByText(system || 'GLOBAL', { exact: true }).last()).toBeVisible();
    await submit('Revoke');
  }
  expect(writes).toHaveLength(11);
  expect(reads).toBeGreaterThan(11);
  // The final revoke remounts Admission; its authorized catalog read must settle before the denial baseline.
  await expect(status.locator('option[value=ACTIVE]')).toHaveText('Enabled account');
  catalogAllowed = false;
  const previousCatalogReads = catalogReads;
  await click('Refresh access and records');
  await expect(root.getByRole('paragraph').filter({ hasText: /^Authorized company catalog or directory unavailable\.$/ })).toBeVisible();
  await expect(root.locator('[name=userStatusCode]')).toBeDisabled();
  await expect(root.getByRole('button', { name: '#11 · worker', exact: true })).toBeVisible();
  expect(catalogReads).toBe(previousCatalogReads);
  catalogAllowed = true;
  catalogMode = 'malformed';
  await click('Refresh access and records');
  await expect(root.getByRole('alert')).toContainText('could not be loaded');
  await expect(root.locator('[name=userStatusCode]')).toBeDisabled();
  catalogMode = 'denied';
  await click('Refresh access and records');
  await expect(root.getByRole('alert')).toContainText('unavailable to your account');
  await expect(root.getByText(/worker/)).toHaveCount(0);
  catalogMode = 'valid';
  await click('Refresh access and records');
  await expect(root.locator('[name=userStatusCode]').locator('option[value=ACTIVE]')).toHaveText('Enabled account');
  await click('Create account');
  await root.getByRole('form', { name: 'Create account', exact: true }).locator('[name=username]').fill('stale-draft');
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('fr');
  await expect(root.getByText('Identifiant de l’entreprise actuelle: 7', { exact: true })).toBeVisible();
  await expect(root.locator('form input[name=username]')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Langue', exact: true }).selectOption('en');
  await expect(root.getByRole('button', { name: '#11 · worker', exact: true })).toBeVisible();
  // A locale change also remounts Admission. Wait for the fresh authorized catalog before counting denied reads.
  await expect(status.locator('option[value=ACTIVE]')).toHaveText('Enabled account');
  const beforePermissionFailure = { reads, catalogReads };
  permissionMode = 'mismatch';
  await click('Refresh access and records');
  await expect(root.getByRole('alert')).toContainText('could not be loaded');
  await expect(root.getByText(/worker/)).toHaveCount(0);
  expect({ reads, catalogReads }).toEqual(beforePermissionFailure);
  permissionMode = 'denied';
  await click('Refresh access and records');
  await expect(root.getByRole('alert')).toContainText('unavailable to your account');
  await expect(root.getByText(/worker/)).toHaveCount(0);
  expect({ reads, catalogReads }).toEqual(beforePermissionFailure);
  expect(writes).toHaveLength(11);
  expect(await page.evaluate(() => JSON.stringify(sessionStorage) + JSON.stringify(localStorage))).not.toContain(password);
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  userType = 'SERVICE';
  tokenId = 2;
  await page.goto('/management/identity');
  await signIn(page);
  await expect(root.getByText('Management requires a human account.')).toBeVisible();
  await expect(root.getByRole('tab')).toHaveCount(0);
  expect({ reads, catalogReads }).toEqual(beforePermissionFailure);
  expect(writes).toHaveLength(11);
});

test('Identity platform commands, groups and protected history @p10604', async ({ page }) => {
  await mockManagementIdentity(page);
  const { root, tab, click, submit, view } = identityControls(page);
  const group = { id: 33, code: 'CREW', enabled: true, displayName: 'Crew' };
  const role = { ...identityRole };
  const permission = { id: 1, code: 'platform-role.read', displayName: 'View roles', actionCode: 'read',
    resourceTypeCode: 'role', platformPermission: true, supported: true };
  const records = new Map<string, object[]>();
  const grants = '/identity/users/11/platform-role-grants';
  const memberships = '/platform/groups/33/memberships';
  const groupGrants = '/platform/groups/33/role-grants';
  const changes: string[] = [];
  let fail = false;
  let admitted = false;
  let namedPage = 0;
  let roleReads = 0;
  const reads: string[] = [];
  let groupHistoryMode: 'malformed' | 'denied' | 'valid' = 'malformed';
  let holdEnglishCatalog = false;
  let releaseEnglishCatalog!: () => void;
  let markEnglishCatalogStarted!: () => void;
  let markEnglishCatalogFinished!: () => void;
  const heldCatalog = new Promise<void>(resolve => { releaseEnglishCatalog = resolve; });
  const englishCatalogStarted = new Promise<void>(resolve => { markEnglishCatalogStarted = resolve; });
  const englishCatalogFinished = new Promise<void>(resolve => { markEnglishCatalogFinished = resolve; });
  await page.route(api + '/me/permissions*', route => admitted
    ? route.fulfill({ json: { companyId: 1, permissionCodes: ['user.read','role.read','permission.read','identity-catalog.read','security-history.read'] } })
    : route.fulfill({ status: 403 }));
  await page.route(/\/hyflo\/api\/v1\/(platform|identity)\//, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.split('/v1')[1];
    const companyPath = path.startsWith(groupGrants) || path.startsWith('/identity/security-history/') ||
      path.startsWith('/identity/roles/') ||
      ['/identity/users','/identity/roles','/identity/permissions','/identity/actions','/identity/resource-types','/identity/user-statuses'].includes(path);
    expect(url.searchParams.get('companyId')).toBe(companyPath ? '1' : null);
    if (request.method() === 'GET') {
      reads.push(path);
      if (path === '/identity/users') {
        expect(admitted).toBe(true);
        expect(url.searchParams.get('userTypeCode')).toBe('HUMAN');
        expect(url.searchParams.get('userStatusCode')).toBe('ACTIVE');
        if (url.searchParams.get('afterId') === '100') {
          namedPage++;
          return route.fulfill({ json: [{ ...identityUser, id: 111, username: 'named-worker', userStatusCode: 'ACTIVE' }] });
        }
        return route.fulfill({ json: Array.from({ length: 100 }, (_, index) => ({
          ...identityUser, id: index + 1, userStatusCode: 'ACTIVE',
        })) });
      }
      if (path === '/identity/roles') {
        expect(admitted).toBe(true);
        roleReads++;
        return route.fulfill({ json: [{ id: 55, code: 'CREW_READER', displayName: 'Crew reader', enabled: true }] });
      }
      if (path === '/platform/roles') return route.fulfill({ json: [role] });
      if (path === '/platform/groups') return route.fulfill({ json: [group] });
      if (path === '/platform/groups/33') return route.fulfill({ json: group });
      if (path === '/platform/permissions') return route.fulfill({ json: [permission,
        { ...permission, id: 2, code: 'unsupported', supported: false }, { ...permission, id: 3, code: 'company', platformPermission: false }] });
      if (path.endsWith('/role-definitions')) return route.fulfill({ json: [{
        id: 1, occurredAt: identityDate, eventCode: 'ROLE_CREATED', roleId: 22, roleCode: role.code, displayName: role.displayName,
        platformRole: true, performedByUserId: 8, permissionId: null, correlationId: 'ref', privateData: 'hidden-value',
      }] });
      if (path === '/identity/permissions' || path === '/identity/roles/55/permissions') {
        const delayed = path === '/identity/permissions' && holdEnglishCatalog && request.headers()['accept-language'] === 'en';
        if (delayed) {
          markEnglishCatalogStarted();
          await heldCatalog;
          // An aborted previous-locale request may no longer accept a response.
          try {
            await route.fulfill({ json: [{ id: 1, code: 'STALE_CATALOG', displayName: 'Stale catalog',
              actionCode: 'read', resourceTypeCode: 'user', validDefinition: true }] });
          } catch {
            // Cancellation is an expected outcome; stale evidence must never appear.
          } finally { markEnglishCatalogFinished(); }
          return;
        }
        return route.fulfill({ json: [{ id: 1, code: 'user.read', displayName: 'Read users',
          actionCode: 'read', resourceTypeCode: 'user', validDefinition: true }] });
      }
      if (path === '/identity/actions' || path === '/identity/resource-types' || path === '/identity/user-statuses')
        return route.fulfill({ json: [{ id: 1, code: 'CATALOG_ENTRY', displayName: 'Recorded catalog entry' }] });
      if (path.endsWith('/group-definitions')) {
        if (groupHistoryMode === 'denied') return route.fulfill({ status: 403 });
        return route.fulfill({ json: groupHistoryMode === 'malformed' ? [{ id: 9007199254740992 }] : [{
          id: 1, occurredAt: identityDate, eventCode: 'GROUP_CREATED', correlationId: 'ref', performedByUserId: 8,
          groupId: 33, groupCode: group.code, displayName: group.displayName, enabled: true,
        }] });
      }
      if (path.endsWith('/authentication')) return route.fulfill({ json: [{ id: 1, occurredAt: identityDate,
        eventCode: 'LOGIN_RECORDED', correlationId: 'ref', userId: 11, identityProviderCode: 'LOCAL', loginSessionId: null }] });
      if (path.endsWith('/account-lifecycle')) return route.fulfill({ json: [{ id: 1, occurredAt: identityDate,
        eventCode: 'ACTIVATED', correlationId: 'ref', performedByUserId: 8, userId: 11, companyId: 1,
        previousStatusCode: 'PENDING', resultingStatusCode: 'ACTIVE' }] });
      if (path.endsWith('/employee-associations')) return route.fulfill({ json: [{ id: 1, occurredAt: identityDate,
        eventCode: 'LINKED', correlationId: 'ref', performedByUserId: 8, userId: 11, companyId: 1,
        previousEmployeeId: null, resultingEmployeeId: 9 }] });
      if (path.endsWith('/capability-reconciliations')) return route.fulfill({ json: [{ id: 1, occurredAt: identityDate,
        correlationId: 'ref', performedByUserId: 8, manifestId: 'SYNTHETIC_MANIFEST', manifestDigest: 'digest',
        insertedActionCodes: [], insertedResourceTypeCodes: [], insertedPermissionCodes: ['user.read'] }] });
      if (path.endsWith('/unattributed-authentication')) return route.fulfill({ json: [] });
      return route.fulfill({ json: records.get(path) ?? [] });
    }
    changes.push(path);
    const body = request.postData() && request.postDataJSON();
    if (fail) return route.abort('timedout');
    if (path === '/platform/roles' || path === '/platform/groups') {
      expect(body.reason).toBe('Operations');
      return route.fulfill({ status: 201, json: path.endsWith('roles') ? role : group });
    }
    if (path.endsWith('/rename') || path.endsWith('/retire')) {
      const entry = path.includes('/roles/') ? role : group;
      if (body.displayName) entry.displayName = body.displayName;
      else entry.enabled = false;
      return route.fulfill({ json: entry });
    }
    if (path.includes('/permissions/1/')) {
      expect(body).toEqual({ reason: 'Operations' });
      records.set('/platform/roles/22/permissions', path.endsWith('/associate') ? [permission] : []);
    }
    if (path === grants || path === memberships || path === groupGrants) {
      const row = path === memberships ? { ...identityInterval, id: 44, groupId: 33, userId: body.userId, active: true } :
        path === grants ? { ...identityGrant, userId: 11, correlationId: 'ref', revocationReason: null, revocationCorrelationId: null } :
          { ...identityGrant, companyId: 1, groupId: 33, roleId: body.roleId, validTo: body.validTo, scopeType: 'GLOBAL' };
      if (path === memberships) expect(body).toEqual({ userId: admitted ? 111 : 11 });
      if (path === grants) expect(body).toEqual({ roleId: 22, reason: 'Operations' });
      records.set(path, [row]);
      return route.fulfill({ status: 201, json: row });
    }
    if (path.endsWith('/44/revoke')) {
      if (!path.startsWith(grants)) expect(request.postData()).toBeNull();
      records.set(path.split('/44/')[0], []);
    }
    if (path.endsWith('/suspend')) return route.fulfill({ json: { ...identityUser, id: 12 } });
    return route.fulfill({ status: 204 });
  });
  await page.goto('/management/identity');
  await signIn(page);
  await expect(root.getByRole('alert')).toBeVisible();
  const initialReads = reads.length;
  await tab('Users').focus();
  await tab('Users').press('ArrowRight');
  await expect(tab('Groups')).toBeFocused();
  await tab('Groups').press('ArrowRight');
  await expect(tab('Roles')).toBeFocused();
  expect(reads.length).toBe(initialReads);
  await tab('Roles').press('Enter');
  await expect(tab('Roles')).toHaveAttribute('aria-selected', 'true');
  await expect(root.getByRole('tabpanel', { name: 'Roles' })).toBeVisible();
  await expect(root.getByRole('combobox', { name: 'View' }).locator('option')).toHaveCount(2);
  await tab('Permissions').click();
  await expect(root.getByRole('alert')).toBeVisible();
  await view('platformPermissions');
  await expect(root.getByText('View roles', { exact: true }).first()).toBeVisible();
  await expect(root.getByRole('button', { name: /Associate permission|Remove permission|Create role/ })).toHaveCount(0);
  await expect(root.getByRole('combobox', { name: 'View' }).locator('option')).toHaveCount(5);
  await tab('Roles').click();
  await view('platformRoles');
  await submit('Create role', { code: 'EDITOR', displayName: 'Editor', kind: 'platform' });
  await submit('Rename', { displayName: 'Reviewer' });
  await click('Available permissions');
  await submit('Associate permission');
  await click('Assigned permissions');
  await submit('Remove permission');
  await submit('Retire');
  await tab('Groups').click();
  await submit('Create group', { code: 'CREW', displayName: 'Crew' });
  await submit('Rename', { displayName: 'Shift' });
  await click('Memberships');
  await submit('Add member', { userId: '11' });
  await submit('Revoke');
  await click('Company group grants');
  await submit('Assign finite grant', { roleId: '55', validTo: '2099-01-01T10:30' });
  await expect(root.getByText('55', { exact: true })).toBeVisible();
  await submit('Revoke');
  // A platform-only operator has already exercised the deliberate known-ID path.
  // The same platform workflow now uses the independently admitted company directory.
  admitted = true;
  await click('Memberships');
  await click('Add member');
  const memberForm = root.getByRole('form', { name: 'Add member', exact: true });
  await memberForm.getByRole('button', { name: 'Next page' }).click();
  await memberForm.locator('[name=userId]').selectOption('111');
  await expect(memberForm.getByRole('checkbox')).toHaveAccessibleName(/#111 · named-worker/);
  await memberForm.getByRole('checkbox').check();
  await memberForm.getByRole('button', { name: 'Submit' }).click();
  await expect(memberForm).toHaveCount(0);
  await expect(root.getByRole('definition').filter({ hasText: /^111$/ })).toBeVisible();
  expect(namedPage).toBeGreaterThan(0);
  await submit('Revoke');
  await click('Company group grants');
  await click('Assign finite grant');
  const grantForm = root.getByRole('form', { name: 'Assign finite grant', exact: true });
  await grantForm.locator('[name=roleId]').selectOption('55');
  await grantForm.locator('[name=validTo]').fill('2099-01-01T10:30');
  await grantForm.locator('[name=reason]').fill('Operations');
  await expect(grantForm.getByRole('checkbox')).toHaveAccessibleName(/#55 · CREW_READER · Crew reader/);
  await grantForm.getByRole('checkbox').check();
  await grantForm.getByRole('button', { name: 'Submit' }).click();
  await expect(grantForm).toHaveCount(0);
  expect(roleReads).toBeGreaterThan(0);
  await submit('Revoke');
  await submit('Retire');
  admitted = false;
  await tab('Users').click();
  await view('platformAccounts');
  await root.locator('[name=userId]').fill('11');
  await click('Open');
  role.enabled = true;
  await submit('Grant permanent platform access', { roleId: '22' });
  await submit('Revoke platform grant');
  await submit('Revoke sessions');
  await submit('Suspend', {}, false);
  await expect(root.getByRole('alert')).toContainText('outcome is unknown');
  await expect(root.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0);
  await tab('Security History').click();
  await view('definitions');
  await expect(root.getByRole('heading', { name: 'ROLE_CREATED · #1' })).toBeVisible();
  await expect(root.getByText('ROLE_CREATED', { exact: true })).toBeVisible();
  await expect(root.getByText('hidden-value')).toHaveCount(0);
  await view('groupEvents');
  await expect(root.getByRole('alert')).toContainText('could not be loaded');
  groupHistoryMode = 'denied';
  await click('Refresh access and records');
  await expect(root.getByRole('alert')).toContainText('unavailable to your account');
  groupHistoryMode = 'valid';
  await click('Refresh access and records');
  await expect(root.getByRole('heading', { name: 'GROUP_CREATED · #1' })).toBeVisible();
  await view('reconciliation');
  await expect(root.getByRole('heading', { name: 'SYNTHETIC_MANIFEST · #1' })).toBeVisible();
  await view('unattributed');
  await expect(root.getByRole('heading', { name: 'GROUP_CREATED · #1' })).toHaveCount(0);
  await expect(root.getByText('No records on this page.', { exact: true })).toBeVisible();
  admitted = true;
  for (const [value, heading] of [['authentication','LOGIN_RECORDED'], ['lifecycle','ACTIVATED'], ['associations','LINKED']]) {
    await view(value);
    await expect(root.getByRole('heading', { name: heading + ' · #1' })).toBeVisible();
  }
  await expect(root.getByRole('form')).toHaveCount(0);
  await tab('Permissions').click();
  await expect(root.getByText('Read users', { exact: true })).toBeVisible();
  for (const value of ['actions','resources','statuses']) {
    await view(value);
    await expect(root.getByText('Recorded catalog entry', { exact: true })).toBeVisible();
  }
  await expect(root.getByRole('form')).toHaveCount(0);
  await tab('Roles').click();
  await expect(root.getByRole('button', { name: '#55 · CREW_READER' })).toBeVisible();
  await expect(root.getByRole('button', { name: 'Create role' })).toHaveCount(0);
  await click('#55 · CREW_READER');
  await click('Assigned permissions');
  await expect(root.getByText('Read users', { exact: true })).toBeVisible();
  await expect(root.getByRole('button', { name: /Associate permission|Remove permission/ })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  holdEnglishCatalog = true;
  await tab('Permissions').click();
  await englishCatalogStarted;
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('fr');
  await expect(root.getByRole('tab')).toHaveText(['Utilisateurs','Groupes','Rôles','Droits','Historique de sécurité']);
  await expect(root.getByText('Read users', { exact: true })).toBeVisible();
  holdEnglishCatalog = false;
  releaseEnglishCatalog();
  await englishCatalogFinished;
  await expect(root.getByText('Stale catalog', { exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await tab('Rôles').click();
  await page.getByRole('combobox', { name: 'Langue', exact: true }).selectOption('ar');
  await expect(root.getByRole('tab')).toHaveText(['المستخدمون','المجموعات','الأدوار','الصلاحيات','سجل الأمان']);
  await tab('الأدوار').focus();
  await tab('الأدوار').press('ArrowLeft');
  await expect(tab('الصلاحيات')).toBeFocused();
  await expect(tab('الأدوار')).toHaveAttribute('aria-selected','true');
  await tab('الصلاحيات').press('Space');
  await expect(tab('الصلاحيات')).toHaveAttribute('aria-selected','true');
  await expect.poll(() => page.evaluate(() => document.dir === 'rtl' && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect.poll(() => root.getByRole('tablist').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.getByRole('combobox', { name: 'اللغة', exact: true }).selectOption('en');
  await expect(tab('Permissions')).toBeVisible();
  admitted = false;
  await tab('Groups').click();
  fail = true;
  await submit('Create group', { code: 'EXTRA', displayName: 'Extra' }, false);
  await expect(root.getByRole('alert')).toContainText('outcome is unknown');
  expect(changes.filter(path => path === '/platform/groups')).toHaveLength(2);
  await expect(root.getByRole('button', { name: 'Create group' })).toHaveCount(0);
  await click('Refresh access and records');
  await expect(root.getByRole('button', { name: 'Create group' })).toBeVisible();
  expect(changes.filter(path => path === '/platform/groups')).toHaveLength(2);
});

const partyExample = {
  id: 7, code: 'LAB_1', legalName: 'Example works', tradeName: null, shortName: null, registrationNumber: null,
  taxIdentifier: null, countryId: null, partyTypeId: 1, partyTypeCode: 'TYPE', partyTypeLabel: 'Industrial',
  partyStatusId: 1, partyStatusCode: 'INITIAL', partyStatusLabel: 'Initial',
};

test('External counterparties use bounded records and explicit lifecycle commands @p10605', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockManagementIdentity(page);
  let current = { ...partyExample };
  const children = new Map<string, Record<string, unknown>>();
  const writes: unknown[] = [];
  const root = '/platform/parties';
  let malformed = '';
  const childReads: string[] = [];
  let delayCountry = false;
  let releaseCountry!: () => void;
  const heldCountry = new Promise<void>(resolve => { releaseCountry = resolve; });
  await page.route(api + root + '**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    expect(url.searchParams.has('companyId')).toBe(false);
    const path = url.pathname.split(root)[1];
    const section = path.split('/')[2];
    const reply = (json: unknown, status = 200) => route.fulfill({ json, status });
    if (request.method() !== 'GET') {
      const { reason, ...body } = request.postDataJSON();
      expect(reason).toBe('Synthetic correction');
      writes.push([request.method(), path, body]);
      const status = request.method() === 'PUT' || path.endsWith('/end') || section === 'status' ? 200 : 201;
      if (!section || section === 'status') {
        current = { ...current, ...body, ...(section ? { partyStatusLabel: 'Reviewed' } : {}) };
        return reply(current, status);
      }
      const row = { id: 16, partyId: 7, partyRoleLabel: 'Buyer', partyRoleCode: 'BUY', ...children.get(section), ...body };
      children.set(section, row);
      return reply(row, status);
    }
    if (path.startsWith('/lookups/')) {
      const countryId = section === 'localities' ? Number(url.searchParams.get('countryId') || 1) : null;
      if (countryId === 2 && delayCountry) await heldCountry;
      return reply(orgPage([1, 2].map(id => ({ id, code: 'CAT' + id, label: (countryId === 2 ? 'Stale country ' : 'Localized ') + id, active: true, countryId })))).catch(() => undefined);
    }
    if (!path) {
      if (malformed === 'cursor') return reply(orgPage([current], 8));
      if (malformed === 'unsafe') return reply(orgPage([{ ...current, id: Number.MAX_SAFE_INTEGER + 1 }]));
      if (url.searchParams.get('afterId') === '7') {
        expect(url.searchParams.get('search')).toBe('LAB_%');
        return reply(orgPage([{ ...current, id: 19, code: 'PAGE2' }]));
      }
      return reply(orgPage([current], 7));
    }
    if (path === '/7') return reply(current);
    if (path === '/19') return reply({ ...current, id: 19, code: 'PAGE2', legalName: 'Other party' });
    childReads.push(section);
    if (path.startsWith('/19/')) return reply(orgPage([]));
    const item = children.get(section);
    return reply(orgPage(item ? [malformed === 'parent' ? { ...item, partyId: 8 } : item] : []));
  });
  await page.goto('/management/parties');
  await signIn(page);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const tabs = page.getByRole('tablist', { name: 'External counterparties' });
  const tab = (name: string) => tabs.getByRole('tab', { name, exact: true });
  const register = page.locator('.management-master');
  const detail = page.locator('.management-inspector');
  const childPanel = (name: string) => detail.getByRole('region', { name, exact: true });
  await expect(tabs.getByRole('tab')).toHaveText(['Parties', 'Contacts', 'Roles']);
  await expect(page.getByRole('tabpanel', { name: 'Parties' })).toBeVisible();
  await tab('Parties').focus();
  await tab('Parties').press('ArrowRight');
  await expect(tab('Contacts')).toBeFocused();
  await expect(tab('Parties')).toHaveAttribute('aria-selected', 'true');
  await tab('Contacts').press('End');
  await expect(tab('Roles')).toBeFocused();
  await tab('Roles').press('Enter');
  await expect(page.getByRole('tabpanel', { name: 'Roles' })).toBeVisible();
  expect(childReads).toEqual([]);
  await tab('Roles').press('Home');
  await tab('Parties').press('Space');
  await page.getByLabel('Search', { exact: true }).fill(' LAB_% ');
  await click('Search');
  await click('Next page');
  await expect(page.getByText(/PAGE2/)).toBeVisible();
  await click('First page');
  async function command(name: string, method: string, path: string, fields: Record<string, string | number | boolean | null>,
    expected: object) {
    const form = page.getByRole('form', { name, exact: true });
    for (const [key, value] of Object.entries(fields)) {
      const input = form.locator('[name=' + key + ']');
      if (typeof value === 'number') {
        await expect(input.locator('option[value="' + value + '"]')).toHaveText(/Localized/);
        await input.selectOption(String(value));
      } else if (typeof value === 'boolean') await input.setChecked(value);
      else await input.fill(value ?? '');
    }
    await form.getByLabel('Confirm this change').check();
    await submitManagement(page, name);
    await expect(form).toHaveCount(0);
    await expect(page.getByText('Server confirmed the action.')).toBeVisible();
    expect(writes.at(-1)).toEqual([method, path, expected]);
  }
  await click('Create');
  await expect(detail.getByRole('form', { name: 'Create' })).toBeVisible();
  await click('Cancel');
  await expect(detail.getByRole('form')).toHaveCount(0);
  await click('Create');
  const profile = { legalName: 'Example works', partyTypeId: 1, countryId: null, tradeName: null,
    registrationNumber: null, taxIdentifier: null, shortName: null };
  const create = { legalName: profile.legalName, code: 'LAB_1', partyTypeId: 1, partyStatusId: 1 };
  await command('Create', 'POST', '', create, { ...profile, ...create });
  await expect(detail.getByRole('heading', { name: /Example works/ })).toBeVisible();
  await expect(register.getByRole('button', { name: /Example works/ })).toHaveAttribute('aria-pressed', 'true');
  const masterBox = await register.boundingBox(), detailBox = await detail.boundingBox();
  expect(masterBox && detailBox && masterBox.x + masterBox.width <= detailBox.x).toBeTruthy();
  expect(childReads).toEqual([]);
  await click('Amend');
  await command('Amend', 'PUT', '/7', { legalName: 'Changed' }, { ...profile, legalName: 'Changed' });
  await expect(page.getByRole('heading', { name: /Changed/ })).toBeVisible();
  await click('Change status');
  await command('Change status', 'POST', '/7/status', { partyStatusId: 2 }, { partyStatusId: 2 });
  await expect(detail.getByText(/Reviewed/)).toBeVisible();
  const address = { countryId: 1, localityId: 1, address: 'Test street', postalCode: '00123', primaryAddress: true };
  const contact = { contactTypeCode: 'DESK', value: 'Office', primaryContact: false };
  for (const [tab, section, payload, change] of [
    ['Addresses', 'addresses', address, { address: 'New street' }],
    ['Contacts', 'contact-points', contact, { value: 'New desk' }],
  ] as const) {

    if (tab === 'Addresses') await click(tab);
    else await tabs.getByRole('tab', { name: tab }).click();
    const panel = childPanel(tab);
    await expect(detail.getByRole('heading', { name: /LAB_1 · Changed/ })).toBeVisible();
    await panel.getByRole('button', { name: 'Create', exact: true }).click();
    if (tab === 'Addresses') expect(childReads.every(read => read === 'addresses')).toBe(true);
    else expect(childReads.includes('role-assignments')).toBe(false);
    await command('Create', 'POST', '/7/' + section, payload, payload);
    await panel.getByRole('button', { name: 'Amend', exact: true }).click();
    if (tab === 'Addresses') {
      const form = detail.getByRole('form', { name: 'Amend' });
      const country = form.locator('[name=countryId]');
      const locality = form.locator('[name=localityId]');
      await expect(locality).toHaveValue('1');
      delayCountry = true;
      const pending = page.waitForRequest(r => r.url().includes('/lookups/localities') && new URL(r.url()).searchParams.get('countryId') === '2');
      await country.selectOption('2');
      await pending;
      await expect(locality).toHaveValue('');
      await country.selectOption('');
      await expect(locality).toHaveValue('');
      await country.selectOption('1');
      releaseCountry();
      await expect(locality.locator('option[value="1"]')).toHaveText(/Localized/);
      await expect(locality).toHaveValue('');
      await expect(locality.locator('option').filter({ hasText: 'Stale country' })).toHaveCount(0);
      await locality.selectOption('1');
    }
    await command('Amend', 'PUT', '/7/' + section + '/16', change, { ...payload, ...change });
    await expect(panel.locator('.org-records')).toContainText(Object.values(change)[0]);
  }
  await tab('Roles').click();
  const history = childPanel('Role history');
  await history.getByRole('button', { name: 'Create', exact: true }).click();
  const role = { partyRoleId: 1, validFrom: '2099-01-01' };
  await command('Create', 'POST', '/7/role-assignments', role, { ...role, validTo: null });
  await expect(history).toContainText('Open interval');
  await click('Shorten interval');
  const invalidEnd = detail.getByRole('form', { name: 'Shorten interval' });
  await invalidEnd.locator('[name=validTo]').fill(role.validFrom);
  await invalidEnd.getByLabel('Confirm this change').check();
  await submitManagement(page, 'Shorten interval');
  await expect(invalidEnd.getByRole('alert')).toBeVisible();
  expect(writes).toHaveLength(8);
  const end = { validTo: '2099-01-03' };
  await command('Shorten interval', 'POST', '/7/role-assignments/16/end', end, end);
  await expect(history.locator('.org-records')).toContainText(end.validTo);
  await history.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(detail.getByRole('form', { name: 'Create' })).toBeVisible();
  await tab('Contacts').click();
  await expect(detail.getByRole('form')).toHaveCount(0);
  await expect(detail.getByRole('heading', { name: /LAB_1 · Changed/ })).toBeVisible();
  await tab('Roles').click();
  await expect(history.locator('.org-records')).toContainText(end.validTo);
  await register.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(detail.getByRole('heading', { name: /LAB_1 · Changed/ })).toHaveCount(0);
  await register.getByRole('button', { name: /PAGE2/ }).click();
  await expect(detail.getByRole('heading', { name: /PAGE2 · Other party/ })).toBeVisible();
  await expect(history.getByText('No records on this page.')).toBeVisible();
  await expect(history.getByText(/Buyer/)).toHaveCount(0);
  await register.getByRole('button', { name: 'First page', exact: true }).click();
  await register.getByRole('button', { name: /LAB_1 · Changed/ }).click();
  await expect(history.locator('.org-records')).toContainText(end.validTo);
  await expect(page.getByRole('button', { name: /delete/i })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await click('All counterparties');
  await expect(register).toBeVisible();
  await register.getByRole('button', { name: /LAB_1 · Changed/ }).click();
  await expect(detail).toBeFocused();
  await history.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(detail.getByRole('form', { name: 'Create' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('fr');
  await expect(detail.getByRole('form')).toHaveCount(0);
  await expect(page.locator('.party-tabs').getByRole('tab')).toHaveText(['Contreparties','Contacts','Rôles']);
  await expect(page.locator('.management-inspector').getByRole('heading', { name: /Changed/ })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('combobox', { name: 'Langue', exact: true }).selectOption('ar');
  await expect(page.locator('.party-tabs').getByRole('tab')).toHaveText(['الأطراف','جهات الاتصال','الأدوار']);
  const arabicTabs = page.locator('.party-tabs').getByRole('tab');
  await arabicTabs.nth(0).focus();
  await arabicTabs.nth(0).press('ArrowLeft');
  await expect(arabicTabs.nth(1)).toBeFocused();
  await expect(arabicTabs.nth(0)).toHaveAttribute('aria-selected','true');
  await expect.poll(() => page.evaluate(() => document.dir === 'rtl' && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('combobox', { name: 'اللغة', exact: true }).selectOption('en');
  await page.setViewportSize({ width: 1440, height: 900 });
  await register.getByRole('button', { name: /LAB_1 · Changed/ }).click();
  malformed = 'parent';
  await click('Addresses');
  await expect(page.getByText('Workspace data could not be loaded.')).toBeVisible();
  for (malformed of ['unsafe', 'cursor']) {
    const result = page.waitForResponse(r => r.url().includes(root));
    await click('Refresh access and records');
    await result;
    await expect(page.getByText('Workspace data could not be loaded.')).toBeVisible();
  }
  expect(writes).toHaveLength(9);
});

test('Party appointment is independent and denied or uncertain commands never replay @p10605', async ({ page }) => {
  await mockManagementIdentity(page);
  const grant = { id: 11, roleId: 4, userId: 10, roleCode: 'CUSTOM', validFrom: '2026-01-01T00:00:00Z',
    validTo: null, revokedAt: null, revokedBy: null, grantedBy: 8, reason: 'Synthetic correction' };
  let reads = 0;
  let writes = 0;
  let denied = false;
  let release!: () => void;
  const late = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/hyflo\/api\/v1\/(?:me\/permissions|platform\/|identity\/users)/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.split('/v1')[1];
    if (path === '/me/permissions') return route.fulfill({ status: 403 });
    if (path === '/identity/users') return route.fulfill({ json: [
      { id: 10, companyId: 1, username: 'operator.test', userTypeCode: 'HUMAN', userStatusCode: 'ACTIVE' },
    ] });
    expect(url.searchParams.has('companyId')).toBe(false);
    if (path === '/platform/roles') return route.fulfill({ json: [3, 4].map(id =>
      ({ id, displayName: 'Candidate ' + id, enabled: true, platformRole: true, code: 'CUSTOM' })) });
    if (path.endsWith('/permissions')) return route.fulfill({ json: ['read', 'manage'].map((verb, index) =>
      ({ id: index + 1, code: (index && path.includes('/3/') ? 'platform-position.' : 'platform-party.') + verb,
        supported: true, platformPermission: true })) });
    if (path.endsWith('/party-manager-initialize')) {
      expect(path).toBe('/identity/users/10/platform-role-grants/party-manager-initialize');
      expect(request.postDataJSON()).toEqual({ roleId: 4, reason: grant.reason });
      return route.fulfill({ status: 201, json: grant });
    }
    if (path.endsWith('/platform-role-grants')) return route.fulfill({ json: [grant] });
    if (request.method() === 'PUT') {
      writes++;
      return route.fulfill({ status: [409, 503, 200, 403][writes - 1], json: { private: 'Hidden payload' } });
    }
    reads++;
    if (denied) return route.fulfill({ status: 403 });
    if (path.endsWith('/addresses')) {
      await late;
      return route.fulfill({ status: 403 }).catch(() => undefined);
    }
    if (path.endsWith('/contact-points')) return route.fulfill({ json: orgPage([]) });
    if (path.includes('/lookups/')) return route.fulfill({ json: orgPage([]) });
    return route.fulfill({ json: path.endsWith('/7') ? partyExample : orgPage([partyExample]) });
  });
  await page.goto('/management');
  await signIn(page);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('First manager appointments');
  await click('First shared party manager');
  await chooseNamedAccount(page, '10');
  await page.getByLabel('Prepared role').selectOption('3');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByLabel('Prepared role').selectOption('4');
  await page.getByRole('checkbox', { name: /operator.test.*10.*CUSTOM.*4/ }).check();
  await submitManagement(page, 'First manager appointments');
  await expect(page.getByText(/CUSTOM · #11/)).toBeVisible();
  expect(reads).toBe(0);
  await page.getByRole('link', { name: 'External Counterparties', exact: true }).click();
  await click('LAB_1 · Example works');
  const pending = page.waitForRequest(r => r.url().includes('/addresses'));
  await click('Addresses');
  await pending;
  await page.getByRole('tab', { name: 'Contacts', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Contacts', exact: true }).getByText('No records on this page.')).toBeVisible();
  release();
  await page.getByRole('tab', { name: 'Parties', exact: true }).click();
  for (const [index, message] of [/conflicts with current/, /Service unavailable/, /outcome is unknown/, /unavailable to your account/].entries()) {
    if (index > 1) {
      await click('Refresh access and records');
      await click('LAB_1 · Example works');
    }
    if (index !== 1) await click('Amend');
    await expect(page.locator('[aria-busy=true]')).toHaveCount(0);
    await page.getByLabel('Confirm this change').check();
    await submitManagement(page, 'Amend');
    await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible();
    expect(writes).toBe(index + 1);
    if (index) await expect(page.getByText(/Example works|Hidden payload/)).toHaveCount(0);
  }
  await click('Refresh access and records');
  await click('LAB_1 · Example works');
  // The row click starts an independent detail read. Deny only after it has rendered.
  await expect(page.locator('.management-inspector').getByRole('heading', { name: /Example works/ })).toBeVisible();
  denied = true;
  const contactResponse = page.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith('/contact-points') && response.request().method() === 'GET');
  await page.getByRole('tab', { name: 'Contacts', exact: true }).click();
  expect((await contactResponse).status()).toBe(403);
  await expect(page.getByText('This data is unavailable to your account.')).toBeVisible();
  await expect(page.getByText(/Example works/)).toHaveCount(0);
  expect(writes).toBe(4);
});


const facilityRef = (id: string, code = 'CAT' + id, label = 'Facility choice ' + id) => ({
  id, code, label, active: true, countryId: null, categoryId: null, categoryCode: null, categoryLabel: null, station: null, markerKind: null,
});
const facilityId = '9007199254740993';
const facilitySourceId = '9007199254740994';
const facilityPoint = {
  locationId: '31', nameAr: null, nameFr: null, nameEn: 'Recorded point', latitudeDeg: 34.125, longitudeDeg: 2.125,
  elevationM: 125, localityId: null,
};
const facilityRecord = {
  facilityId, code: 'FAC_ONE', name: 'Synthetic facility', version: '9007199254740993',
  facilityType: facilityRef('1'), assetStatus: facilityRef('1'), locationId: null as string | null,
  decommissioningDate: null as string | null, retirementDate: null as string | null,
  nominalCapacity: null as string | null, capacityUnitCode: 'CUBIC_METRE_PER_HOUR',
  installationDate: null as string | null, commissioningDate: null as string | null,
  ownerOrganizationUnitId: '1', ownerLabel: 'Owner one', managerOrganizationUnitId: null as string | null,
  managerLabel: null, supplierPartyId: null as string | null, supplierLabel: null,
  parentFacilityId: null as string | null, parentLabel: null, location: null as typeof facilityPoint | null,
};
const facilityPage = (items: unknown[], nextAfterId: string | null = null) => ({ items, nextAfterId });

test('W15 facility workspace independently admits owner records and cancels inline drafts @p10606', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockManagementIdentity(page);
  const assetId = 'facility:' + facilityId;
  let permissions = ['facility.manage'];
  let ownerReads = 0;
  let writes = 0;
  let current = { ...facilityRecord };
  let failure: 'stale' | 'partial' | undefined;
  const commands: string[] = [];
  let operationalDenied = false;
  await page.route(api + '/workspace/network/assets/*', route => {
    if (operationalDenied) return route.fulfill({ status: 403 });
    return route.fulfill({ json: {
      asOfDate: '2026-12-10',
      asset: { assetId, code: facilityRecord.code, label: facilityRecord.name, facilityTypeCode: 'STATION', location: null, systemScopeIds: ['pipeline-system:1'] },
      information: { facilityTypeLabel: 'Station', facilityCategory: null, station: true, markerKind: 'STATION',
        assetStatus: { code: 'CURRENT', label: 'Operating' }, productCodes: [], nominalCapacity: null,
        capacityUnitCode: 'CUBIC_METRE_PER_HOUR', installationDate: null, commissioningDate: null },
      systemContexts: [{ scopeId: 'pipeline-system:1', label: 'Synthetic system', latestPublishedRevision: null }],
    } });
  });
  await page.route(api + '/me/permissions*', route => route.fulfill({ json: { companyId: 1, permissionCodes: permissions } }));
  await page.route(api + '/facilities**', route => {
    const request = route.request();
    const url = new URL(request.url());
    expect(url.searchParams.get('companyId')).toBe('1');
    if (request.method() !== 'GET') {
      writes++;
      const body = request.postDataJSON();
      expect(body.expectedVersion).toBe(current.version);
      expect(body.reason).toBe('Synthetic change');
      const action = url.pathname.split('/').at(-1)!;
      commands.push(action);
      if (failure === 'stale' || (failure === 'partial' && action === 'ownership')) return route.fulfill({ status: 409 });
      expect(action).toBe('profile');
      current = { ...current, name: body.name, version: String(BigInt(current.version) + 1n) };
      return route.fulfill({ json: { facilityId, version: current.version, associationId: null } });
    }
    if (url.pathname.includes('/lookups/')) return route.fulfill({ json: facilityPage([facilityRef('1'), facilityRef('2')]) });
    // Parent-unit autocomplete makes a company-scoped collection read. It is not a detail read.
    if (url.pathname.endsWith('/facilities')) return route.fulfill({ json: facilityPage([facilityRecord]) });
    expect(url.pathname.endsWith('/facilities/' + facilityId)).toBe(true);
    ownerReads++;
    return route.fulfill({ json: current });
  });
  const path = '/network/assets/' + encodeURIComponent(assetId);
  // A full navigation reinitializes the in-memory session. Reauthenticate each
  // permission scenario instead of asserting against a redirected login page.
  const openAuthenticatedFacility = async () => {
    await page.goto(path);
    await signIn(page);
  };
  await openAuthenticatedFacility();
  const embedded = page.locator('.facility-management-embedded');
  await expect(page.getByRole('heading', { level: 1, name: facilityRecord.name, exact: true })).toBeVisible();
  await expect(embedded.getByRole('alert')).toBeVisible();
  expect(ownerReads).toBe(0);
  permissions = ['facility.read'];
  await openAuthenticatedFacility();
  await expect(embedded.getByText('Owner one', { exact: true })).toBeVisible();
  // W15 visual grouping: independently authorized owner fields appear in the
  // single Summary as distinct values, not in a collapsed technical drawer.
  const summary = embedded.getByRole('region', { name: 'Summary', exact: true });
  await expect(summary.getByText(facilityRecord.code, { exact: true })).toBeVisible();
  await expect(summary.getByText(facilityRecord.name, { exact: true })).toBeVisible();
  await expect(summary.getByText('Not recorded', { exact: true }).first()).toBeVisible();
  await expect(summary.getByText('Owner one', { exact: true })).toBeVisible();
  await expect(embedded.locator('.fac-technical')).toHaveCount(0);
  expect(ownerReads).toBeGreaterThan(0);
  await expect(embedded.getByRole('button', { name: 'Amend', exact: true })).toHaveCount(0);
  permissions = ['facility.read', 'facility.manage'];
  await openAuthenticatedFacility();
  // Each information section owns exactly one contextual edit control.
  for (const key of ['summary', 'lifecycle', 'location']) {
    const panel = embedded.locator(`[data-fac-section="${key}"]`);
    await expect(panel).toBeVisible();
    await expect(panel.locator('.fac-section-heading').getByRole('button')).toHaveCount(1);
    await expect(panel.locator('h3')).toHaveCount(0);
  }
  await expect(summary.getByText('Parent unit', { exact: true })).toBeVisible();
  await expect(summary.locator('.fac-values > div')).toHaveCount(9);
  const readRow = await summary.locator('.fac-values > div').evaluateAll(items => items.slice(0, 3).map(element => {
    const { x, y } = element.getBoundingClientRect(); return { x, y };
  }));
  expect(readRow).toHaveLength(3);
  expect(Math.max(...readRow.map(item => item.y)) - Math.min(...readRow.map(item => item.y))).toBeLessThan(3);
  expect(readRow[0].x).toBeLessThan(readRow[1].x);
  expect(readRow[1].x).toBeLessThan(readRow[2].x);
  expect(await summary.locator('.fac-values dt').allTextContents()).toEqual([
    'Facility type', 'Code', 'Facility name', 'Owner organization unit', 'Manager organization unit', 'Parent unit', 'Supplier', 'Status', 'Nominal capacity',
  ]);
  await expect(embedded.locator('[data-fac-section="hierarchy"]')).toHaveCount(0);
  for (const key of ['products', 'parties']) {
    await expect(embedded.locator(`[data-fac-section="${key}"]`).getByRole('button', { expanded: false })).toBeVisible();
  }
  await expect(embedded.locator('[data-fac-section="location"] .fac-location-values > div')).toHaveCount(6);
  const summaryHeading = embedded.locator('[data-fac-section="summary"] .fac-section-heading');
  await summaryHeading.getByRole('button', { name: 'Amend', exact: true }).click();
  await expect(summaryHeading.getByRole('button', { name: 'Submit', exact: true }).locator('svg')).toHaveCount(1);
  await expect(summaryHeading.getByRole('button', { name: 'Cancel', exact: true }).locator('svg')).toHaveCount(1);
  const form = embedded.getByRole('form', { name: 'Amend', exact: true });
  await form.getByLabel('Facility name', { exact: true }).fill('Discarded draft');
  await expect(form.locator('textarea[name="reason"]')).toBeVisible();
  await expect(form.getByRole('checkbox')).toHaveCount(0);
  await expect(form.getByLabel('Code', { exact: true })).toHaveAttribute('readonly', '');
  const editRow = await form.locator('.fac-summary-inline-fields > :is(label, .fac-choice)').evaluateAll(items => items.slice(0, 3).map(element => {
    const { x, y } = element.getBoundingClientRect(); return { x, y };
  }));
  expect(editRow).toHaveLength(3);
  expect(Math.max(...editRow.map(item => item.y)) - Math.min(...editRow.map(item => item.y))).toBeLessThan(3);
  expect(editRow[0].x).toBeLessThan(editRow[1].x);
  expect(editRow[1].x).toBeLessThan(editRow[2].x);
  // Embedded section Cancel discards the local draft immediately; unlike
  // navigation away from a dirty workspace, it does not ask for confirmation.
  await summaryHeading.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(form).toHaveCount(0);
  await summaryHeading.getByRole('button', { name: 'Amend', exact: true }).click();
  await expect(form.getByLabel('Facility name', { exact: true })).toHaveValue(facilityRecord.name);
  await summaryHeading.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(writes).toBe(0);
  const saveName = async (name: string) => {
    await summaryHeading.getByRole('button', { name: 'Amend', exact: true }).click();
    await form.getByLabel('Facility name', { exact: true }).fill(name);
    await form.locator('textarea[name="reason"]').fill('Synthetic change');
  };
  await saveName('Saved facility');
  await summaryHeading.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(summary.getByText('Saved facility', { exact: true })).toBeVisible();
  expect(commands).toEqual(['profile']);
  failure = 'stale';
  await saveName('Stale draft');
  await summaryHeading.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(embedded.getByRole('alert')).toBeVisible();
  await expect(summary.getByText('Saved facility', { exact: true })).toBeVisible();
  failure = 'partial';
  await saveName('Partially saved facility');
  const owner = form.getByRole('combobox', { name: 'Owner organization unit', exact: true });
  await expect(owner).toBeVisible();
  await owner.click();
  await page.getByRole('listbox').getByRole('option', { name: facilityRef('2').label, exact: true }).click();
  await summaryHeading.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(embedded.getByRole('alert')).toContainText('Some changes were acknowledged');
  expect(commands.slice(-2)).toEqual(['profile', 'ownership']);
  expect(current.name).toBe('Partially saved facility');
  const before = ownerReads;
  operationalDenied = true;
  await openAuthenticatedFacility();
  await expect(page.getByRole('heading', {level:1,name:current.name,exact:true})).toBeVisible();
  await expect(embedded).toBeVisible();
  await expect(page.locator('[data-facility-fallback]')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Alarms',exact:true})).toBeDisabled();
  expect(ownerReads).toBeGreaterThan(before);
  permissions = ['facility.manage'];
  const beforeRevocation = ownerReads;
  await openAuthenticatedFacility();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(embedded).toHaveCount(0);
  await expect(page.getByRole('heading',{name:current.name,exact:true})).toHaveCount(0);
  expect(ownerReads).toBe(beforeRevocation);
});


test('W15 explicitly manages Pipeline System Facility memberships with system-owned versions @p10606', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockManagementIdentity(page);
  const assetId = 'facility:' + facilityId;
  let permissions = ['facility.read', 'topology.read'];
  let version = '4';
  let association: null | { facilityId: string; associationId: string; systemId: string; version: string;
    revisionBlocked: boolean; system: { id: string; code: string; label: string; active: boolean } } = null;
  const writes: string[] = [];
  const system = () => ({ systemId: '2', version, code: 'SYN_SYS_2', nameAr: 'منظومة اختبارية', nameFr: 'Système synthétique',
    nameEn: 'Synthetic system', revisionBlocked: false });
  await page.route(api + '/me/permissions*', route => route.fulfill({ json: { companyId: 1, permissionCodes: permissions } }));
  await page.route(api + '/workspace/network/assets/*', route => route.fulfill({ json: {
    asOfDate: '2026-12-10',
    asset: { assetId, code: facilityRecord.code, label: facilityRecord.name, facilityTypeCode: 'STATION', location: null,
      systemScopeIds: ['pipeline-system:1'] },
    information: { facilityTypeLabel: 'Station', facilityCategory: null, station: true, markerKind: 'STATION',
      assetStatus: { code: 'CURRENT', label: 'Operating' }, productCodes: [], nominalCapacity: null,
      capacityUnitCode: 'CUBIC_METRE_PER_HOUR', installationDate: null, commissioningDate: null },
    systemContexts: [{ scopeId: 'pipeline-system:1', label: 'Operating projection only', latestPublishedRevision: null }],
  } }));
  await page.route(api + '/facilities**', route => {
    const u = new URL(route.request().url());
    expect(u.searchParams.get('companyId')).toBe('1');
    if (u.pathname.endsWith('/facilities/' + facilityId)) return route.fulfill({ json: facilityRecord });
    if (u.pathname.includes('/lookups/')) return route.fulfill({ json: facilityPage([facilityRef('1'), facilityRef('2')]) });
    return route.fulfill({ json: facilityPage([facilityRecord]) });
  });
  await page.route(api + '/topology/**', route => {
    const request = route.request(), u = new URL(request.url());
    expect(u.searchParams.get('companyId')).toBe('1');
    if (u.pathname.endsWith('/topology/facilities/' + facilityId + '/systems')) {
      const cursor = BigInt(u.searchParams.get('afterId') ?? '0');
      return route.fulfill({ json: { facilityId,
        items: association && BigInt(association.associationId) > cursor ? [association] : [], nextAfterId: null } });
    }
    if (u.pathname.endsWith('/topology/systems') && request.method() === 'GET') return route.fulfill({ json: {
      items: [system()], nextAfterId: null,
    } });
    if (u.pathname.endsWith('/topology/systems/2') && request.method() === 'GET') return route.fulfill({ json: system() });
    if (request.method() === 'POST') {
      const body = request.postDataJSON();
      expect(body.expectedVersion).toBe(version);
      expect(body.reason).toBe('Synthetic association');
      if (u.pathname.endsWith('/topology/systems/2/facilities')) {
        expect(body.facilityId).toBe(facilityId);
        writes.push('link'); version = String(BigInt(version) + 1n);
        association = { associationId: '23', facilityId, systemId: '2', version, revisionBlocked: false,
          system: { id: '2', code: 'SYN_SYS_2', label: 'Synthetic system', active: true } };
        return route.fulfill({ status: 201, json: { systemId: '2', version, resourceId: '23' } });
      }
      if (u.pathname.endsWith('/topology/systems/2/facilities/23/unlink')) {
        expect(association).not.toBeNull();
        writes.push('unlink'); version = String(BigInt(version) + 1n); association = null;
        return route.fulfill({ status: 200, json: { systemId: '2', version, resourceId: '23' } });
      }
    }
    throw new Error('Unexpected topology request: ' + request.method() + ' ' + u.pathname);
  });
  const open = async () => { await page.goto('/network/assets/' + encodeURIComponent(assetId)); await signIn(page); };
  await open();
  const panel = page.locator('.facility-management-embedded [data-fac-section="systems"]');
  await panel.getByRole('button', { name: 'Pipeline Systems' }).click();
  await expect(panel.getByText('No records on this page.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Link Pipeline System' })).toHaveCount(0);
  expect(writes).toHaveLength(0);
  permissions = ['facility.read', 'topology.read', 'topology.manage'];
  await open();
  await panel.getByRole('button', { name: 'Pipeline Systems' }).click();
  await panel.getByRole('button', { name: 'Link Pipeline System' }).click();
  await panel.getByRole('combobox', { name: 'Pipeline System' }).click();
  await page.getByRole('listbox').getByRole('option', { name: 'Synthetic system' }).click();
  await panel.getByRole('textbox', { name: 'Reason' }).fill('Synthetic association');
  await panel.getByRole('button', { name: 'Submit' }).click();
  // An acknowledged topology association must refresh the operational view
  // without unmounting the currently expanded, independently admitted editor.
  await expect(panel.getByRole('button', { name: 'Pipeline Systems' })).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.getByText('Synthetic system', { exact: true })).toBeVisible();
  expect(writes).toEqual(['link']);
  await panel.getByRole('button', { name: 'Unlink Pipeline System' }).click();
  await panel.getByRole('textbox', { name: 'Reason' }).fill('Synthetic association');
  await panel.getByRole('button', { name: 'Submit' }).click();
  await expect(panel.getByText('No records on this page.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Pipeline Systems' })).toHaveAttribute('aria-expanded', 'true');
  expect(writes).toEqual(['link', 'unlink']);
});

test('Core facilities use lossless scoped records and explicit versioned commands @p10606', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockManagementIdentity(page);
  await page.route(api+'/workspace/network/assets/**',route=>route.fulfill({status:403}));
  await page.route(api + '/me/permissions*', route => route.fulfill({ json: { companyId: 1, permissionCodes: ['facility.read', 'facility.manage'] } }));
  let row = { ...facilityRecord };
  const other = { ...facilityRecord, facilityId: facilitySourceId, code: 'FAC_SOURCE', name: 'Source facility', locationId: '31', location: facilityPoint,
    facilityType: { ...facilityRef('99', 'HIST', 'Historical type'), active: false, categoryId: '98', categoryCode: 'OLD', categoryLabel: 'Historical class' } };
  let product: Record<string, unknown> | null = null;
  let party: Record<string, unknown> | null = null;
  const writes: { method: string; path: string; body: Record<string, unknown> }[] = [];
  let bad = '';
  let locale = 'en';
  let catalogReads = 0;
  let childReads = 0;
  let delayLocality = false;
  let holdChild = false;
  let releaseChild!: () => void;
  const heldChild = new Promise<void>(resolve => { releaseChild = resolve; });
  let holdWrite = false;
  let releaseWrite!: () => void;
  const heldWrite = new Promise<void>(resolve => { releaseWrite = resolve; });
  let releaseLocality!: () => void;
  const heldLocality = new Promise<void>(resolve => { releaseLocality = resolve; });
  const classifications = [
    { ...facilityRef('1'), categoryId: '11', categoryCode: 'ST', categoryLabel: 'Station class', station: true },
    { ...facilityRef('2'), categoryId: '11', categoryCode: 'ST', categoryLabel: 'Station class', station: false },
    { ...facilityRef('3'), categoryId: '12', categoryCode: 'TM', categoryLabel: 'Terminal class', station: false },
    { ...facilityRef('4'), station: null },
  ];
  await page.route(api + '/platform/facility-classification/**', route => {
    throw new Error('W9 must not request classification administration: ' + route.request().url());
  });
  await page.route(api + '/facilities**', async route => {
    const req = route.request();
    const url = new URL(req.url());
    expect(url.searchParams.get('companyId')).toBe('1');
    const path = url.pathname.split('/facilities')[1];
    const method = req.method();
    const reply = (json: unknown, status = 200) => route.fulfill({ json, status });
    if (method !== 'GET') {
      const body = req.postDataJSON();
      expect(body.reason).toBe('Synthetic correction');
      if (path) expect(body.expectedVersion).toBe(row.version);
      writes.push({ method, path, body });
      if (holdWrite) await heldWrite;
      const { reason, expectedVersion, ...change } = body;
      if (path.endsWith('/products') || path.endsWith('/parties')) {
        const association = { associationId: '51', facilityId, ...(path.endsWith('/products')
          ? { product: facilityRef(body.productId) } : { party: facilityRef(body.partyId), partyRole: facilityRef(body.partyRoleId) }) };
        if (path.endsWith('/products')) product = association; else party = association;
      } else if (path.endsWith('/unlink')) {
        if (path.includes('/products/')) product = null; else party = null;
      } else if (path.endsWith('/location')) {
        const replacement = body.mode === 'CLEAR' ? null : body.mode === 'ASSIGN' ? facilityPoint :
          { ...facilityPoint, ...body.replacement, locationId: '32' };
        row = { ...row, location: replacement, locationId: replacement?.locationId ?? null };
      } else {
        row = { ...row, ...change, ...(change.facilityTypeId ? { facilityType: facilityRef(change.facilityTypeId) } : {}),
          ...(change.assetStatusId ? { assetStatus: facilityRef(change.assetStatusId) } : {}) };
      }
      row.version = path ? String(BigInt(row.version) + 1n) : '0';
      // Deliberately keep a large version for the first recorded edit below.
      if (!path) row.version = '9007199254740993';
      const link = /\/(products|parties)(\/51\/unlink)?$/.test(path);
      return reply({ facilityId, version: row.version, associationId: link ? '51' : null },
        method === 'PUT' || path.endsWith('/unlink') ? 200 : 201);
    }
    if (path.startsWith('/lookups/')) {
      const kind = path.split('/')[2];
      expect(req.headers()['accept-language']).toBe(locale);
      if (kind === 'facility-types') {
        catalogReads++;
        if (bad === 'category') return reply(facilityPage([classifications[0], { ...classifications[1], categoryLabel: 'Contradiction' }]));
        if (url.searchParams.get('afterId') === '4') return reply(facilityPage([{ ...facilityRef('5'), categoryId: '13', categoryCode: 'SECOND', categoryLabel: 'Second page' }]));
        return reply(facilityPage(classifications, '4'));
      }
      const country = url.searchParams.get('countryId') || '1';
      if (kind === 'localities' && country === '2' && delayLocality) await heldLocality;
      return reply(facilityPage(['1', '2'].map(id => ({ ...facilityRef(id, 'CAT' + id,
        kind === 'localities' && country === '2' ? 'Stale locality ' + id : 'Facility choice ' + id), countryId: kind === 'localities' ? country : null })))).catch(() => undefined);
    }
    if(path==='' && url.searchParams.has('page')){
      const pageNo=Number(url.searchParams.get('page')), size=Number(url.searchParams.get('size'));
      const source=[row,other].filter(r=>!url.searchParams.get('search')||r.code.includes(url.searchParams.get('search')!.replace('%','')));
      const content=source.slice(pageNo*size,(pageNo+1)*size).map(r=>({id:bad==='numeric'?9007199254740992:r.facilityId,code:r.code,name:r.name,
        facilityType:r.facilityType,assetStatus:r.assetStatus,ownerOrganizationUnit:null,managerOrganizationUnit:null,locality:null}));
      return reply({content,page:pageNo,size,totalElements:source.length,totalPages:bad==='cursor'?99:Math.ceil(source.length/size),first:pageNo===0,last:true});
    }
    if (path === '') {
      if (bad === 'numeric') return reply(facilityPage([{ ...row, facilityId: 9007199254740992 }]));
      if (bad === 'cursor') return reply(facilityPage([row], facilitySourceId));
      if (url.searchParams.get('afterId') === facilityId) {
        expect(url.searchParams.get('search')).toBe('FAC_%');
        return reply(facilityPage([other]));
      }
      if (url.searchParams.has('search')) return reply(facilityPage([row], facilityId));
      return reply(facilityPage([row, other]));
    }
    if (path === '/' + facilitySourceId) return reply(other);
    if (path === '/' + facilityId) return reply(bad === 'location' ? { ...row, locationId: '99' } : row);
    childReads++;
    const association = path.endsWith('/products') ? product : party;
    if (holdChild && path.endsWith('/products') && product) await heldChild;
    return reply(facilityPage(association ? [bad === 'parent' ? { ...association, facilityId: facilitySourceId } : association] : []));
  });
  await page.goto('/network/facilities'); await signIn(page);
  const main=page.getByRole('main'), inspector=page.locator('.facility-management-embedded');
  const detail=(id:string)=>'/network/assets/'+encodeURIComponent('facility:'+id);
  const openDetail=async(id:string)=>openOwnerPath(page,detail(id));
  const click=async(name:string)=>{
    if(['Correct ownership','Change status','Change parent facility'].includes(name))name='Amend';
    if(name==='Products'||name==='External counterparties'){await inspector.locator('[data-fac-section="'+(name==='Products'?'products':'parties')+'"]').getByRole('button',{expanded:false}).click();return;}
    if(name==='New facility'){await openOwnerPath(page,'/network/facilities/new');return;}
    await main.getByRole('button',{name,exact:true}).click();
  };
  await expect(main.getByRole('link',{name:'FAC_ONE',exact:true})).toBeVisible();
  expect(catalogReads).toBe(0);expect(childReads).toBe(0);
  await openOwnerPath(page,'/management/facility-classifications');
  const categories=main.getByRole('region',{name:'Categories',exact:true});
  const types=main.getByRole('region',{name:'Types',exact:true});
  await expect(categories.getByText('Station class',{exact:true})).toHaveCount(1);
  await expect(categories.getByText('Terminal class')).toBeVisible();
  await expect(categories.getByText('No recorded category')).toBeVisible();
  await expect(categories.getByRole('button',{name:/create|amend|unlink/i})).toHaveCount(0);
  await categories.getByRole('button',{name:'Next page'}).click();
  await expect(categories.getByText('Second page')).toBeVisible();
  await categories.getByRole('button',{name:'First page'}).click();
  await expect(categories.getByText('Station class')).toBeVisible();
  await expect(types.getByText('Facility choice 1',{exact:true})).toBeVisible();
  await expect(types.getByRole('button',{name:/create|amend|unlink/i})).toHaveCount(0);
  await openOwnerPath(page,'/network/facilities');
  await main.getByRole('combobox',{name:'Search',exact:true}).fill(' FAC_% ');
  await expect(main.getByRole('link',{name:'FAC_SOURCE',exact:true})).toBeVisible();
  await main.getByRole('link',{name:'FAC_SOURCE',exact:true}).click();
  await expect(inspector.getByText('Historical type',{exact:true})).toBeVisible();
  await expect(main.getByRole('heading',{name:'Source facility',exact:true,level:1})).toBeVisible();
  await expect(inspector.locator('.fac-technical')).toHaveCount(0);
  expect(childReads).toBe(0);
  async function save(title: string, method: string, path: string, fields: Record<string, string>, expected: object) {
    const form = main.getByRole('form',{name:title,exact:true});
    for(const [key,value] of Object.entries(fields)){
      const control=form.locator('[name='+key+']');
      const type=await control.evaluate(el=>el.tagName==='SELECT'||(el instanceof HTMLInputElement&&el.type==='hidden'));
      if(type)await chooseOwnerField(page,control,value);else await control.fill(value);
    }
    await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
    await expect(form.getByRole('checkbox')).toHaveCount(0);
    const version=row.version;
    await form.getByLabel('Reason',{exact:true}).fill('Synthetic correction');
    await main.getByRole('button',{name:'Submit',exact:true}).click();
    await expect(form).toHaveCount(0);
    if(!path)await expect(page).toHaveURL(new RegExp('/network/assets/facility%3A'+facilityId+'$'));
    else await expect(inspector.getByText('Server confirmed the action.',{exact:true})).toBeVisible();
    expect(writes.at(-1)).toEqual({ method, path, body: { ...expected, reason: 'Synthetic correction',
      ...(path ? { expectedVersion: version } : {}) } });
  }
  locale = 'fr';
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('fr');
  await expect(main.getByRole('heading',{name:'Source facility',level:1})).toBeVisible();
  locale = 'en';
  await page.locator('.language-picker select').selectOption('en');
  await click('New facility');
  await expect(main.getByRole('form', { name: 'Create' })).toBeVisible();
  await click('Cancel');
  await expect(main.getByRole('form')).toHaveCount(0);
  await click('New facility');
  const initialProfile = { name: 'Created facility', nominalCapacity: '123.456', installationDate: null, commissioningDate: null,
    managerOrganizationUnitId: null, supplierPartyId: '2', facilityTypeId: '1' };
  await save('Create', 'POST', '', { code: 'FAC_CREATED', name: 'Created facility', nominalCapacity: '123.456',
    ownerOrganizationUnitId: '1', assetStatusId: '1', facilityTypeId: '1', supplierPartyId: '2' },
    { ...initialProfile, code: 'FAC_CREATED', ownerOrganizationUnitId: '1', assetStatusId: '1', parentFacilityId: null });
  const base = '/' + facilityId;
  await expect(main.getByRole('heading',{name:'Created facility',level:1})).toBeVisible();
  await expect(inspector.locator('[data-fac-section=summary]')).toBeVisible();
  await click('Amend');
  await expect(inspector.locator('[data-fac-section=summary]').getByRole('form', { name: 'Amend' })).toBeVisible();
  await expect(inspector.getByRole('form')).toHaveCount(1);
  await save('Amend', 'PUT', base + '/profile', { name: 'Revised facility', facilityTypeId: '2' },
    { ...initialProfile, name: 'Revised facility', facilityTypeId: '2' });
  await click('Correct ownership');
  await save('Amend', 'PUT', base + '/ownership', { ownerOrganizationUnitId: '2' }, { ownerOrganizationUnitId: '2' });
  await click('Change status');
  await save('Amend', 'PUT', base + '/status', { assetStatusId: '2' }, { assetStatusId: '2' });
  await click('Change parent facility');
  await save('Amend', 'PUT', base + '/parent', { parentFacilityId: facilitySourceId }, { parentFacilityId: facilitySourceId });
  await click('Change location');
  await save('Change location', 'PUT', base + '/location', { mode: 'ASSIGN', sourceFacilityId: facilitySourceId },
    { mode: 'ASSIGN', sourceFacilityId: facilitySourceId, locationId: '31' });
  await click('Change location');
  const locationForm = inspector.getByRole('form', { name: 'Change location' });
  const country = locationForm.locator('[name=countryId]');
  const locality = locationForm.locator('[name=localityId]');
  await expect(locality).toBeAttached();
  await chooseOwnerField(page,locality,'1');
  delayLocality = true;
  const localityRequest = page.waitForRequest(r => r.url().includes('/lookups/localities') && new URL(r.url()).searchParams.get('countryId') === '2');
  await chooseOwnerField(page,country,'2');
  await localityRequest;
  await expect(locality).toHaveValue('');
  await chooseOwnerField(page,country,'');
  await expect(locality).toHaveValue('');
  releaseLocality();
  await expect(locality).toBeAttached();
  await locality.locator('..').getByRole('combobox').click();
  await expect(page.getByRole('option',{name:/Stale locality/})).toHaveCount(0);await page.keyboard.press('Escape');
  await chooseOwnerField(page,locality,'1');
  await chooseOwnerField(page,locality,'');
  await save('Change location', 'PUT', base + '/location', { latitudeDeg: '35.125', longitudeDeg: '3.125', nameEn: 'New point' },
    { mode: 'REPLACE', replacement: { nameAr: null, nameFr: null, nameEn: 'New point', latitudeDeg: 35.125, longitudeDeg: 3.125, elevationM: 125, localityId: null } });
  await click('Change location');
  await save('Change location', 'PUT', base + '/location', { mode: 'CLEAR' }, { mode: 'CLEAR' });
  await click('Products');
  await click('Link product');
  holdWrite = true; holdChild = true;
  const productWrite = page.waitForRequest(r => r.method() === 'POST' && r.url().includes(base + '/products'));
  const childRead = page.waitForRequest(r => r.method() === 'GET' && r.url().includes(base + '/products'));
  const savingProduct = save('Link product', 'POST', base + '/products', { productId: '1' }, { productId: '1' });
  await productWrite;
  await expect(inspector.locator('[data-fac-section=summary] button')).toBeDisabled();
  releaseWrite(); holdWrite = false;
  await childRead;
  await expect(page.getByRole('form', { name: 'Link product' })).toHaveCount(0);
  await expect(page.getByText('Server confirmed the action.')).toHaveCount(0);
  releaseChild(); holdChild = false;
  await savingProduct;
  await click('Unlink');
  await save('Unlink', 'POST', base + '/products/51/unlink', {}, {});
  await click('External counterparties');
  await click('Link counterparty');
  await save('Link counterparty', 'POST', base + '/parties', { partyId: '1', partyRoleId: '2' }, { partyId: '1', partyRoleId: '2' });
  await click('Unlink');
  await save('Unlink', 'POST', base + '/parties/51/unlink', {}, {});
  expect(row.supplierPartyId).toBe('2');
  await click('Record lifecycle dates');
  await save('Record lifecycle dates', 'PUT', base + '/lifecycle', { decommissioningDate: '2025-01-01', retirementDate: '2025-02-01' },
    { decommissioningDate: '2025-01-01', retirementDate: '2025-02-01' });
  await expect(page.getByRole('button', { name: /delete/i })).toHaveCount(0);
  await click('Amend');
  await inspector.getByRole('form', { name: 'Amend' }).locator('[name=name]').fill('Unsaved draft');
  const composition = main.getByRole('link', { name: 'Composition', exact: true });
  await expect(main.getByRole('link', { name: 'Back to records', exact: true })).toHaveCount(0);
  page.once('dialog', dialog => dialog.dismiss());
  await composition.click();
  await expect(inspector.getByRole('form',{name:'Amend'})).toBeVisible();
  page.once('dialog',dialog=>dialog.accept());
  await composition.click();
  await expect(page).toHaveURL(/\/composition$/);
  await main.getByRole('link', { name: 'Information', exact: true }).click();
  await expect(inspector).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  const lifecycleDates = inspector.locator('[data-fac-section="lifecycle"] .fac-values > div');
  await expect(lifecycleDates).toHaveCount(4);
  const positions = await lifecycleDates.evaluateAll(fields => fields.map(field => {
    const { top, width } = field.getBoundingClientRect();
    return { top, width };
  }));
  expect(positions.every(field => Math.abs(field.top - positions[0].top) < 1 &&
    Math.abs(field.width - positions[0].width) < 1)).toBe(true);
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  locale='fr';await page.locator('.language-picker select').selectOption('fr');
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  locale='ar';await page.locator('.language-picker select').selectOption('ar');
  await expect.poll(()=>page.evaluate(()=>document.dir==='rtl'&&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  locale='en';await page.locator('.language-picker select').selectOption('en');
  await page.setViewportSize({width:1440,height:900});
  product={associationId:'51',facilityId,product:facilityRef('1')};
  bad='parent';await click('Products');
  await expect(main.getByRole('alert')).toBeVisible();
  await expect(inspector.locator('[data-fac-section=summary]')).toHaveCount(0);
  bad='location';await openOwnerPath(page,'/profile');await openDetail(facilityId);
  await expect(main.getByRole('alert')).toBeVisible();
  await expect(inspector.locator('[data-fac-section=summary]')).toHaveCount(0);
  bad='category';await openOwnerPath(page,'/management/facility-classifications');
  await expect(main.getByRole('alert')).toBeVisible();
  await expect(main.getByText('Contradiction')).toHaveCount(0);
  for(const variant of ['numeric','cursor']){
    bad=variant;await openOwnerPath(page,'/profile');await openOwnerPath(page,'/network/facilities');
    await expect(main.getByRole('alert')).toBeVisible();
    await expect(main.locator('.register-table tbody tr')).toHaveCount(0);
  }
});

test('Facility appointment and independent permissions fail closed without replay @p10606', async ({ page }) => {
  await mockManagementIdentity(page);
  await page.route(api+'/workspace/network/assets/**',route=>route.fulfill({status:403}));
  let permissions = ['facility.manage'];
  let facilityReads = 0;
  let writes = 0;
  let appointmentCount = 0;
  let fail = 409;
  let revoked = false;
  let delayProduct = false;
  let delayCatalog = false;
  let releaseCatalog!: () => void;
  const lateCatalog = new Promise<void>(resolve => { releaseCatalog = resolve; });
  let releaseProduct!: () => void;
  const late = new Promise<void>(resolve => { releaseProduct = resolve; });
  const grant = (id: number, roleId: number, roleCode: string) => ({
    id, roleId, userId: 10, roleCode, companyId: 1, scopeType: 'GLOBAL', validFrom: '2026-01-01T00:00:00Z',
    validTo: null, revokedAt: null, revokedBy: null, grantedBy: 8, reason: 'Synthetic correction',
  });
  const pair = { readGrant: grant(21, 4, 'FAC_READ'), manageGrant: grant(22, 5, 'FAC_MANAGE') };
  await page.route(/\/hyflo\/api\/v1\/(?:me\/permissions|platform\/roles|identity\/users|facilities)/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.split('/v1')[1];
    if (path === '/me/permissions') return route.fulfill({ json: { companyId: 1, permissionCodes: permissions } });
    if (path === '/identity/users') return route.fulfill({ json: [
      { id: 10, companyId: 1, username: 'facility.target', userTypeCode: 'HUMAN', userStatusCode: 'ACTIVE' },
    ] });
    if (path === '/platform/roles') return route.fulfill({ json: [3, 4, 5].map(id => ({
      id, code: id === 4 ? 'FAC_READ' : id === 5 ? 'FAC_MANAGE' : 'MIXED', displayName: 'Role ' + id, enabled: true, platformRole: false,
    })) });
    if (path.endsWith('/permissions')) {
      const codes = path.includes('/3/') ? ['facility.read', 'facility.manage'] : path.includes('/4/') ? ['facility.read'] : ['facility.manage'];
      return route.fulfill({ json: codes.map((code, index) => ({ id: index + 1, code, supported: true, platformPermission: false })) });
    }
    if (path.endsWith('/facility-manager-initialize')) {
      appointmentCount++;
      expect(url.searchParams.get('companyId')).toBe('1');
      expect(request.postDataJSON()).toEqual({ readRoleId: 4, manageRoleId: 5, reason: 'Synthetic correction' });
      return route.fulfill({ status: 201, json: pair });
    }
    if (path.endsWith('/role-grants')) return route.fulfill({ json: url.searchParams.get('afterId') === '20' ? [pair.readGrant, pair.manageGrant] : [pair.manageGrant] });
    if (path.startsWith('/facilities')) {
      expect(url.searchParams.get('companyId')).toBe('1');
      if (request.method() !== 'GET') {
        writes++;
        return route.fulfill({ status: fail, json: { facilityId: '1', private: 'Protected response' } });
      }
      facilityReads++;
      if (revoked) return route.fulfill({ status: 403, json: { private: 'Protected response' } });
      if (path.endsWith('/lookups/facility-types') && delayCatalog) {
        await lateCatalog;
        return route.fulfill({ status: 403 }).catch(() => undefined);
      }
      if (path.includes('/lookups/')) return route.fulfill({ json: facilityPage([facilityRef('1'), facilityRef('2')]) });
      if (path.endsWith('/products') && delayProduct) {
        await late;
        return route.fulfill({ status: 403 }).catch(() => undefined);
      }
      if (path.endsWith('/products') || path.endsWith('/parties')) return route.fulfill({ json: facilityPage([]) });
      return route.fulfill({ json: path === '/facilities' ? facilityPage([facilityRecord]) : facilityRecord });
    }
    return route.fulfill({ status: 403 });
  });
  await page.goto('/management');
  await signIn(page);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('First manager appointments');
  await click('First facility manager');
  await chooseNamedAccount(page, '10');
  await page.getByLabel('Prepared read role').selectOption('3');
  await page.getByLabel('Prepared manage role').selectOption('5');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByLabel('Prepared read role').selectOption('5');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByLabel('Prepared read role').selectOption('4');
  await page.getByRole('checkbox', { name: /facility.target.*FAC_READ.*FAC_MANAGE/ }).check();
  await submitManagement(page, 'First manager appointments');
  await expect(page.getByText(/FAC_READ · #21 \/ FAC_MANAGE · #22/)).toBeVisible();
  expect(appointmentCount).toBe(1);
  const detailPath='/network/assets/'+encodeURIComponent('facility:'+facilityId);
  const reopen=async()=>{await openOwnerPath(page,'/profile');await openOwnerPath(page,detailPath);};
  const main=page.getByRole('main'), inspector=page.locator('.facility-management-embedded');
  await openOwnerPath(page,detailPath);
  await expect(main.getByRole('alert')).toContainText('This data is unavailable to your account.');
  expect(facilityReads).toBe(0);
  permissions=['facility.read'];await reopen();
  await expect(inspector.getByRole('region',{name:'Summary'})).toBeVisible();
  await expect(main.getByRole('button',{name:'Amend',exact:true})).toHaveCount(0);
  await openOwnerPath(page,'/management/facility-classifications');
  await expect(main.getByRole('region',{name:'Types'}).getByText('Facility choice 1')).toBeVisible();
  await expect(main.getByRole('button',{name:'New facility',exact:true})).toHaveCount(0);
  delayCatalog=true;
  const catalogPending=page.waitForRequest(request=>request.url().includes('/lookups/facility-types'));
  await openOwnerPath(page,'/profile');await openOwnerPath(page,'/management/facility-classifications');await catalogPending;
  await reopen();releaseCatalog();delayCatalog=false;
  await expect(inspector.getByRole('region',{name:'Summary'})).toBeVisible();
  permissions.push('facility.manage');
  for(const [index,status] of [409,503,200,403].entries()){
    fail=status;await reopen();
    await inspector.getByRole('button',{name:'Amend',exact:true}).click();
    const form=inspector.getByRole('form',{name:'Amend',exact:true});
    await chooseOwnerField(page,form.locator('[name=assetStatusId]'),'2');
    await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
    await expect(form.getByRole('checkbox')).toHaveCount(0);
    await form.getByLabel('Reason',{exact:true}).fill('Synthetic correction');
    await inspector.getByRole('button',{name:'Submit',exact:true}).click();
    await expect(main.getByRole('alert')).toBeVisible();
    expect(writes).toBe(index+1);
    await expect(main.getByText('Protected response')).toHaveCount(0);
    if(status!==409)await expect(inspector.locator('[data-fac-section=summary]')).toHaveCount(0);
  }
  await reopen();
  delayProduct=true;
  const pending=page.waitForRequest(request=>request.url().includes('/facilities/'+facilityId+'/products'));
  await inspector.locator('[data-fac-section=products]').getByRole('button',{expanded:false}).click();await pending;
  await inspector.locator('[data-fac-section=parties]').getByRole('button',{expanded:false}).click();
  await expect(inspector.getByText('No records on this page.')).toBeVisible();
  releaseProduct();delayProduct=false;
  await expect(inspector.locator('[data-fac-section=summary]')).toBeVisible();
  revoked=true;
  await inspector.locator('[data-fac-section=products]').getByRole('button',{expanded:false}).click();
  await expect(main.getByText('This data is unavailable to your account.')).toBeVisible();
  await expect(inspector.locator('[data-fac-section=summary]')).toHaveCount(0);
  expect(writes).toBe(4);
});

const networkRef = (id: string) => ({ id, code: 'REF' + id, label: 'Choice ' + id, active: true });
const frozenSystem = { systemId: '1', version: '9007199254740997', revisionBlocked: true, code: 'FROZEN',
  nameEn: 'Recorded system', nameAr: null, nameFr: null, commissioningDate: null, retirementDate: null,
  productId: null, product: null, ownerOrganizationUnitId: '1', ownerOrganizationUnit: networkRef('1'),
  operationalStatusId: '1', operationalStatus: networkRef('1'), pipelineSystemTypeId: '1', pipelineSystemType: networkRef('1') };

test('Network named commands preserve parent, precision and coordinate order @p10607', async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockManagementIdentity(page);
  const target = page, companyId = 1, root = '/topology/systems', reason = 'Synthetic network verification';
  const owner = '1', unit = '2', type = '1', alternateType = '2', lineType = '1', alternateLine = '2';
  const status = '1', reviewed = '2', product = '9007199254740995', party = '1', link = '1', flow = '2';
  const departure = '1', arrival = '2', unlocated = '3';
  const contracts: Record<string, string> = {
    SystemProfile: 'nameAr nameFr nameEn pipelineSystemTypeId expectedVersion reason',
    Ownership: 'ownerOrganizationUnitId expectedVersion reason',
    Status: 'operationalStatusId expectedVersion reason',
    SystemLifecycle: 'commissioningDate retirementDate expectedVersion reason',
    SystemProduct: 'productId expectedVersion reason',
    SystemCreate: 'code nameAr nameFr nameEn pipelineSystemTypeId ownerOrganizationUnitId operationalStatusId commissioningDate retirementDate productId reason',
    PipelineProfile: 'name pipelineTypeId expectedVersion reason',
    PipelineTechnical: 'nominalDiameter nominalThickness nominalRoughness nominalConstructionMaterial lengthKm designMaxPressureBarAbsolute designMinPressureBarAbsolute operatingMaxPressureBarAbsolute operatingMinPressureBarAbsolute designCapacity operatingCapacity expectedVersion reason',
    Endpoints: 'departureFacilityId arrivalFacilityId expectedVersion reason',
    AssetLifecycle: 'installationDate commissioningDate decommissioningDate retirementDate expectedVersion reason',
    PipelineCreate: 'code name pipelineTypeId nominalDiameter nominalThickness nominalRoughness nominalConstructionMaterial lengthKm designMaxPressureBarAbsolute designMinPressureBarAbsolute operatingMaxPressureBarAbsolute operatingMinPressureBarAbsolute designCapacity operatingCapacity departureFacilityId arrivalFacilityId ownerOrganizationUnitId operationalStatusId installationDate commissioningDate decommissioningDate retirementDate expectedVersion reason',
    SegmentProfile: 'name terrainType expectedVersion reason',
    SegmentTechnical: 'outsideDiameterMm wallThicknessMm lengthKm roughnessMm expectedVersion reason',
    SegmentChainage: 'startPointKm endPointKm expectedVersion reason',
    SegmentManager: 'managerOrganizationUnitId expectedVersion reason',
    SegmentCreate: 'code name terrainType outsideDiameterMm wallThicknessMm lengthKm roughnessMm startPointKm endPointKm departureFacilityId arrivalFacilityId managerOrganizationUnitId operationalStatusId installationDate commissioningDate decommissioningDate retirementDate expectedVersion reason',
    CoordinateCorrection: 'latitudeDeg longitudeDeg elevationM chainageKm expectedVersion reason',
    CoordinateCreate: 'sequence latitudeDeg longitudeDeg elevationM chainageKm expectedVersion reason',
    NodeCorrection: 'name expectedVersion reason',
    ConnectionCorrection: 'from to pipelineSegmentId connectionTypeId flowDirectionId expectedVersion reason',
    ConnectionCreate: 'code from to pipelineSegmentId connectionTypeId flowDirectionId expectedVersion reason',
    SupplierCorrection: 'partyId pipelineSegmentId supplyDate contractReference batchReference expectedVersion reason',
    SupplierCreate: 'partyId pipelineSegmentId supplyDate contractReference batchReference expectedVersion reason',
    SystemFacilityLink: 'facilityId expectedVersion reason',
    VersionedReason: 'expectedVersion reason',
  };
  const kinds: Record<string, string> = { systems: 'System', pipelines: 'Pipeline', segments: 'Segment',
    coordinates: 'Coordinate', nodes: 'Node', connections: 'Connection', suppliers: 'Supplier', facilities: 'Association' };
  const units: Record<string, object> = {
    pipelines: { lengthUnit: 'KILOMETRE', pressureUnit: 'BAR_ABSOLUTE', capacityUnit: 'CUBIC_METRE_PER_HOUR' },
    segments: { lengthUnit: 'KILOMETRE', dimensionUnit: 'MILLIMETRE', chainageUnit: 'KILOMETRE',
      constructionMaterialId: null, exteriorCoatingId: null, interiorCoatingId: null },
    coordinates: { datum: 'WGS84', angularUnit: 'DEGREE', elevationUnit: 'METRE', chainageUnit: 'KILOMETRE' },
  };
  const records: Record<string, Record<string, any>[]> = {};
  let serial = 9007199254741000n;
  let revision = -1n;
  let locale = 'en';
  let malformed = false;
  const topologyReads: string[] = [];
  await page.route(api + '/me/permissions**', route => route.fulfill({ json: { companyId, permissionCodes: ['topology.read', 'topology.manage'] } }));
  await page.route(api + '/topology/**', async route => {
    const request = route.request(), url = new URL(request.url());
    const send = (json: unknown, status = 200) => route.fulfill({ status, json });
    expect(url.searchParams.get('companyId')).toBe('1');
    const path = url.pathname.split('/topology/')[1];
    if (request.method() === 'GET' && /^pipelines\/[0-9]+$/.test(path)) {
      const found = (records.pipelines ?? []).find(row => row.pipelineId === path.split('/')[1]);
      if (!found) return send({}, 403);
      return send({...found,systemId:records.systems[0].systemId,version:String(revision),revisionBlocked:false});
    }
    if (path.startsWith('lookups/')) {
      expect(request.headers()['accept-language']).toBe(locale);
      return send(facilityPage(['1', '2', '3', product].map(networkRef)));
    }
    const parts = path.split('/');
    const index = parts.map(key => Boolean(kinds[key])).lastIndexOf(true);
    const kind = parts[index], type = kinds[kind], key = type.toLowerCase() + 'Id';
    const [id, suffix] = parts.slice(index + 1);
    const rows = records[kind] ??= [];
    const parents = Object.fromEntries(['systemId', 'pipelineId', 'segmentId'].slice(0, index / 2).map((k, i) => [k, parts[2 * i + 1]]));
    const header = { ...parents, version: String(revision), revisionBlocked: false };
    if (request.method() === 'GET') {
      topologyReads.push(path);
      const items = rows.map(row => ({ ...row, ...header }));
      if (kind === 'systems') {
        if (id === '1') return send(frozenSystem);
        const search = url.searchParams.get('search')?.toLowerCase();
        const systems: Record<string, any>[] = [frozenSystem, ...items];
        if(!id&&url.searchParams.has('page')){
          const found=search?systems.filter(row=>String(row.code).toLowerCase().startsWith(search)):systems;
          const pageNo=Number(url.searchParams.get('page')),size=Number(url.searchParams.get('size'));
          return send({content:found.slice(pageNo*size,(pageNo+1)*size).map(row=>({id:row.systemId,code:row.code,name:row.nameEn,product:row.product??null,systemType:row.pipelineSystemType??null,operationalStatus:row.operationalStatus??null,ownerOrganizationUnit:row.ownerOrganizationUnit??null})),page:pageNo,size,totalElements:found.length,totalPages:Math.ceil(found.length/size),first:pageNo===0,last:true});
        }
        return send(id ? items[0] : facilityPage(search ? systems.filter(row => String(row.code).toLowerCase().startsWith(search)) : systems));
      }
      if (id) return send(items[0]);
      if (malformed) return send({ ...header, systemId: '2', items: [], nextAfterId: null });
      if (kind === 'coordinates') {
        expect(url.searchParams.has('afterId')).toBe(false);
        const offset = Number(url.searchParams.get('afterSequence'));
        return send({ ...header, items: items.slice(offset, offset + 1), nextAfterSequence: items.length > offset + 1 ? offset + 1 : null });
      }
      return send({ ...header, ...facilityPage(items) });
    }
    const body = request.postDataJSON();
    const action = suffix ? suffix[0].toUpperCase() + suffix.slice(1) : id ? 'Correction' : 'Create';
    const contract = kind === 'facilities' ? id ? 'VersionedReason' : 'SystemFacilityLink' :
      contracts[type + action] ? type + action : action === 'Lifecycle' ? 'AssetLifecycle' : action;
    expect(Object.keys(body).sort()).toEqual(contracts[contract].split(' ').sort());
    expect(body.expectedVersion).toBe(revision < 0n ? undefined : String(revision));
    const { reason, expectedVersion, ...values } = body;
    if (kind === 'systems' && !id) expect(values).toMatchObject({ nameFr: null, nameAr: null, productId: null });
    if (kind === 'coordinates' && !id) expect(typeof values.sequence).toBe('number');
    if (kind === 'connections') for (const side of ['from', 'to']) {
      if (!id) {
        const node = values[side].newNode;
        expect(values[side]).toEqual({ newNode: { code: expect.any(String), name: expect.any(String), facilityId: side === 'from' ? departure : arrival } });
        const nodeId = String(++serial);
        (records.nodes ??= []).push({ ...node, nodeId, facility: networkRef(node.facilityId) });
        values[side + 'NodeId'] = nodeId;
      } else {
        expect(values[side]).toEqual({ nodeId: records.nodes[side === 'from' ? 0 : 1].nodeId });
        values[side + 'NodeId'] = values[side].nodeId;
      }
      delete values[side];
    }
    for (const k of Object.keys(values)) if (k.endsWith('Id') && !['fromNodeId', 'toNodeId', 'pipelineSegmentId'].includes(k))
      values[k.slice(0, -2)] = values[k] ? networkRef(values[k]) : null;
    const resourceId = id ?? (kind === 'coordinates' ? String(20 - values.sequence) : String(++serial));
    const position = rows.findIndex(r => r[key] === resourceId);
    if (suffix === 'unlink') {
      if (rows[position].facilityId === departure) return send({}, 409);
      rows.splice(position, 1);
    } else if (id) Object.assign(rows[position], values);
    else rows.push({ ...units[kind], ...values, [key]: resourceId });
    revision = revision === 0n ? 9007199254740998n : revision + 1n;
    return send({ systemId: parts[1] ?? resourceId, resourceId, version: String(revision) }, id ? 200 : 201);
  });
  await page.route(api + '/workspace/network/pipelines/**', route => route.fulfill({status:403}));
  await page.goto('/network/pipeline-systems');
  await signIn(page);
  const main=page.getByRole('main');
  await expect(main.getByRole('link',{name:'FROZEN',exact:true})).toBeVisible();
  const search=main.getByRole('combobox',{name:'Search',exact:true});
  const literal=page.waitForRequest(r=>new URL(r.url()).pathname.endsWith('/topology/systems')&&new URL(r.url()).searchParams.get('search')==='FROZEN%_');
  await search.fill('FROZEN%_');
  expect(new URL((await literal).url()).searchParams.get('page')).toBe('0');
  await expect(main.getByText('No records on this page.',{exact:true})).toBeVisible();
  await search.fill('FROZEN');await main.getByRole('link',{name:'FROZEN',exact:true}).click();
  await expect(main.getByRole('note')).toContainText('Revision recorded');
  await expect(main.locator('.net-management [data-action]')).toHaveCount(0);
  await page.setViewportSize({width:390,height:844});
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  locale='fr';await page.locator('.language-picker select').selectOption(locale);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  locale='ar';await page.locator('.language-picker select').selectOption(locale);
  await expect.poll(()=>page.evaluate(()=>document.dir==='rtl'&&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  locale='en';await page.locator('.language-picker select').selectOption(locale);
  await page.setViewportSize({width:1440,height:900});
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
  await expect(area.locator('.asset-tabs').getByText('Segments',{exact:true})).toHaveCount(0);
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
  const w12Response = target.waitForResponse(r => new URL(r.url()).pathname.endsWith('/v1' + pipe + '/profile') && r.request().method() === 'PUT');
  await inline.getByRole('button', { name: 'Submit' }).click();
  const w12Ack = await w12Response;
  expect(w12Ack.status()).toBe(200);
  expect(w12Ack.request().postDataJSON().expectedVersion).toBe(version);
  expect(w12Ack.request().postDataJSON().reason).toBe(reason);
  version = (await w12Ack.json()).version;
  await expect(canonical.locator('[data-owner-ack="' + pipeId + '"]')).toHaveAttribute('data-owner-version', version);
  // W13 refinement: clearing either facility is a draft-only operation.
  const endpointSection = canonical.locator('.pipeline-endpoints');
  const endpointVersion = version;
  for (const [field, expected] of Object.entries(endpoints)) {
    await endpointSection.locator('[data-section-edit=endpoints]').click();
    const editor = endpointSection.locator('form.pipeline-inline-editor');
    await expect(editor.getByRole('combobox')).toHaveCount(2);
    await expect(editor.getByRole('button', { name: /Next page|First page|Previous page/ })).toHaveCount(0);
    const input = editor.locator('[data-value="' + field + '"]').getByRole('combobox');
    await expect(input).toHaveValue('Choice ' + expected);
    await input.fill('');
    await input.press('Escape');
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(endpointSection.locator('[data-value="' + field + '"]')).toContainText('Choice ' + expected);
    expect(String(revision)).toBe(endpointVersion);
    await endpointSection.locator('[data-section-edit=endpoints]').click();
    await expect(editor.locator('[data-value="' + field + '"]').getByRole('combobox')).toHaveValue('Choice ' + expected);
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  }
  // W13: admitted engineering tabs retain the canonical pipeline and parent scope.
  const engineeringTabs = canonical.locator('.asset-tabs');
  await expect(engineeringTabs.getByText('Linked facilities', { exact: true })).toHaveCount(0);
  await expect(engineeringTabs.getByRole('link', { name: 'Coordinates', exact: true })).toHaveCount(0);
  await expect(engineeringTabs.getByRole('link', { name: 'Suppliers', exact: true })).toHaveCount(0);
  await expect(engineeringTabs.getByRole('button', { name: 'Alarms', exact: true })).toBeDisabled();
  for (const [label, suffix, expectedRead] of [
    ['Segments', 'segments', pipe + '/segments'],
  ]) {
    const link = engineeringTabs.getByRole('link', { name: label, exact: true });
    await expect(link).toHaveAttribute('href', '/network/pipelines/' + pipeId + '/' + suffix);
    const before = topologyReads.length;
    await link.click();
    await expect(target).toHaveURL(new RegExp('/network/pipelines/' + pipeId + '/' + suffix + '$'));
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect.poll(() => topologyReads.slice(before)).toContain(expectedRead.slice('/topology/'.length));
    expect(topologyReads.slice(before)).not.toContain((pipe + '/facilities').slice('/topology/'.length));
  }
  await engineeringTabs.getByRole('link', { name: 'Information', exact: true }).click();
  await expect(target).toHaveURL(new RegExp('/network/pipelines/' + pipeId + '$'));
  await expect(canonical.getByRole('link',{name:'Engineering records'})).toHaveCount(0);
  await expect(canonical.locator('[data-value=name]')).toContainText('Reviewed line W12');

  await section('segments');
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
  const coords = segment + '/coordinates';
  const first = await save(coords, 'create', { sequence: '1', latitudeDeg: '35.1234567', longitudeDeg: '3', elevationM: '200', chainageKm: '0' });
  await save(coords + '/' + first, 'correct', { elevationM: '201' }, first);
  const middle = await save(coords, 'create', { sequence: '2', latitudeDeg: '35.15', longitudeDeg: '3.03' });
  await expect(area.locator('form.pipeline-inline-editor')).toHaveCount(0);
  const last = await save(coords, 'create', { sequence: '3', latitudeDeg: '35.17', longitudeDeg: '3.06', elevationM: '220', chainageKm: '9' });
  // Coordinate paging and persisted values are asserted in the canonical inline region below.
  await back(2);
  // W13-B: independently admitted pipeline workspace embeds the selected segment's coordinates.
  await openRecord(pipeId);
  await canonical.locator('.asset-tabs').getByRole('link', { name: 'Segments', exact: true }).click();
  await expect(canonical.locator('[data-record="' + segmentId + '"] button')).toHaveCount(0);
  const segmentDetail = canonical.locator('[data-selected-record="' + segmentId + '"]');
  await expect(segmentDetail.locator('.segment-position bdi')).toHaveText('1 / 1');
  await expect(segmentDetail.getByRole('button', { name: 'Previous segment', exact: true })).toBeDisabled();
  await expect(segmentDetail.getByRole('button', { name: 'Next segment', exact: true })).toBeDisabled();
  const summarySection = segmentDetail.locator('section.pipeline-inline-section[aria-label="Summary"]');
  await expect(summarySection.locator('button[data-action]')).toHaveCount(1);
  await expect(summarySection.locator('.record-fields [data-value=name]')).toHaveText('Reviewed section');
  await expect(segmentDetail.locator('section.pipeline-inline-section')).toHaveCount(4);
  const embeddedCoordinates = segmentDetail.getByRole('region', { name: 'Coordinates', exact: true });
  const toggle = embeddedCoordinates.getByRole('button', { name: /Coordinates/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(embeddedCoordinates.locator('[data-record]')).toHaveCount(0);
  await toggle.click();
  await expect(embeddedCoordinates.getByRole('button', { name: /Coordinates/ })).toHaveAttribute('aria-expanded', 'true');
  const coordinatePager = embeddedCoordinates.locator('.management-toolbar-line .segment-position');
  await expect(coordinatePager.locator('bdi')).toHaveText('1');
  await expect(coordinatePager.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await coordinatePager.getByRole('button', { name: 'Next page' }).click();
  await expect(embeddedCoordinates.locator('[data-record="' + middle + '"]')).toBeVisible();
  await expect(coordinatePager.locator('bdi')).toHaveText('2');
  await coordinatePager.getByRole('button', { name: 'Previous page' }).click();
  await expect(coordinatePager.locator('bdi')).toHaveText('1');
  const coordinateRow = embeddedCoordinates.locator('[data-record="' + first + '"]');
  await expect(coordinateRow).toBeVisible();
  await expect(coordinateRow.locator('[data-value=latitudeDeg]')).toHaveText('35.1234567');
  await expect(coordinateRow.locator('[data-value=sequence]')).toHaveText('1');
  await expect(coordinateRow.locator('[data-value=elevationM]')).toHaveText('201.000');
  const beforeCancel = revision;
  await coordinateRow.locator('[data-action=correct]').click();
  await coordinateRow.locator('[name=elevationM]').fill('202');
  await expect(coordinatePager.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await expect(coordinateRow.locator('.coordinate-inline-edit-fields .coordinate-inline-row')).toHaveCount(1);
  const coordinateReason = coordinateRow.getByRole('textbox', { name: 'Reason', exact: true });
  await expect(coordinateReason).toBeVisible();
  await expect(coordinateReason).toHaveAttribute('placeholder', 'Reason');
  await expect(coordinateReason).toHaveAttribute('required', '');
  await expect(coordinateReason).toHaveAttribute('maxlength', '255');
  await expect(coordinateRow.locator('.coordinate-inline-reason')).toHaveText('');
  await coordinateRow.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(coordinateRow.locator('[data-value=elevationM]')).toHaveText('201.000');
  expect(revision).toBe(beforeCancel);
  const embeddedSuppliers = segmentDetail.getByRole('region', { name: 'Suppliers', exact: true });
  const supplierToggle = embeddedSuppliers.getByRole('button', { name: /Suppliers/ });
  await expect(supplierToggle).toHaveAttribute('aria-expanded', 'false');
  const beforeSupplierRead = topologyReads.length;
  await supplierToggle.click();
  await expect(supplierToggle).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => topologyReads.slice(beforeSupplierRead)).toContain((pipe + '/suppliers').slice('/topology/'.length));
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const supplierPager = embeddedSuppliers.locator('.management-toolbar-line .segment-position');
  await expect(supplierPager.locator('bdi')).toHaveText('1');
  await expect(supplierPager.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await expect(supplierPager.getByRole('button', { name: 'Next page' })).toBeDisabled();
  const supplierHeader = embeddedSuppliers.locator('.coordinate-inline-heading');
  await expect(supplierHeader.locator(':scope > span')).toHaveCount(6);
  await expect(supplierHeader.locator(':scope > span').nth(4)).toHaveText('');
  const beforeSupplierCancel = revision;
  await embeddedSuppliers.locator('button[data-action=create]').click();
  await expect(embeddedSuppliers.getByRole('combobox', { name: 'Supplier', exact: true })).toBeVisible();
  await expect(embeddedSuppliers.locator('.coordinate-inline-reason input')).toHaveAttribute('required', '');
  await embeddedSuppliers.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(revision).toBe(beforeSupplierCancel);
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
  const beforeSystemFacilities = topologyReads.length;
  await section('facilities');
  const links = system + '/facilities';
  await expect.poll(() => topologyReads.slice(beforeSystemFacilities)).toContain(links.slice('/topology/'.length));
  expect(topologyReads.slice(beforeSystemFacilities)).not.toContain((pipe + '/facilities').slice('/topology/'.length));
  const dependent = await save(links, 'create', { facilityId: departure });
  const safe = await save(links, 'create', { facilityId: unlocated });
  await save(links + '/' + dependent + '/unlink', 'unlink', {}, dependent, true);
  await save(links + '/' + safe + '/unlink', 'unlink', {}, safe);
  await expect(record(safe)).toHaveCount(0);
  await back(1);
  await openRecord('1');
  await expect(area.getByRole('note')).toContainText('Revision recorded');
  await expect(area.locator('[data-selected-record="1"]')).toBeVisible();
  await expect(area.locator('.asset-tabs').getByText('Segments',{exact:true})).toHaveCount(0);
  await openOwnerPath(target,systemRoute(systemId));
  malformed=true;
  await section('nodes');
  await expect(area.getByRole('alert')).toBeVisible();
  await expect(area.locator('.net-management [data-action]')).toHaveCount(0);
});

test('Network appointment and independent permissions fail closed without replay @p10607', async ({ page }) => {
  await mockManagementIdentity(page);
  let permissions = ['topology.manage'];
  let networkReads = 0;
  let writes = 0;
  let appointmentCount = 0;
  let fail = 409;
  let malformed = false;
  let revoked = false;
  let delayNodes = false;
  let releaseNodes!: () => void;
  const late = new Promise<void>(resolve => { releaseNodes = resolve; });
  let releaseWrite!: () => void;
  const pendingWrite = new Promise<void>(resolve => { releaseWrite = resolve; });
  const grant = (id: number, roleId: number, roleCode: string) => ({
    id, roleId, userId: 10, roleCode, companyId: 1, scopeType: 'GLOBAL', validFrom: '2026-01-01T00:00:00Z',
    validTo: null, revokedAt: null, revokedBy: null, grantedBy: 8, reason: 'Synthetic correction',
  });
  const pair = { readGrant: grant(21, 4, 'FAC_READ'), manageGrant: grant(22, 5, 'FAC_MANAGE') };
  await page.route(/\/hyflo\/api\/v1\/(?:me\/permissions|platform\/roles|identity\/users|topology)/, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.split('/v1')[1];
    if (path === '/me/permissions') return route.fulfill({ json: { companyId: 1, permissionCodes: permissions } });
    if (path === '/identity/users') return route.fulfill({ json: [
      { id: 10, companyId: 1, username: 'facility.target', userTypeCode: 'HUMAN', userStatusCode: 'ACTIVE' },
    ] });
    if (path === '/platform/roles') return route.fulfill({ json: [3, 4, 5].map(id => ({
      id, code: id === 4 ? 'FAC_READ' : id === 5 ? 'FAC_MANAGE' : 'MIXED', displayName: 'Role ' + id, enabled: true, platformRole: false,
    })) });
    if (path.endsWith('/permissions')) {
      const codes = path.includes('/3/') ? ['topology.read', 'topology.manage'] : path.includes('/4/') ? ['topology.read'] : ['topology.manage'];
      return route.fulfill({ json: codes.map((code, index) => ({ id: index + 1, code, supported: true, platformPermission: false })) });
    }
    if (path.endsWith('/network-manager-initialize')) {
      appointmentCount++;
      expect(url.searchParams.get('companyId')).toBe('1');
      expect(request.postDataJSON()).toEqual({ readRoleId: 4, manageRoleId: 5, reason: 'Synthetic correction' });
      return route.fulfill({ status: 201, json: pair });
    }
    if (path.endsWith('/role-grants')) return route.fulfill({ json: url.searchParams.get('afterId') === '20' ? [pair.readGrant, pair.manageGrant] : [pair.manageGrant] });
    if (path.startsWith('/topology')) {
      expect(url.searchParams.get('companyId')).toBe('1');
      if (request.method() !== 'GET') {
        writes++;
        if (writes === 1) await pendingWrite;
        return route.fulfill({ status: fail, json: { facilityId: '1', private: 'Protected response' } });
      }
      networkReads++;
      if (revoked) return route.fulfill({ status: 403, json: { private: 'Protected response' } });
      if (path.includes('/lookups/')) return route.fulfill({ json: facilityPage([networkRef('1'), networkRef('2')]) });
      if (path.endsWith('/nodes') && delayNodes) {
        await late;
        return route.fulfill({ status: 403 }).catch(() => undefined);
      }
      const row = { ...frozenSystem, revisionBlocked: false };
      if(path==='/topology/systems'&&url.searchParams.has('page'))return route.fulfill({json:{content:[{id:row.systemId,code:row.code,name:row.nameEn,product:row.product,systemType:row.pipelineSystemType,operationalStatus:row.operationalStatus,ownerOrganizationUnit:row.ownerOrganizationUnit}],page:0,size:25,totalElements:1,totalPages:malformed?99:1,first:true,last:true}});
      return route.fulfill({ json: path === '/topology/systems' ? facilityPage([row], malformed ? '9' : null) : row });
    }
    return route.fulfill({ status: 403 });
  });
  await page.goto('/management');
  await signIn(page);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('First manager appointments');
  await click('First network manager');
  await chooseNamedAccount(page, '10');
  await page.getByLabel('Prepared read role').selectOption('3');
  await page.getByLabel('Prepared manage role').selectOption('5');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByLabel('Prepared read role').selectOption('5');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByLabel('Prepared read role').selectOption('4');
  await page.getByRole('checkbox', { name: /facility.target.*FAC_READ.*FAC_MANAGE/ }).check();
  await submitManagement(page, 'First manager appointments');
  await expect(page.getByText(/FAC_READ · #21 \/ FAC_MANAGE · #22/)).toBeVisible();
  expect(appointmentCount).toBe(1);
  const detailPath='/network/pipeline-systems/'+encodeURIComponent('pipeline-system:1');
  const reopen=async()=>{await openOwnerPath(page,'/profile');await openOwnerPath(page,detailPath);};
  const main=page.getByRole('main');
  await openOwnerPath(page,detailPath);
  await expect(main.getByRole('alert')).toContainText('This data is unavailable to your account.');
  expect(networkReads).toBe(0);
  permissions=['topology.read'];await reopen();
  await expect(main.locator('.system-summary-section')).toBeVisible();
  const summary=main.locator('.system-summary-section .record-fields');
  await expect(summary.locator('dd[data-value]')).toHaveCount(8);
  expect(await summary.locator('dd[data-value]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-value')))).toEqual([
    'code','ownerOrganizationUnitId','nameEn','nameFr','nameAr','pipelineSystemTypeId','operationalStatusId','productId'
  ]);
  await expect(summary.locator('div:has(>dd[data-value="ownerOrganizationUnitId"])')).toHaveCSS('grid-column-start','span 2');
  await expect(main.locator('[data-action=profile]')).toHaveCount(0);
  permissions.push('topology.manage');
  for(const [index,status] of [409,503,200,403].entries()){
    fail=status;await reopen();
    await main.locator('[data-action=profile]').click();
    const form=main.locator('form.pipeline-inline-editor');
    await chooseOwnerField(page,form.locator('[name=operationalStatusId]'),'2');
    await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
    await form.getByLabel('Reason',{exact:true}).fill('Synthetic correction');
    await expect(form.getByRole('checkbox')).toHaveCount(0);
    await form.getByRole('button',{name:'Submit'}).click();
    if(index===0){
      try {
        await expect.poll(()=>writes).toBe(1);
        await expect(form.getByRole('button',{name:'Submit'})).toBeDisabled();
        await main.getByRole('link',{name:'Facilities',exact:true}).click();
        await expect(page).toHaveURL(new RegExp(detailPath+'$'));
      }finally{releaseWrite();}
    }
    await expect(main.getByRole('alert')).toBeVisible();
    expect(writes).toBe(index+1);
    await expect(main.getByText('Protected response')).toHaveCount(0);
    if(status!==409)await expect(main.locator('.system-summary-section')).toHaveCount(0);
  }
  await reopen();
  delayNodes=true;
  const pending=page.waitForRequest(r=>r.url().includes('/topology/systems/1/nodes'));
  for (const label of ['Node records', 'Connection records', 'Company map']) {
    await expect(main.getByRole('link', { name: label, exact: true })).toHaveCount(0);
  }
  await openOwnerPath(page, '/management/network-records?systemId=1&section=nodes');
  await pending;
  await main.getByRole('link',{name:'Pipeline Systems',exact:true}).click();
  await expect(main.locator('[data-action=profile]')).toBeVisible();
  releaseNodes();delayNodes=false;
  await expect(main.locator('.system-summary-section')).toBeVisible();
  malformed=true;await openOwnerPath(page,'/network/pipeline-systems');
  await expect(main.getByRole('alert')).toBeVisible();
  malformed=false;revoked=true;await reopen();
  await expect(main.getByText('This data is unavailable to your account.').first()).toBeVisible();
  expect(writes).toBe(4);
});

type EqRecord = Record<string, unknown>;
const eqId = '9007199254740993', eqOwner = '9007199254740995', eqType = '9007199254740997', eqModel = '9007199254740999';
const eqSystem = '9007199254741001', eqPipeline = '9007199254741003', eqSegment = '9007199254741005';
const eqFacility = '9007199254741007', eqOther = '9007199254741009', eqDomain = '9007199254741011';
const eqRef = (id: string, active: boolean | null = true) => ({ id, code: 'REF_' + id, label: 'Reference ' + id, active });
const eqOption = (id: string, extra: EqRecord = {}) => ({ ...eqRef(id), equipmentTypeId: null, manufacturerPartyId: null,
  modelNumber: null, valueType: null, required: null, measurementDomainId: null, measurementUnitSymbol: null,
  systemId: null, pipelineId: null, departureFacilityId: null, arrivalFacilityId: null, revisionBlocked: null, ...extra });
const eqMaster = (extra: EqRecord = {}): EqRecord => ({
  equipmentId: eqId, version: '0', code: 'EQ_TEST', name: 'Synthetic equipment', serialNumber: null, batchNumber: null,
  manufacturingDate: null, decommissioningDate: null, retirementDate: null, ownerOrganizationUnitId: '1',
  equipmentModelId: eqModel, equipmentTypeId: eqType, manufacturerPartyId: '3', modelNumber: 'MODEL',
  assetStatusId: '1', ownerOrganizationUnit: eqRef('1'), equipmentModel: eqRef(eqModel, null), equipmentType: eqRef(eqType),
  manufacturer: eqRef('3', null), assetStatus: eqRef('1'), ...extra,
});
// W17-A.1 sidebar opens the independent page register before the retained command workspace.
function eqRegisterFixture(url: URL, master?: EqRecord) {
  expect(Object.fromEntries(url.searchParams)).toEqual({ companyId: '1', page: '0', size: '25', sort: 'code,asc' });
  const content = master ? [{
    id: master.equipmentId, code: master.code, name: master.name, serialNumber: master.serialNumber,
    equipmentType: master.equipmentType, model: master.equipmentModel, modelNumber: master.modelNumber,
    manufacturer: master.manufacturer, assetStatus: master.assetStatus, ownerOrganizationUnit: master.ownerOrganizationUnit,
    installationFacility: null, asOf: '2026-12-29',
  }] : [];
  return { content, page: 0, size: 25, totalElements: content.length, totalPages: content.length, first: true, last: true };
}
const eqOptions: Record<string, EqRecord[]> = {
  owners: [eqOption('1'), eqOption(eqOwner)], 'equipment-types': [eqOption(eqType)],
  models: [eqOption(eqModel, { active: null, equipmentTypeId: eqType, manufacturerPartyId: '3', modelNumber: 'MODEL' })],
  'asset-statuses': [eqOption('1'),eqOption('2')],
  definitions: ['NUMERIC','TEXT','BOOLEAN','DATE'].map((valueType,i) => eqOption(String(i+1), { equipmentTypeId: eqType, valueType,
    required: i === 0, measurementDomainId: i === 0 ? eqDomain : null })),
  units: [eqOption('4', { measurementDomainId: eqDomain, measurementUnitSymbol: 'bar' })],
  facilities: [eqOption(eqFacility),eqOption(eqOther),eqOption('9007199254741021')],
  systems: [eqOption(eqSystem, { revisionBlocked: true })],
  pipelines: [eqOption(eqPipeline, { systemId: eqSystem, revisionBlocked: true })],
  segments: [eqOption(eqSegment, { systemId: eqSystem, pipelineId: eqPipeline, departureFacilityId: eqFacility, arrivalFacilityId: eqOther, revisionBlocked: true })],
  parties: [eqOption('3', { active: null })],
};
test('Equipment commands retain precision, typed values and placement history @p10608', async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockManagementIdentity(page);
  let locale = 'en';
  const otherType = '9007199254741099';
  const catalogReads: string[] = [];
  let releaseWrite!: () => void, releaseReadback!: () => void;
  const heldWrite = new Promise<void>(resolve => { releaseWrite = resolve; });
  const heldReadback = new Promise<void>(resolve => { releaseReadback = resolve; });
  let holdReadback = false, readbackStarted = false;
  let master: EqRecord | undefined;
  const installs: EqRecord[] = [], attrs: EqRecord[] = [];
  const writes: { path: string; method: string; body: EqRecord }[] = [];
  const version = () => String(master?.version ?? '0');
  const next = (rows: EqRecord[], key: string) => (BigInt('9007199254741100') + BigInt(rows.length + 1)).toString();
  const reason = 'Synthetic correction';
  const root = '/equipment', target = root + '/' + eqId;
  await page.route(api + '/me/permissions**', route => route.fulfill({ json: { companyId: 1, permissionCodes: ['equipment.read','equipment.manage','equipment-installation.manage'] } }));
  await page.route(api + '/equipment**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.split('/v1')[1], method = req.method();
    expect(url.searchParams.get('companyId')).toBe('1');
    expect(req.headers()['accept-language']).toBe(locale);
    if (method === 'GET') {
      if (path.startsWith(root + '/lookups/')) {
        const catalog = path.split('/').at(-1)!;
        catalogReads.push(catalog + ':' + (url.searchParams.get('equipmentTypeId') ?? url.searchParams.get('equipmentAttributeDefinitionId') ?? '') + ':' + (url.searchParams.get('search') ?? ''));
        if (['models','definitions'].includes(catalog)) expect([eqType, otherType]).toContain(url.searchParams.get('equipmentTypeId'));
        if (catalog === 'units') expect(url.searchParams.get('equipmentAttributeDefinitionId')).toBe('1');
        if (['pipelines','segments'].includes(catalog)) expect(url.searchParams.get('systemId')).toBe(eqSystem);
        if (catalog === 'segments') expect(url.searchParams.get('pipelineId')).toBe(eqPipeline);
        if (catalog === 'equipment-types') {
          const initial = url.searchParams.get('afterId') === '0';
          return route.fulfill({ json: { items: initial ? eqOptions[catalog] : [eqOption(otherType)], nextAfterId: initial ? eqType : null } });
        }
        const items = ['models','definitions'].includes(catalog) && url.searchParams.get('equipmentTypeId') === otherType ? [] : eqOptions[catalog];
        return route.fulfill({ json: { items, nextAfterId: null } });
      }
      if (path === root) {
        if (url.searchParams.has('page')) return route.fulfill({ json: eqRegisterFixture(url, master) });
        return route.fulfill({ json: { items: master ? [master] : [], nextAfterId: null } });
      }
      if (path === target) {
        if (holdReadback) { holdReadback = false; readbackStarted = true; await heldReadback; }
        return route.fulfill({ json: master });
      }
      const rows = path.endsWith('/installations') ? installs : attrs;
      const key = path.endsWith('/installations') ? 'installationId' : 'valueId';
      const after = BigInt(url.searchParams.get('afterId') ?? '0');
      const remaining = rows.filter(row => BigInt(String(row[key])) > after);
      // Force real cursor continuation when verifying a later child.
      const items: EqRecord[] = remaining.slice(0,1).map(row => ({ ...row, version: version() }));
      return route.fulfill({ json: { equipmentId: eqId, version: version(), items, nextAfterId: remaining.length > 1 ? items[0][key] : null } });
    }
    const body = req.postDataJSON() as EqRecord;
    writes.push({ path, method, body });
    expect(body.reason).toBe(reason);
    if (path !== root) expect(body.expectedVersion).toBe(version());
    const { reason: _reason, expectedVersion: _version, ...data } = body;
    let resourceId = eqId;
    if (path === root) {
      expect(method).toBe('POST');
      expect(Object.keys(data).sort()).toEqual('code name serialNumber batchNumber manufacturingDate decommissioningDate retirementDate ownerOrganizationUnitId equipmentModelId assetStatusId'.split(' ').sort());
      master = eqMaster(data);
    } else {
      if (!master) throw new Error('Missing synthetic master');
      master.version = (BigInt(version()) + 1n).toString();
      if (path.startsWith(target + '/installations')) {
        if (path.endsWith('/installations')) {
          expect(method).toBe('POST');
          resourceId = next(installs,'installationId');
          installs.push({ ...data, installationId: resourceId, equipmentId: eqId, version: version(), evidenceFileId: null,
            facility: data.facilityId ? eqRef(String(data.facilityId)) : null,
            system: data.systemId ? eqRef(String(data.systemId)) : null, pipeline: data.pipelineId ? eqRef(String(data.pipelineId)) : null,
            segment: data.pipelineSegmentId ? eqRef(String(data.pipelineSegmentId)) : null, installerParty: data.installerPartyId ? eqRef(String(data.installerPartyId),null) : null,
            revisionBlocked: data.pipelineSegmentId ? true : null });
        } else {
          expect(method).toBe('PUT');
          resourceId = path.split('/').at(-2)!;
          Object.assign(installs.find(row => row.installationId === resourceId)!, data);
        }
      } else if (path.startsWith(target + '/attributes')) {
        if (path.endsWith('/end')) {
          expect(method).toBe('PUT'); resourceId = path.split('/').at(-2)!;
          Object.assign(attrs.find(row => row.valueId === resourceId)!, data);
        } else {
          expect(method).toBe('POST');
          const old = path.endsWith('/supersede') ? attrs.find(row => row.valueId === path.split('/').at(-2)) : undefined;
          if (old) old.effectiveTo = data.effectiveFrom;
          const def = String(old?.equipmentAttributeDefinitionId ?? data.equipmentAttributeDefinitionId);
          const metadata = eqOptions.definitions.find(option => option.id === def)!;
          resourceId = next(attrs,'valueId');
          attrs.push({ ...data, equipmentAttributeDefinitionId: def, valueId: resourceId, equipmentId: eqId, version: version(),
            valueType: metadata.valueType, required: metadata.required, measurementDomainId: metadata.measurementDomainId,
            equipmentAttributeDefinition: eqRef(def), measurementUnit: data.measurementUnitId ? eqRef(String(data.measurementUnitId)) : null });
        }
      } else {
        expect(method).toBe('PUT');
        Object.assign(master, data);
        if (data.ownerOrganizationUnitId) master.ownerOrganizationUnit = eqRef(String(data.ownerOrganizationUnitId));
        if (data.assetStatusId) master.assetStatus = eqRef(String(data.assetStatusId));
      }
    }
    if (path === target + '/profile') { await heldWrite; holdReadback = true; }
    return route.fulfill({ status: method === 'POST' ? 201 : 200, json: { equipmentId: eqId, resourceId, version: version() } });
  });
  await page.goto('/management'); await signIn(page);
  await page.locator('#desktop-nav [data-group=network] > button').click();
  await page.getByRole('link', { name: 'Equipment', exact: true }).click();
  await expect(page).toHaveURL(/\/network\/equipment$/);
  const entryRegister = page.getByRole('main');
  await expect(entryRegister.getByRole('heading', { name: 'Equipment', exact: true, level: 1 })).toBeVisible();
  await expect(entryRegister.getByText('No records on this page.', { exact: true })).toBeVisible();
  await expect(entryRegister.getByRole('link', { name: 'Legacy management', exact: true })).toHaveCount(0);
  expect(catalogReads).toEqual([]);
  await openOwnerPath(page,'/management/equipment-references');
  const area = page.locator('.equipment-management'), form = area.locator('.org-command');
  const typeRow = (id: string) => area.locator('[data-type-record="' + id + '"] button');
  await expect(typeRow(eqType)).toBeVisible();
  expect(catalogReads).toEqual(['equipment-types::']);
  await typeRow(eqType).click();
  expect(catalogReads).toEqual(['equipment-types::']);
  await area.locator('[data-type-section=models]').click();
  const modelRows = area.getByRole('region', { name: 'Models', exact: true });
  await expect(modelRows.locator('[data-catalog-record="' + eqModel + '"]')).toContainText('MODEL');
  await expect(modelRows.locator('[data-catalog-record="' + eqModel + '"]')).toContainText('Not recorded');
  await modelRows.locator('input[name=search]').fill('MODEL_%');
  await modelRows.getByRole('button', { name: 'Search', exact: true }).click();
  await expect.poll(() => catalogReads).toContain('models:' + eqType + ':MODEL_%');
  await area.locator('[data-type-section=definitions]').click();
  const definitionRows = area.getByRole('region', { name: 'Attribute definitions', exact: true });
  await expect(definitionRows.locator('[data-catalog-record="2"]')).toContainText('TEXT');
  await expect(definitionRows.locator('[data-catalog-record="2"] button')).toHaveCount(0);
  expect(catalogReads.some(value => value.startsWith('units:'))).toBe(false);
  await definitionRows.locator('[data-definition-record="1"]').click();
  await expect(area.getByRole('region', { name: 'Compatible units', exact: true }).locator('[data-catalog-record="4"]')).toContainText('bar');
  await area.getByRole('region', { name: 'Equipment type register', exact: true }).getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(typeRow(otherType)).toBeVisible();
  await expect(area.getByRole('region', { name: 'Attribute definitions', exact: true })).toHaveCount(0);
  await typeRow(otherType).click();
  await expect(area.getByRole('region', { name: 'Compatible units', exact: true })).toHaveCount(0);
  await area.locator('[data-type-section=models]').click();
  await expect(area.getByRole('region', { name: 'Models', exact: true }).getByText('No records on this page.')).toBeVisible();
  expect(catalogReads).toContain('models:' + otherType + ':');
  expect(writes).toHaveLength(0);
  await expect(area.locator('[data-action]')).toHaveCount(0);
  await openOwnerPath(page,'/network/equipment/new');
  async function save(action: string, values: Record<string,string>, child?: string) {
    if(action!=='create') await (child ? area.locator('[data-record="' + child + '"]') : area).locator('[data-action="' + action + '"]').click();
    for (const [name,value] of Object.entries(values)) {
      const field = form.locator('[name="' + name + '"]');
      if (name.endsWith('Id') || ['mode','booleanValue'].includes(name)) await chooseOwnerField(page,field,value);
      else await field.fill(value);
    }
    await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
    await form.getByLabel('Reason').fill(reason);
    await expect(form.getByRole('checkbox')).toHaveCount(0);
    await form.getByRole('button', { name: 'Submit' }).click();
    if (action === 'profile') {
      await expect.poll(() => writes.length).toBe(2);
      await expect(area.locator('[data-section=attributes]')).toBeDisabled();
      await expect(area.getByRole('button', { name: 'Back to records', exact: true })).toHaveCount(0);
      await expect(form.getByRole('button', { name: 'Submit' })).toBeDisabled();
      await expect(area.getByText('Server confirmed the action.', { exact: true })).toHaveCount(0);
      releaseWrite();
      await expect.poll(() => readbackStarted).toBe(true);
      await expect(area.locator('[data-section=attributes]')).toBeDisabled();
      await expect(area.getByText('Server confirmed the action.', { exact: true })).toHaveCount(0);
      releaseReadback();
    }
    if(action==='create')await expect(page).toHaveURL(new RegExp('/network/equipment/'+eqId+'$'));
    else await expect(area.getByText('Server confirmed the action.', { exact: true })).toBeVisible();
    await expect(form).toHaveCount(0);
  }
  await save('create', { code: 'EQ_TEST', name: 'Synthetic equipment', equipmentTypeId: eqType, equipmentModelId: eqModel,
    ownerOrganizationUnitId: '1', assetStatusId: '1', manufacturingDate: '2020-01-01' });
  expect(writes[0].body).toMatchObject({ serialNumber: null, batchNumber: null, retirementDate: null, equipmentModelId: eqModel });
  await expect(area.locator('.canonical-information')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await openOwnerPath(page, '/network/equipment');
  await expect(page.locator('.register-table')).toBeVisible();
  await page.getByRole('link',{name:'EQ_TEST',exact:true}).click();
  await expect(area.locator('.canonical-information')).toBeVisible();
  locale = 'fr'; await page.locator('.language-picker select').selectOption(locale);
  await expect(area.getByRole('button',{name:'Informations',exact:true})).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  locale = 'ar'; await page.locator('.language-picker select').selectOption(locale);
  await expect(area.getByRole('button',{name:'المعلومات',exact:true})).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.dir === 'rtl' && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  locale = 'en'; await page.locator('.language-picker select').selectOption(locale);
  await page.setViewportSize({ width: 1440, height: 900 });
  await save('profile', { name: 'Revised equipment', serialNumber: 'SERIAL', manufacturingDate: '2019-01-01' });
  await save('ownership', { ownerOrganizationUnitId: eqOwner });
  await save('status', { assetStatusId: '2' });
  await save('lifecycle', { decommissioningDate: '2035-01-01', retirementDate: '2036-01-01' });
  await area.locator('[data-section=attributes]').click();
  const from = '2020-01-01T00:00:00.123456Z', boundary = '2023-01-01T00:00:00.123456Z';
  await save('attribute', { equipmentAttributeDefinitionId: '1', numericValue: '1234567890123.123456', measurementUnitId: '4', effectiveFrom: from });
  const number = String(attrs[0].valueId);
  await save('attribute', { equipmentAttributeDefinitionId: '2', textValue: 'Recorded text', effectiveFrom: from });
  await save('attribute', { equipmentAttributeDefinitionId: '3', booleanValue: 'false', effectiveFrom: from });
  expect(writes.at(-1)?.body).toMatchObject({ booleanValue: false, numericValue: null, textValue: null, dateValue: null, measurementUnitId: null });
  await save('attribute', { equipmentAttributeDefinitionId: '4', dateValue: '2020-02-29', effectiveFrom: from });
  await save('supersede', { numericValue: '4.25', measurementUnitId: '4', effectiveFrom: boundary }, number);
  expect(attrs[0].effectiveTo).toBe(boundary);
  await expect(area.locator('[data-record="' + number + '"]')).toContainText('1234567890123.123456');
  await area.getByRole('button', { name: 'Next page', exact: true }).click();
  const textId = String(attrs[1].valueId);
  await save('end', { effectiveTo: boundary }, textId);
  await area.locator('[data-section=installations]').click();
  await save('install', { installationDate: '2021-01-01', facilityId: eqFacility });
  const installId = String(installs[0].installationId);
  await save('commission', { commissioningDate: '2022-01-01' }, installId);
  await save('remove', { removalDate: '2023-01-01' }, installId);
  await save('install', { installationDate: '2023-01-01', removalDate: '2024-01-01', mode: 'segment', systemId: eqSystem,
    pipelineId: eqPipeline, pipelineSegmentId: eqSegment });
  expect(writes.at(-1)?.body).toMatchObject({ facilityId: null, systemId: eqSystem, pipelineId: eqPipeline, pipelineSegmentId: eqSegment });
  await area.locator('[data-action=install]').click();
  await form.locator('[name=mode]').selectOption('dual');
  await chooseOwnerField(page,form.locator('[name=systemId]'),eqSystem);
  await chooseOwnerField(page,form.locator('[name=pipelineId]'),eqPipeline);
  await chooseOwnerField(page,form.locator('[name=pipelineSegmentId]'),eqSegment);
  await form.locator('[name=facilityId]').locator('..').getByRole('combobox').click();
  await expect(page.locator('[role=option][data-choice-id="9007199254741021"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(form.getByRole('note')).toContainText('Equipment placement only');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await save('install', { installationDate: '2024-01-01', mode: 'dual', systemId: eqSystem, pipelineId: eqPipeline, pipelineSegmentId: eqSegment, facilityId: eqOther });
  expect(writes.at(-1)?.body).toMatchObject({ facilityId: eqOther, pipelineSegmentId: eqSegment });
  expect(writes.every(write => write.path.startsWith(root))).toBe(true);
  expect(writes).toHaveLength(16);
});

test('Equipment appointment, independent admission and stale responses fail closed @p10608', async ({ page }) => {
  await mockManagementIdentity(page);
  let permissions = ['equipment.manage'], reads = 0, writes = 0, appointments = 0;
  let status = 409, malformed = false, revoked = false, delay = false, delayCatalog = false, wrongModel = false;
  let releaseCatalog!: () => void;
  const delayedCatalog = new Promise<void>(resolve => { releaseCatalog = resolve; });
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  const grant = (id: number, roleId: number, roleCode: string) => ({
    id, roleId, userId: 10, roleCode, companyId: 1, scopeType: 'GLOBAL', validFrom: '2026-01-01T00:00:00Z',
    validTo: null, revokedAt: null, revokedBy: null, grantedBy: 8, reason: 'Synthetic correction',
  });
  const pair = { readGrant: grant(21,4,'EQ_READ'), manageGrant: grant(22,5,'EQ_MANAGE') };
  const master = eqMaster({ version: '9007199254741100', equipmentTypeId: '777', equipmentType: eqRef('777', false) });
  await page.route(/\/hyflo\/api\/v1\/(?:me\/permissions|platform\/roles|identity\/users|equipment)/, async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.split('/v1')[1];
    if (path === '/me/permissions') return route.fulfill({ json: { companyId: 1, permissionCodes: permissions } });
    if (path === '/identity/users') return route.fulfill({ json: [{ id: 8, companyId: 1, username: 'qa.operator', userTypeCode: 'HUMAN', userStatusCode: 'ACTIVE' },
      { id: 10, companyId: 1, username: 'equipment.target', userTypeCode: 'HUMAN', userStatusCode: 'ACTIVE' }] });
    if (path === '/platform/roles') return route.fulfill({ json: [3,4,5].map(id => ({ id, code: id === 4 ? 'EQ_READ' : id === 5 ? 'EQ_MANAGE' : 'MIXED',
      displayName: 'Role ' + id, enabled: true, platformRole: false })) });
    if (path.endsWith('/permissions')) return route.fulfill({ json: (path.includes('/3/') ? ['equipment.read','equipment.manage'] :
      path.includes('/4/') ? ['equipment.read'] : ['equipment.manage']).map((code,index) => ({ id: index+1, code, supported: true, platformPermission: false })) });
    if (path.endsWith('/equipment-manager-initialize')) {
      appointments++;
      expect(req.postDataJSON()).toEqual({ readRoleId: 4, manageRoleId: 5, reason: 'Synthetic correction' });
      expect(url.searchParams.get('companyId')).toBe('1');
      return route.fulfill({ status: 201, json: pair });
    }
    if (path.endsWith('/role-grants')) return route.fulfill({ json: url.searchParams.get('afterId') === '20' ? [pair.readGrant,pair.manageGrant] : [pair.manageGrant] });
    expect(url.searchParams.get('companyId')).toBe('1');
    if (req.method() !== 'GET') {
      writes++; expect(req.postDataJSON().expectedVersion).toBe(master.version);
      return route.fulfill({ status, json: { private: 'Protected response' } });
    }
    reads++;
    if (revoked) return route.fulfill({ status: 403, json: { private: 'Protected response' } });
    if (path.includes('/lookups/')) {
      const catalog = path.split('/').at(-1)!;
      if (catalog === 'models' && delayCatalog) { await delayedCatalog; return route.fulfill({ status: 403 }).catch(() => undefined); }
      const items = catalog === 'models' && wrongModel ? [{ ...eqOptions.models[0], equipmentTypeId: '7' }] : eqOptions[catalog];
      return route.fulfill({ json: { items, nextAfterId: null } });
    }
    if (path.endsWith('/installations')) {
      if (delay) { await delayed; return route.fulfill({ status: 403 }).catch(() => undefined); }
      return route.fulfill({ json: { equipmentId: '7', version: '0', items: [], nextAfterId: null } });
    }
    if(path==='/equipment' && url.searchParams.has('page')) {
      const fixture=eqRegisterFixture(url,master);
      return route.fulfill({json:malformed?{...fixture,totalPages:99}:fixture});
    }
    return route.fulfill({ json: path === '/equipment' ? { items: [master], nextAfterId: malformed ? '9' : null } : master });
  });
  await page.goto('/management'); await signIn(page);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('First manager appointments'); await click('First equipment manager');
  await chooseNamedAccount(page, '10');
  await page.getByRole('combobox', { name: 'Named account', exact: true }).click();
  await expect(page.getByRole('listbox', { name: 'Named account' }).locator('[data-choice-id="10"]')).toBeVisible();
  await expect(page.getByRole('listbox', { name: 'Named account' }).locator('[data-choice-id="8"]')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Named account', exact: true }).press('Escape');
  await page.getByLabel('Prepared read role').selectOption('3');
  await page.getByLabel('Prepared manage role').selectOption('5');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByLabel('Prepared read role').selectOption('5');
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await page.getByLabel('Prepared read role').selectOption('4');
  await page.getByRole('checkbox', { name: /equipment.target.*EQ_READ.*EQ_MANAGE/ }).check();
  await submitManagement(page,'First manager appointments');
  await expect(page.getByText(/EQ_READ · #21 \/ EQ_MANAGE · #22/)).toBeVisible();
  expect(appointments).toBe(1);
  const detailPath='/network/equipment/'+eqId;
  const reopen=async()=>{await openOwnerPath(page,'/profile');await openOwnerPath(page,detailPath);};
  await openOwnerPath(page,detailPath);
  const area = page.getByRole('main'), form = area.locator('.org-command');
  await expect(area.getByRole('alert')).toContainText('This data is unavailable to your account.');
  expect(reads).toBe(0);
  permissions = ['equipment.read'];
  await reopen();
  await expect(area.locator('.canonical-information')).toBeVisible();
  await expect(area.locator('[data-action]')).toHaveCount(0);
  await expect(area.locator('.canonical-information')).toContainText('Reference 777');
  permissions.push('equipment.manage');
  for (const [i, failure] of [409,503,200,403].entries()) {
    status = failure;
    await reopen();
    await area.locator('[data-action=status]').click();
    await chooseOwnerField(page,form.locator('[name=assetStatusId]'),'2');
    await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
    await form.getByLabel('Reason', { exact: true }).fill('Synthetic correction');
    await expect(form.getByRole('checkbox')).toHaveCount(0);
    await form.getByRole('button', { name: 'Submit' }).click();
    await expect(area.getByRole('alert')).toBeVisible();
    expect(writes).toBe(i+1);
    await expect(page.getByText('Protected response')).toHaveCount(0);
    await expect(form).toHaveCount(0);
    if (failure !== 409) await expect(area.locator('.canonical-information')).toHaveCount(0);
  }
  await reopen();
  await area.locator('[data-section=installations]').click();
  await expect(area.getByRole('alert')).toBeVisible();
  await expect(area.locator('[data-section=installations]')).toHaveCount(0);
  await reopen();
  delay = true;
  const pending = page.waitForRequest(req => req.url().includes('/equipment/' + eqId + '/installations'));
  await area.locator('[data-section=installations]').click(); await pending;
  await reopen(); release(); delay = false;
  await expect(area.locator('.canonical-information')).toBeVisible();
  await openOwnerPath(page,'/management/equipment-references');
  await expect(area.locator('[data-type-record="' + eqType + '"] button')).toBeVisible();
  await expect(area.locator('[data-type-record="777"]')).toHaveCount(0);
  await area.locator('[data-type-record="' + eqType + '"] button').click();
  delayCatalog = true;
  const catalogPending = page.waitForRequest(req => req.url().includes('/equipment/lookups/models'));
  await area.locator('[data-type-section=models]').click(); await catalogPending;
  await reopen(); releaseCatalog(); delayCatalog = false;
  await expect(area.locator('.canonical-information')).toBeVisible();
  wrongModel = true;
  await openOwnerPath(page,'/management/equipment-references');
  await area.locator('[data-type-record="' + eqType + '"] button').click();
  await area.locator('[data-type-section=models]').click();
  await expect(area.getByRole('alert')).toBeVisible();
  await expect(area.locator('[data-catalog-record]')).toHaveCount(0);
  wrongModel = false;
  malformed = true;
  // Canonical page contract rejects a malformed list without rendering protected rows.
  await openOwnerPath(page,'/network/equipment');
  await expect(area.getByRole('alert')).toBeVisible();
  await expect(area.locator('.register-table tbody tr')).toHaveCount(0);
  malformed = false; revoked = true;
  await reopen(); await expect(area.getByRole('alert')).toContainText('This data is unavailable to your account.');
  expect(writes).toBe(4);
});

test('W5 navigation loads only the selected domain and restores exact links on history and mobile', async ({ page }) => {
  await mockManagementIdentity(page);
  const reads: string[] = [];
  const domains = [
    ['Organization', '', '/organization/units'],
    ['Identity and Access', '/identity', '/identity/users'],
    ['External Counterparties', '/parties', '/platform/parties'],
    ['Facilities', '/facilities', '/facilities'],
    ['Pipeline Systems', '/network', '/topology/systems'],
    ['Equipment', '/equipment', '/equipment'],
  ];
  await page.route(/\/v1\/(me\/permissions|organization|identity|platform|facilities|topology|equipment)\b/, route => {
    const path = new URL(route.request().url()).pathname.split('/v1')[1];
    reads.push(path);
    if (path === '/me/permissions') return route.fulfill({ json: { companyId: 1,
      permissionCodes: ['organization.read', 'user.read', 'facility.read', 'topology.read', 'equipment.read'] } });
    if (path === '/organization/units/1') return route.fulfill({ json: managementCompany });
    const url = new URL(route.request().url());
    if(url.searchParams.has('page')) return route.fulfill({json:{content:[],page:0,size:25,totalElements:0,totalPages:0,first:true,last:true}});
    return route.fulfill({ json: path === '/identity/users' ? [] : orgPage([]) });
  });
  await page.goto('/overview');
  await signIn(page);
  const nav = page.locator('#desktop-nav');
  const group = (id: string) => nav.locator(`[data-group=${id}] > button`);
  const active = nav.locator('[aria-current=page]');
  const groups = ['administration', 'administration', 'administration', 'network', 'network', 'network'];
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  await group('network').press('Enter');
  await expect(nav.getByRole('link', { name: 'Equipment', exact: true })).toBeVisible();
  await group('administration').click();
  await expect(nav.getByRole('link', { name: 'Facility symbols', exact: true })).toHaveAttribute('href', '/management/facility-symbols');
  await expect(group('network')).toHaveAttribute('aria-expanded', 'false');
  await expect(group('administration')).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.locator('button[aria-expanded=true]')).toHaveCount(1);
  await expect(nav.locator('[data-group=network] a[href="/network/map"]')).toHaveCount(1);
  await expect(nav.locator('[data-group=network] a[href="/overview"]')).toHaveCount(0);
  await expect(nav.locator('nav > a[href="/overview"]')).toHaveCount(1);
  await expect(nav.locator('.nav-label')).toHaveCount(0);
  await expect(nav.locator('[data-group=network] .nav-children a')).toHaveText(['Map', 'Pipeline Systems', 'Pipelines', 'Facilities', 'Equipment']);
  expect(reads.filter(path => path !== '/me/permissions')).toEqual([]);
  for (const [index, [name, suffix, path]] of domains.entries()) {
    reads.length = 0;
    const category = group(groups[index]);
    if (await category.getAttribute('aria-expanded') !== 'true') await category.click();
    await nav.getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(url => url.pathname === (suffix === '/network' ? '/network/pipeline-systems' : ['/facilities','/equipment'].includes(suffix) ? '/network'+suffix : '/management' + suffix));
    await expect(active).toHaveText(name);
    await expect(page.getByText('No records on this page.', { exact: true })).toBeVisible();
    expect(reads.filter(value => value !== '/me/permissions')).toEqual(suffix ? [path] : ['/organization/units/1', path]);
    if (suffix !== '/parties') expect(reads).toContain('/me/permissions');
  }
  reads.length = 0;
  await group('network').click();
  await page.goBack();
  await expect(page).toHaveURL(/\/network\/pipeline-systems$/);
  await expect(group('network')).toHaveAttribute('aria-expanded', 'true');
  await expect(active).toHaveText('Pipeline Systems');
  await expect(page.getByText('No records on this page.')).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/network\/equipment$/);
  await expect(active).toHaveText('Equipment');
  await expect(page.getByText('No records on this page.')).toBeVisible();
  expect(reads.filter(path => path !== '/me/permissions')).toEqual(['/topology/systems', '/equipment']);
  await page.reload();
  await signIn(page);
  await expect(active).toHaveText('Equipment');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('fr');
  await page.getByRole('button', { name: 'Afficher ou masquer la navigation' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.locator('[aria-current=page]')).toHaveText('Équipements');
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await page.getByRole('button', { name: 'Afficher ou masquer la navigation' }).click();
  await drawer.getByRole('link', { name: 'Systèmes de pipelines', exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole('main')).toBeFocused();
  await page.getByRole('combobox', { name: 'Langue', exact: true }).selectOption('ar');
  await page.getByRole('button', { name: 'تبديل قائمة التنقل' }).click();
  await expect(drawer.locator('[aria-current=page]')).toHaveText('أنظمة خطوط الأنابيب');
  await drawer.getByRole('link', { name: 'المنشآت', exact: true }).click();
  await expect(page.getByText('لا توجد سجلات في هذه الصفحة.')).toBeVisible();
  await expect(page.getByRole('main')).toBeFocused();
  expect(await page.evaluate(() => document.dir === 'rtl' && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('W17-A.1 independent system and pipeline pages, direct admission, search, sorting and history', async ({ page }) => {
  await mockManagementIdentity(page);
  let allowed = true;
  const requests: string[] = [];
  const system = {...frozenSystem, revisionBlocked:false};
  const row = {id:'1',code:system.code,name:'Recorded system',product:null,systemType:networkRef('1'),operationalStatus:networkRef('1'),ownerOrganizationUnit:networkRef('1')};
  const pipeline = {id:'9007199254740997',code:'P-TEST',name:'Independent pipeline',pipelineSystem:{...networkRef('1'),code:system.code,label:row.name},product:null,pipelineType:networkRef('1'),lengthKm:'123.4564',nominalDiameter:'DN500',operationalStatus:networkRef('1'),ownerOrganizationUnit:networkRef('1')};
  const pipelineDetail = {
    systemId:'1',pipelineId:pipeline.id,version:system.version,revisionBlocked:false,code:pipeline.code,name:pipeline.name,
    nominalDiameter:'DN500',nominalThickness:null,lengthKm:'123.456',nominalRoughness:null,nominalConstructionMaterial:null,
    designMaxPressureBarAbsolute:null,designMinPressureBarAbsolute:null,operatingMaxPressureBarAbsolute:null,operatingMinPressureBarAbsolute:null,
    designCapacity:null,operatingCapacity:null,installationDate:null,commissioningDate:null,decommissioningDate:'2020-01-01',retirementDate:'2020-02-01',
    ownerOrganizationUnitId:'1',ownerOrganizationUnit:networkRef('1'),departureFacilityId:null,departureFacility:null,arrivalFacilityId:null,arrivalFacility:null,
    pipelineTypeId:'1',pipelineType:networkRef('1'),operationalStatusId:'1',operationalStatus:networkRef('1'),
    lengthUnit:'KILOMETRE',pressureUnit:'BAR_ABSOLUTE',capacityUnit:'CUBIC_METRE_PER_HOUR'
  };
  let wrongId = false;
  const operationalRequests:string[]=[];
  await page.route(api+'/workspace/network/pipelines/**',route=>{
    operationalRequests.push(new URL(route.request().url()).pathname);
    return route.fulfill({status:403});
  });
  await page.route(api+'/me/permissions**',route=>route.fulfill({json:{companyId:1,permissionCodes:allowed?['topology.read','topology.manage']:[]}}));
  await page.route(api+'/topology/**',route=>{
    const url=new URL(route.request().url()), path=url.pathname.split('/v1')[1];
    expect(route.request().method()).toBe('GET'); expect(url.searchParams.get('companyId')).toBe('1');
    requests.push(path+url.search);
    if(path==='/topology/systems/1')return route.fulfill({json:system});
    if(path==='/topology/pipelines/'+pipeline.id)return route.fulfill({json:{...pipelineDetail,pipelineId:wrongId?'2':pipeline.id}});
    if(path==='/topology/systems/1/pipelines/'+pipeline.id)return route.fulfill({json:pipelineDetail});
    if(path==='/topology/systems'||path==='/topology/pipelines'){
      if(!url.searchParams.has('page'))return route.fulfill({json:facilityPage([system])});
      const content=path==='/topology/systems'?[row]:[pipeline];
      const page=Number(url.searchParams.get('page')),size=Number(url.searchParams.get('size'));
      return route.fulfill({json:{content:page===0?content:[],page,size,totalElements:1,totalPages:1,first:page===0,last:true}});
    }
    throw new Error('Unexpected topology request: '+path);
  });
  await page.goto('/network/pipeline-systems'); await signIn(page);
  const main=page.getByRole('main'), nav=page.locator('#desktop-nav');
  await expect(main.getByRole('heading',{name:'Pipeline Systems',exact:true,level:1})).toBeVisible();
  await expect(main.getByRole('link',{name:'FROZEN',exact:true})).toBeVisible();
  await expect(main.getByRole('columnheader',{name:'Name',exact:true})).toHaveCount(0);
  await expect(main.locator('.register-quick .register-actions').getByRole('link',{name:'Create',exact:true})).toBeVisible();
  await expect(main.locator('.register-pagination + .register-scroll-top + .register-scroll')).toHaveCount(1);
  await expect(main.getByRole('link',{name:'Create',exact:true})).toHaveAttribute('href','/network/pipeline-systems/new');
  expect(requests).toEqual(['/topology/systems?companyId=1&page=0&size=25&sort=code%2Casc']);
  await main.getByRole('link',{name:'FROZEN',exact:true}).click();
  await expect(page).toHaveURL(/network\/pipeline-systems\/pipeline-system%3A1/);
  await expect(main.getByRole('heading',{name:'Recorded system',exact:true,level:1})).toBeVisible();
  expect(requests.some(path=>path.startsWith('/topology/systems/1?'))).toBe(true);
  await page.goBack();
  await expect(main.getByRole('link',{name:'FROZEN',exact:true})).toBeVisible();
  await nav.getByRole('link',{name:'Pipelines',exact:true}).click();
  await expect(main.getByRole('link',{name:'P-TEST'})).toBeVisible();
  await expect(main.getByRole('link',{name:'Create',exact:true})).toHaveAttribute('href','/network/pipelines/new');
  await expect(main.getByRole('columnheader',{name:'Name',exact:true})).toHaveCount(0);
  const pipelineRow = main.getByRole('row').filter({has:page.getByRole('link',{name:'P-TEST',exact:true})});
  await expect(pipelineRow.locator('td[data-column=system]')).toHaveText(system.code);
  await expect(pipelineRow.locator('td[data-column=lengthKm]')).toHaveText('123.456');
  await expect(main.locator('h1')).toHaveClass('sr-only');
  const actions = await main.locator('.register-quick .register-actions > :is(button,a)').evaluateAll(nodes=>nodes.map(node=>({width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height})));
  expect(actions).toHaveLength(3);
  expect(actions.every(action=>action.width===actions[0].width&&action.height===actions[0].height)).toBe(true);
  await expect(main.getByRole('table')).toContainText('123.456');
  await expect(main.getByRole('table')).toContainText('DN500');
  await expect(main.getByRole('combobox',{name:'Search',exact:true})).toHaveAttribute('placeholder','Search');
  await expect(main.getByRole('columnheader',{name:'Code',exact:true})).toHaveAttribute('aria-sort','ascending');
  await main.getByRole('combobox',{name:'Search',exact:true}).fill('Independent');
  const systemFilter=main.locator('.register-toolbar').getByRole('combobox',{name:'Pipeline system',exact:true});
  await expect(systemFilter).toHaveCount(0);
  await main.getByRole('button',{name:'Advanced filters'}).click();
  await expect(systemFilter).toHaveAttribute('placeholder','Pipeline system');
  const searched = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/topology/pipelines') && url.searchParams.get('search') === 'Independent' && url.searchParams.get('systemId') === '1' && response.status() === 200;
  });
  await systemFilter.fill('Recorded system');
  await expect(page.getByRole('option',{name:'Recorded system',exact:true})).toBeVisible();
  await expect(page.getByRole('option',{name:/FROZEN/})).toHaveCount(0);
  await page.getByRole('option',{name:'Recorded system',exact:true}).click();
  await searched;
  await expect(systemFilter).toHaveValue('Recorded system');
  await expect(main.locator('.register-active')).toContainText('Recorded system');
  await expect(main.locator('.register-active')).not.toContainText('FROZEN');
  await expect(main.getByRole('button',{name:'Apply filters'})).toHaveCount(0);
  await expect(page).toHaveURL(/search=Independent/);
  await expect(main.getByRole('link',{name:'P-TEST'})).toBeVisible();
  const sorted = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/topology/pipelines') && url.searchParams.get('sort') === 'pipelineSystem,asc' && url.searchParams.get('systemId') === '1' && response.status() === 200;
  });
  await main.getByRole('columnheader',{name:'Pipeline system',exact:true}).getByRole('button',{name:'Pipeline system',exact:true}).click();
  await sorted;
  await expect(page).toHaveURL(/sort=pipelineSystem%2Casc/);
  await expect(main.getByRole('link',{name:'P-TEST'})).toBeVisible();
  const resized = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/topology/pipelines') && url.searchParams.get('size') === '10' && url.searchParams.get('sort') === 'pipelineSystem,asc' && url.searchParams.get('systemId') === '1' && response.status() === 200;
  });
  await main.getByLabel('Page size').selectOption('10');
  await resized;
  await expect(page).toHaveURL(/size=10/);
  await expect(main.getByRole('link',{name:'P-TEST'})).toBeVisible();
  expect(requests.some(path=>path.startsWith('/topology/pipelines?')&&path.includes('systemId=1')&&path.includes('sort=pipelineSystem%2Casc')&&path.includes('size=10'))).toBe(true);
  const registerUrl=page.url();
  await main.getByRole('link',{name:'P-TEST',exact:true}).click();
  await expect(main.getByRole('heading',{name:pipeline.name,level:1,exact:true})).toBeVisible();
  await expect(main.getByRole('button',{name:'Elevation profile',exact:true})).toBeDisabled();
  await expect(main.getByRole('button',{name:'Alarms',exact:true})).toBeDisabled();
  await expect(main.locator('.pipeline-owner-version')).toHaveAttribute('data-owner-version',system.version);
  expect(requests.some(path=>path.startsWith('/topology/pipelines/'+pipeline.id+'?'))).toBe(true);
  expect(operationalRequests.every(path=>path.endsWith('/geometry'))).toBe(true);
  await expect(main.getByRole('link',{name:'Back to records',exact:true})).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(registerUrl);
  await expect(main.getByRole('link',{name:'P-TEST',exact:true})).toBeVisible();
  wrongId=true;
  await main.getByRole('link',{name:'P-TEST',exact:true}).click();
  await expect(main.getByRole('alert')).toBeVisible();
  await expect(main.getByRole('heading',{name:pipeline.name,level:1,exact:true})).toHaveCount(0);
  await expect(main.locator('.pipeline-owner-version')).toHaveCount(0);
  allowed=false; const before=requests.length;
  await page.goto('/network/pipelines'); await signIn(page);
  await expect(main.getByRole('alert')).toContainText('This data is unavailable to your account.');
  expect(requests).toHaveLength(before);
});

test('W17-A.1 facility and equipment page mode never infers installation or reads a detail before selection',async({page})=>{
  await mockManagementIdentity(page);
  const requests:string[]=[];
  await page.route(api+'/me/permissions**',route=>route.fulfill({json:{companyId:1,permissionCodes:['facility.read','equipment.read']}}));
  await page.route(/\/v1\/(facilities|equipment)(?:\?|$)/,route=>{
    const url=new URL(route.request().url()); requests.push(url.pathname+url.search);
    const facility=url.pathname.endsWith('/facilities');
    if(url.searchParams.get('installationState'))return route.fulfill({status:403});
    const content=facility?[{id:'1',code:'FAC-1',name:'Facility one',facilityType:networkRef('1'),assetStatus:networkRef('1'),ownerOrganizationUnit:networkRef('1'),managerOrganizationUnit:null,locality:'Synthetic locality'}]:
      [{id:'2',code:'EQ-1',name:url.searchParams.get('modelId') === '9007199254740997' ? 'Model-filtered equipment' : 'Equipment one',serialNumber:null,equipmentType:networkRef('1'),model:{...networkRef('2'),label:'Synthetic model label'},modelNumber:'MODEL-123',manufacturer:null,assetStatus:networkRef('1'),ownerOrganizationUnit:networkRef('1'),installationFacility:null,asOf:'2026-12-29'}];
    return route.fulfill({json:{content,page:0,size:25,totalElements:1,totalPages:1,first:true,last:true}});
  });
  await page.goto('/network/facilities'); await signIn(page);
  const main=page.getByRole('main');
  await expect(main.getByRole('link',{name:'FAC-1'})).toHaveAttribute('href','/network/assets/facility%3A1');
  await expect(main.getByRole('table')).toContainText('Synthetic locality');
  await page.locator('#desktop-nav').getByRole('link',{name:'Equipment',exact:true}).click();
  await expect(main.getByRole('link',{name:'EQ-1'})).toHaveAttribute('href','/network/equipment/2');
  await expect(main.getByRole('table')).not.toContainText('Uninstalled');
  await expect(main.getByRole('columnheader',{name:'Model number',exact:true})).toBeVisible();
  await expect(main.getByRole('table')).toContainText('MODEL-123');
  await expect(main.getByRole('table')).not.toContainText('Synthetic model label');
  await expect(main.getByLabel('Equipment model',{exact:true})).toHaveCount(0);
  await main.getByRole('button',{name:'Advanced filters'}).click();
  await expect(main.getByLabel('Equipment model',{exact:true})).toHaveCount(0);
  await expect(main.getByLabel('Installation state')).toHaveCount(0);
  await expect(main.getByLabel('Owner',{exact:true})).toHaveCount(0);
  await expect(main.getByRole('columnheader',{name:'Name',exact:true})).toHaveCount(0);
  await page.evaluate(()=>{history.pushState(null,'','/network/equipment?page=4&modelId=9007199254740997&installationState=UNINSTALLED&sort=id,asc');dispatchEvent(new PopStateEvent('popstate'));});
  await expect(main.getByRole('link',{name:'EQ-1'})).toBeVisible();
  await expect(page).toHaveURL(/page=0/);
  expect(requests.every(path=>!path.includes('modelId=')&&!path.includes('installationState='))).toBe(true);
  expect(requests.every(path=>path.includes('page=0')&&path.includes('size=25'))).toBe(true);
});

test('W17-A.1 superseded page responses cannot restore denied records or counts',async({page})=>{
  await mockManagementIdentity(page);
  let release!:()=>void;
  const delayed=new Promise<void>(resolve=>release=resolve);
  await page.route(api+'/me/permissions**',route=>route.fulfill({json:{companyId:1,permissionCodes:['topology.read']}}));
  const initial={id:'1',code:'A-1',name:'Admitted',product:null,systemType:networkRef('1'),operationalStatus:networkRef('1'),ownerOrganizationUnit:networkRef('1')};
  await page.route(api+'/topology/systems?**',async route=>{
    const url=new URL(route.request().url()),term=url.searchParams.get('search');
    if(term==='old')await delayed;
    if(term==='denied')return route.fulfill({status:403});
    const row=term==='old'?{...initial,code:'STALE'}:initial;
    return route.fulfill({json:{content:[row],page:0,size:25,totalElements:1,totalPages:1,first:true,last:true}}).catch(()=>undefined);
  });
  await page.goto('/network/pipeline-systems');await signIn(page);
  const main=page.getByRole('main'),search=main.getByRole('combobox',{name:'Search',exact:true});
  await expect(main.getByRole('link',{name:'A-1'})).toBeVisible();
  const pending=page.waitForRequest(req=>req.url().includes('search=old'));
  await search.fill('old');await pending;
  await search.fill('denied');
  await expect(main.getByRole('alert')).toContainText('This data is unavailable to your account.');
  release();
  await expect(main.getByRole('table')).toHaveCount(0);
  await expect(main.getByText('STALE',{exact:true})).toHaveCount(0);
  await expect(main.locator('.register-pagination')).toHaveCount(0);
});

test('W5 discards late party data, denied history and command drafts across contexts', async ({ page }) => {
  await mockManagementIdentity(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let reads = 0, writes = 0;
  await page.route(api + '/me/permissions*', route => route.fulfill({ status: 403 }));
  await page.route(api + '/platform/parties**', async route => {
    if (route.request().method() !== 'GET') writes++;
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/lookups/')) return route.fulfill({ json: orgPage([]) });
    if (path.endsWith('/7')) {
      await gate;
      return route.fulfill({ json: partyExample }).catch(() => undefined);
    }
    if (++reads === 2) return route.fulfill({ status: 403 });
    return route.fulfill({ json: orgPage([partyExample]) });
  });
  await page.goto('/management/parties');
  await signIn(page);
  const row = page.getByRole('button', { name: /LAB_1/ });
  const detail = page.waitForRequest(r => new URL(r.url()).pathname.endsWith('/parties/7'));
  await row.click();
  await detail;
  await page.evaluate(() => { history.pushState(null, '', '/network/facilities'); dispatchEvent(new PopStateEvent('popstate')); });
  release();
  await expect(page.getByRole('heading', { name: 'Facilities', exact: true })).toBeVisible();
  await expect(page.getByText(/Example works/)).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/management\/parties$/);
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  expect(reads).toBe(2);
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('fr');
  await expect(row).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Créer', exact: true }).click();
  await page.locator('input[name=legalName]').fill('Private draft');
  await page.getByRole('combobox', { name: 'Langue', exact: true }).selectOption('en');
  await expect(row).toBeVisible();
  await expect(page.locator('.org-command')).toHaveCount(0);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.locator('input[name=legalName]')).toHaveValue('');
  expect(reads).toBe(4);
  expect(writes).toBe(0);
});


test('P1-04E.02 manages symbols and types with independent API authority',async({page})=>{
  await mockManagementIdentity(page);
  const path='/platform/facility-classification';
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle r="12" cx="32" cy="32"/></svg>';
  const symbol={symbolId:'1',code:'QA_SYMBOL',nameEn:'QA symbol',nameFr:null,nameAr:null,active:true,version:'0',svgContent:svg};
  let admitted=false,exists=false,createdType=false;
  const commands:string[]=[];
  const type={typeId:'8',code:'QA_TYPE',nameEn:'QA type',nameAr:null,nameFr:null,active:true,categoryId:null,station:false,terminal:false,
    markerKind:null,version:'0',graphicalSymbolRef:{symbolId:'1',version:'0'}};
  await page.route(api+'/graphical-symbols',route=>route.fulfill({json:{items:exists?[symbol]:[],nextAfterId:null}}));
  const symbolCollection='/hyflo/api/v1'+path+'/symbols';
  await page.route(url=>url.pathname===symbolCollection||url.pathname===symbolCollection+'/1',route=>{
    const method=route.request().method();
    if(method==='GET')return admitted?route.fulfill({json:{items:exists?[{...symbol,referencingTypeCount:createdType?1:0}]:[],nextAfterId:null}}):route.fulfill({status:403});
    commands.push(method);
    if(!admitted)return route.fulfill({status:403});
    if(method==='POST'){
      expect(route.request().postDataJSON()).toEqual({code:'QA_SYMBOL',nameEn:'QA symbol',nameAr:null,nameFr:null,svgContent:svg});
      exists=true;return route.fulfill({status:201,json:{...symbol,referencingTypeCount:0}});
    }
    expect(method).toBe('PUT');
    expect(new URL(route.request().url()).pathname).toBe(symbolCollection+'/1');
    expect(route.request().postDataJSON().expectedVersion).toBe('0');
    return route.fulfill({status:409});
  });
  await page.route(api+path+'/types*',route=>{
    if(route.request().method()==='GET')return route.fulfill({status:403});
    commands.push('type');
    expect(route.request().postDataJSON()).toEqual({code:'QA_TYPE',nameEn:'QA type',nameFr:null,nameAr:null,symbolId:'1'});
    createdType=true;return route.fulfill({status:201,json:type});
  });
  await page.goto('/management/facility-symbols');await signIn(page);
  const workspace=page.locator('.symbol-management');
  const editor=workspace.getByRole('form',{name:'Symbol configuration'});
  const create=()=>workspace.getByRole('button',{name:'Create symbol',exact:true}).first().click();
  async function fill(){
    await editor.getByLabel('Code',{exact:true}).fill('QA_SYMBOL');
    await editor.getByLabel('Name (EN)').fill('QA symbol');
    await editor.getByLabel('SVG content').fill(svg);
  }
  await expect(workspace.getByRole('alert')).toContainText('unavailable to your account');
  await create();await fill();
  const wrap=(body:string)=>'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'+body+'</svg>';
  for(const bad of [
    wrap('<script/>'),wrap('<foreignObject/>'),wrap('<image href="https://example.invalid/a.svg"/>'),
    wrap('<circle r="12" onclick="alert(1)"/>'),wrap('<circle r="12" style="fill:red"/>'),
    wrap('<circle r="4097"/>'),wrap('<circle r="-1"/>'),wrap('<path d="L 1 2"/>'),
    wrap('<path d="M 0 0 A 1 1 0 2 0 1 1"/>'),
    wrap('<g>'.repeat(9)+'<circle r="1"/>'+'</g>'.repeat(9)),
    wrap('<circle r="1"/>'.repeat(129)),wrap(' '.repeat(16385)),
    '<!DOCTYPE svg [<!ENTITY x SYSTEM "https://example.invalid/a">]>'+wrap('&x;'),
    '<?bad instruction?>'+wrap('<circle r="1"/>')
  ]){
    await editor.getByLabel('SVG content').fill(bad);
    await expect(editor.getByRole('button',{name:'Create symbol'})).toBeDisabled();
  }
  expect(commands).toEqual([]);
  await editor.getByLabel('SVG content').fill(svg);
  await expect(editor.locator('[data-validated-symbol]')).toHaveCount(1);
  await editor.getByRole('button',{name:'Create symbol'}).click();
  await expect.poll(()=>commands.length).toBe(1);
  admitted=true;
  await workspace.getByRole('button',{name:'Refresh symbols',exact:true}).first().click();
  await create();await fill();await editor.getByRole('button',{name:'Create symbol'}).click();
  await expect(workspace.getByText('Confirmed in current register',{exact:false})).toBeVisible();
  await workspace.getByRole('button',{name:/QA symbol.*QA_SYMBOL/}).click();
  await workspace.getByRole('button',{name:'Amend symbol',exact:true}).click();
  await editor.getByLabel('Name (EN)').fill('Updated');
  await editor.getByRole('button',{name:'Amend symbol',exact:true}).click();
  await expect(workspace.getByText('Configuration conflict.',{exact:false})).toBeVisible();
  expect(commands).toEqual(['POST','POST','PUT']);
  await workspace.getByRole('button',{name:'Facility types',exact:true}).click();
  await workspace.getByRole('button',{name:'Create facility type',exact:true}).click();
  await editor.getByLabel('Code',{exact:true}).fill('QA_TYPE');
  await editor.getByLabel('Name (EN)').fill('QA type');
  await editor.getByLabel('Graphical symbols',{exact:true}).selectOption('1');
  await editor.getByRole('button',{name:'Create facility type',exact:true}).click();
  await expect(workspace.getByText('Acknowledged; register readback not yet available',{exact:false})).toBeVisible();
  expect(commands).toEqual(['POST','POST','PUT','type']);
});

// W14: an operating-scope selector is not authority to open a system workspace.
test('W14 rejects direct system membership navigation without workspace admission', async ({ page }) => {
  await mockScopeSession(page);
  const scope = 'pipeline-system:10';
  await page.route(scopePath, route => route.fulfill({ json: { items: [scopeItem('10', 'Former system')], nextAfterId: null } }));
  let directoryReads = 0;
  let protectedReads = 0;
  await page.route(api + '/workspace/network/contexts*', route => {
    directoryReads++;
    return route.fulfill({ json: emptyScopes });
  });
  await page.route(api + '/network/pipelines?*', route => {
    protectedReads++;
    return route.fulfill({ status: 403 });
  });
  await page.goto('/network?' + new URLSearchParams({ context: scope, view: 'pipelines' }));
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page);
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  expect(directoryReads).toBeGreaterThan(0);
  expect(protectedReads).toBe(0);
  await expect(page.locator('.pipeline-system-workspace')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Former system', exact: true })).toHaveCount(0);
});

// W15-D: controlled port catalogue and command acceptance, independent of installation authority.
for (const mode of ['write', 'read-only', 'denied', 'stale', 'readback-mismatch'] as const) {
  test(`Equipment ports: ${mode} @p10608`, async ({ page }) => {
    await mockManagementIdentity(page);
    const target = '/equipment/' + eqId;
    const first = '9007199254741201', second = '9007199254741202', created = '9007199254741203';
    let version = '0';
    const ports: EqRecord[] = [
      { portId: first, equipmentId: eqId, code: 'IN_A', direction: 'INLET', compatibilityKey: 'GAS', required: true },
      { portId: second, equipmentId: eqId, code: 'OUT_A', direction: 'OUTLET', compatibilityKey: 'GAS', required: false },
    ];
    const writes: EqRecord[] = [], reads: string[] = [];
    await page.route(api + '/me/permissions**', route => route.fulfill({ json: { companyId: 1,
      permissionCodes: mode === 'denied' ? ['equipment.manage'] : mode === 'read-only' ? ['equipment.read'] : ['equipment.read','equipment.manage'] } }));
    await page.route(api + '/equipment**', async route => {
      const req = route.request(), url = new URL(req.url()), path = url.pathname.split('/v1')[1];
      expect(url.searchParams.get('companyId')).toBe('1');
      if (req.method() === 'GET') {
        if (path === '/equipment') {
          const master = eqMaster({ version });
          if (url.searchParams.has('page')) return route.fulfill({ json: eqRegisterFixture(url, master) });
          return route.fulfill({ json: { items: [master], nextAfterId: null } });
        }
        if (path === target) return route.fulfill({ json: eqMaster({ version }) });
        expect(path).toBe(target + '/ports');
        const after = url.searchParams.get('afterId') ?? '0'; reads.push(after);
        const remaining = ports.filter(p => BigInt(String(p.portId)) > BigInt(after));
        return route.fulfill({ json: { equipmentId: eqId, version, items: remaining.slice(0,1),
          nextAfterId: remaining.length > 1 ? remaining[0].portId : null } });
      }
      expect(path).toBe(target + '/ports'); expect(req.method()).toBe('POST');
      const body = req.postDataJSON() as EqRecord; writes.push(body);
      expect(body).toEqual({ code: 'OUT_B', direction: 'OUTLET', compatibilityKey: 'GAS', required: true,
        expectedVersion: '0', reason: 'Synthetic port provisioning' });
      version = '1';
      if (mode === 'stale') return route.fulfill({ status: 409, json: { message: 'Conflict' } });
      ports.push({ portId: created, equipmentId: eqId, code: 'OUT_B', direction: 'OUTLET',
        compatibilityKey: mode === 'readback-mismatch' ? 'OTHER' : 'GAS', required: true });
      return route.fulfill({ status: 201, json: { equipmentId: eqId, resourceId: created, version } });
    });
    if (mode === 'denied') {
      await page.goto('/network/equipment/' + eqId); await signIn(page);
      const main = page.getByRole('main');
      await expect(main.getByRole('alert')).toBeVisible();
      await expect(main.locator('[data-section=ports]')).toHaveCount(0);
      expect(reads).toEqual([]); expect(writes).toEqual([]); return;
    }
    await page.goto('/network/equipment'); await signIn(page);
    const register = page.getByRole('main');
    await expect(register.getByRole('link', { name: 'EQ_TEST', exact: true })).toHaveAttribute('href', '/network/equipment/' + eqId);
    await expect(register.getByRole('table')).not.toContainText('Synthetic equipment');
    await expect(register.getByRole('link', { name: 'Legacy management', exact: true })).toHaveCount(0);
    await register.getByRole('link', { name: 'EQ_TEST', exact: true }).click();
    await expect(page).toHaveURL(new RegExp('/network/equipment/' + eqId + '$'));
    const area = page.locator('.equipment-canonical-workspace');
    await area.locator('[data-section=ports]').click();
    await expect(area.locator(`[data-port-record="${first}"]`)).toContainText('IN_A');
    await area.getByRole('button', { name: 'Next page', exact: true }).click();
    await expect(area.locator(`[data-port-record="${second}"]`)).toContainText('OUT_A');
    expect(reads).toContain(first);
    const create = area.locator('[data-action=port-create]');
    if (mode === 'read-only') { await expect(create).toHaveCount(0); expect(writes).toEqual([]); return; }
    await create.click();
    const form = area.locator('.org-command');
    await form.locator('[name=code]').fill('CANCELLED');
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(form).toHaveCount(0); expect(writes).toEqual([]);
    await create.click();
    await form.locator('[name=code]').fill('OUT_B');
    await form.locator('[name=direction]').selectOption('OUTLET');
    await form.locator('[name=compatibilityKey]').fill('GAS');
    await form.locator('[name=required]').check();
    await form.locator('[name=reason]').fill('Synthetic port provisioning');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => writes.length).toBe(1);
    if (mode === 'write') {
      await expect(area.getByText('Server confirmed the action.', { exact: true })).toBeVisible();
      expect(reads).toContain(second);
      await expect(form).toHaveCount(0);
    } else if (mode === 'readback-mismatch') {
      const main = page.getByRole('main');
      await expect(main.getByRole('alert')).toContainText('The outcome is unknown. Refresh access and verify the current records before submitting again.');
      expect(reads).toContain(second);
      await expect(area).toHaveCount(0);
      await expect(main.getByText('Server confirmed the action.', { exact: true })).toHaveCount(0);
      await expect(main.locator('[data-action=port-create]')).toHaveCount(0);
    } else {
      await expect(area.getByRole('alert')).toBeVisible();
      await expect(area.getByText('Server confirmed the action.', { exact: true })).toHaveCount(0);
    }
    expect(writes).toHaveLength(1);
  });
}

// W17-A: discovery is not a substitute for protected route admission.
test('W17-A filters company navigation and fails closed on a failed refresh', async ({ page }) => {
  await mockManagementIdentity(page);
  let denied = false;
  await page.route(api + '/me/permissions*', route => route.fulfill(denied ? { status: 403 } : {
    json: { companyId: 1, permissionCodes: ['equipment.read'] },
  }));
  const protectedReads: string[] = [];
  await page.route(/\/v1\/(equipment|facilities|topology)\b/, route => {
    protectedReads.push(route.request().url());
    return route.fulfill({ status: 403 });
  });
  await page.goto('/overview');
  await signIn(page);
  const nav = page.locator('#desktop-nav');
  await expect(nav.locator('[data-group=network] > button')).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Equipment', exact: true })).toBeVisible();
  await expect(nav.locator('a[href="/network/facilities"]')).toHaveCount(0);
  await expect(nav.locator('a[href="/management/network"]')).toHaveCount(0);
  await expect(nav.locator('a[href="/network/pipeline-systems"], a[href="/network/pipelines"]')).toHaveCount(0);
  await expect(nav.locator('[data-group]')).toHaveCount(6);
  for (const id of ['network', 'monitoring', 'operations', 'digital-twin', 'simulation', 'administration']) {
    await expect(nav.locator(`[data-group=${id}] > button`)).toBeVisible();
  }
  for (const id of ['operations', 'digital-twin', 'simulation']) {
    await expect(nav.locator(`[data-group=${id}] > button`)).toBeDisabled();
    await expect(nav.locator(`[data-group=${id}] a`)).toHaveCount(0);
  }
  await expect(nav.locator('a[href="/operations"]')).toHaveCount(0);
  await nav.locator('[data-group=monitoring] > button').click();
  await expect(nav.locator('[data-group=monitoring] .nav-children button')).toHaveCount(3);
  for (const reserved of await nav.locator('[data-group=monitoring] .nav-children button').all()) {
    await expect(reserved).toBeDisabled();
  }
  await expect(nav.locator('button[aria-expanded=true]')).toHaveCount(1);
  await nav.locator('[data-group=network] > button').click();
  await expect(nav.getByRole('link', { name: 'My Account', exact: true })).toHaveAttribute('href', '/profile');
  expect(protectedReads).toEqual([]);
  denied = true;
  const refreshed = page.waitForResponse(response => response.url().includes('/me/permissions') && response.status() === 403);
  await nav.getByRole('link', { name: 'Overview', exact: true }).click();
  await refreshed;
  await expect(nav.locator('a[href="/network/equipment"]')).toHaveCount(0);
  await expect(nav.locator('a[href="/operations"]')).toHaveCount(0);
  await expect(nav.locator('[data-group]')).toHaveCount(6);
  expect(protectedReads).toEqual([]);
});

test('W17-A.1-R2 canonical creation routes require both owner permissions before resource reads', async ({page})=>{
  await mockManagementIdentity(page);
  await page.route(api+'/me/permissions**',route=>route.fulfill({json:{companyId:1,permissionCodes:['topology.read','facility.read','equipment.read']}}));
  const calls:string[]=[];
  await page.route(/\/v1\/(topology|facilities|equipment)(?:\/|\?|$)/,route=>{
    calls.push(route.request().method()+' '+route.request().url());
    return route.fulfill({status:403});
  });
  for (const path of ['/network/pipeline-systems/new','/network/pipelines/new','/network/facilities/new','/network/equipment/new']) {
    await page.goto(path);
    await signIn(page);
    await expect(page).toHaveURL(new RegExp(path+'$'));
    const main=page.getByRole('main');
    await expect(main.getByRole('alert')).toContainText('This data is unavailable to your account.');
    await expect(main.locator('form.org-command,form.pipeline-inline-editor')).toHaveCount(0);
    await expect(main.locator('.management-header')).toHaveCount(0);
  }
  expect(calls).toEqual([]);
});

test('W17-A.1-R2 canonical equipment workspace edits within its section and restores register origin',async({page})=>{
  await mockManagementIdentity(page);
  await page.route(api+'/me/permissions**',route=>route.fulfill({json:{companyId:1,permissionCodes:['equipment.read','equipment.manage']}}));
  let master=eqMaster();
  let writes=0;
  await page.route(api+'/equipment**',route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname.split('/v1')[1];
    expect(url.searchParams.get('companyId')).toBe('1');
    if(path==='/equipment' && request.method()==='GET')return route.fulfill({json:eqRegisterFixture(url,master)});
    if(path==='/equipment/'+eqId && request.method()==='GET')return route.fulfill({json:master});
    if(path==='/equipment/'+eqId+'/profile' && request.method()==='PUT'){
      const body=request.postDataJSON();
      expect(body).toEqual({name:'Renamed equipment',serialNumber:null,batchNumber:null,manufacturingDate:null,expectedVersion:'0',reason:'Synthetic name correction'});
      writes++;
      master=eqMaster({name:body.name,version:'1'});
      return route.fulfill({json:{equipmentId:eqId,resourceId:eqId,version:'1'}});
    }
    throw new Error('Unexpected equipment request: '+request.method()+' '+path);
  });
  await page.goto('/network/equipment');
  await signIn(page);
  const main=page.getByRole('main');
  await expect(main.getByRole('link',{name:'Create',exact:true})).toHaveAttribute('href','/network/equipment/new');
  await main.getByRole('link',{name:'EQ_TEST',exact:true}).click();
  await expect(main.getByRole('heading',{level:1,name:'Synthetic equipment',exact:true})).toBeVisible();
  const workspace=main.locator('.equipment-canonical-workspace');
  await expect(main.locator('.management-header')).toHaveCount(0);
  await expect(workspace.getByRole('button',{name:'Information',exact:true})).toHaveAttribute('aria-current','page');
  await workspace.locator('[data-action=profile]').click();
  const form=workspace.getByRole('form',{name:'Edit profile'});
  await form.locator('[name=name]').fill('Discard this');
  await form.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(workspace).not.toContainText('Discard this');
  expect(writes).toBe(0);
  await workspace.locator('[data-action=profile]').click();
  await form.locator('[name=name]').fill('Renamed equipment');
  await form.getByLabel('Reason',{exact:true}).fill('Synthetic name correction');
  await expect(form.getByRole('checkbox')).toHaveCount(0);
  await form.getByRole('button',{name:'Submit',exact:true}).click();
  await expect(main.getByRole('heading',{level:1,name:'Renamed equipment',exact:true})).toBeVisible();
  await expect(workspace.locator('[data-saved="'+eqId+'"]')).toBeVisible();
  expect(writes).toBe(1);
  await expect(workspace.getByRole('button',{name:'Back to records',exact:true})).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/network\/equipment$/);
  await expect(main.getByRole('table')).not.toContainText('Renamed equipment');
});

// W17-D: exercise the independent creation routes themselves, not the retained
// management editors. Every fixture returns a real owner DTO after the command.
async function chooseCanonicalReference(page: Page, label: string, option: string) {
  await page.getByRole('main').getByRole('combobox', {name: label, exact: true}).click();
  await page.getByRole('listbox').getByRole('option', {name: option, exact: true}).click();
}

for (const kind of ['systems', 'pipelines'] as const) {
  test('W17-D standalone canonical '+kind+' creation and owner readback @p10607', async ({page}) => {
    await mockManagementIdentity(page);
    await page.route(api+'/me/permissions**', route=>route.fulfill({json:{companyId:1,permissionCodes:['topology.read','topology.manage']}}));
    await page.route(api+'/workspace/network/pipelines/**', route=>route.fulfill({status:403}));
    const isSystem=kind==='systems';
    const systemId='9007199254741001', pipelineId='9007199254741003';
    const name=isSystem?'Standalone synthetic system':'Standalone synthetic pipeline';
    const code=isSystem?'D_SYS':'D_PIPE';
    let system={...frozenSystem,systemId,version:'0',revisionBlocked:false,code:isSystem?code:'PARENT',nameEn:isSystem?name:'Existing parent'};
    const pipeline={
      systemId,pipelineId,version:'1',revisionBlocked:false,code,name,
      nominalDiameter:'DN500',nominalThickness:null,lengthKm:'12.345',nominalRoughness:null,nominalConstructionMaterial:null,
      designMaxPressureBarAbsolute:null,designMinPressureBarAbsolute:null,operatingMaxPressureBarAbsolute:null,operatingMinPressureBarAbsolute:null,
      designCapacity:null,operatingCapacity:null,installationDate:null,commissioningDate:null,decommissioningDate:null,retirementDate:null,
      ownerOrganizationUnitId:'1',ownerOrganizationUnit:networkRef('1'),departureFacilityId:null,departureFacility:null,arrivalFacilityId:null,arrivalFacility:null,
      pipelineTypeId:'1',pipelineType:networkRef('1'),operationalStatusId:'1',operationalStatus:networkRef('1'),
      lengthUnit:'KILOMETRE',pressureUnit:'BAR_ABSOLUTE',capacityUnit:'CUBIC_METRE_PER_HOUR',
    };
    let writes=0, readbacks=0;
    const root='/topology/systems', nested=root+'/'+systemId+'/pipelines';
    await page.route(api+'/topology/**', route=>{
      const request=route.request(),url=new URL(request.url()),path=url.pathname.split('/v1')[1];
      expect(url.searchParams.get('companyId')).toBe('1');
      if(request.method()==='POST'){
        expect(path).toBe(isSystem?root:nested);
        expect(writes).toBe(0);
        const body=request.postDataJSON();
        expect(body).toMatchObject({code,ownerOrganizationUnitId:'1',operationalStatusId:'1',reason:'Synthetic standalone creation'});
        if(isSystem) {
          expect(body).toMatchObject({nameEn:name,pipelineSystemTypeId:'1',nameAr:null,nameFr:null,productId:null});
          expect(body).not.toHaveProperty('expectedVersion');
        } else {
          expect(body).toMatchObject({name,pipelineTypeId:'1',expectedVersion:'0',nominalDiameter:'DN500',lengthKm:'12.345'});
          system={...system,version:'1'};
        }
        writes++;
        return route.fulfill({status:201,json:{systemId,resourceId:isSystem?systemId:pipelineId,version:system.version}});
      }
      expect(request.method()).toBe('GET');
      if(path.startsWith('/topology/lookups/'))return route.fulfill({json:facilityPage([networkRef('1')])});
      if(path===root)return route.fulfill({json:facilityPage(!isSystem||writes?[system]:[])});
      if(path===root+'/'+systemId){
        if(isSystem&&writes){
          if(!readbacks)expect(new URL(page.url()).pathname).toBe('/network/pipeline-systems/new');
          readbacks++;
        }
        return route.fulfill({json:system});
      }
      if(path===nested)return route.fulfill({json:{systemId,version:system.version,revisionBlocked:false,...facilityPage(!isSystem&&writes?[pipeline]:[])}});
      if(path===nested+'/'+pipelineId||path==='/topology/pipelines/'+pipelineId){
        expect(writes).toBe(1);
        if(!readbacks)expect(new URL(page.url()).pathname).toBe('/network/pipelines/new');
        readbacks++;
        return route.fulfill({json:pipeline});
      }
      return route.fulfill({status:403});
    });
    const base=isSystem?'/network/pipeline-systems':'/network/pipelines';
    await page.goto(base+'/new');await signIn(page);
    const main=page.getByRole('main');
    if(!isSystem)await main.locator('[data-record="'+systemId+'"] button').click();
    const form=main.locator('form.pipeline-inline-editor');
    await expect(form).toBeVisible();
    await expect(form.getByRole('checkbox')).toHaveCount(0);
    await form.locator('[name=code]').fill(code);
    await form.locator(isSystem?'[name=nameEn]':'[name=name]').fill(name);
    await form.locator(isSystem?'[name=pipelineSystemTypeId]':'[name=pipelineTypeId]').selectOption('1');
    await form.locator('[name=operationalStatusId]').selectOption('1');
    await chooseCanonicalReference(page,'Owner','Choice 1');
    if(!isSystem){
      await form.locator('[name=nominalDiameter]').fill('DN500');
      await form.locator('[name=lengthKm]').fill('12.345');
    }
    await form.locator('[name=reason]').fill('Synthetic standalone creation');
    await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
    await form.getByRole('button',{name:'Submit',exact:true}).click();
    await expect(page).toHaveURL(new RegExp(base+'/'+(isSystem?'pipeline-system%3A'+systemId:pipelineId)+'$'));
    await expect(main.getByRole('heading',{level:1,name,exact:true})).toBeVisible();
    expect(writes).toBe(1);expect(readbacks).toBeGreaterThan(0);
  });
}

test('W17-D standalone canonical facility creation and independent owner readback @p10606', async ({page})=>{
  await mockManagementIdentity(page);
  await page.route(api+'/me/permissions**',route=>route.fulfill({json:{companyId:1,permissionCodes:['facility.read','facility.manage']}}));
  await page.route(api+'/workspace/network/assets/*',route=>route.fulfill({status:403}));
  const name='Standalone synthetic facility',code='D_FAC';
  const record={...facilityRecord,version:'0',code,name,ownerLabel:'Facility choice 1'};
  let writes=0,readbacks=0;
  await page.route(api+'/facilities**',route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname.split('/v1')[1];
    expect(url.searchParams.get('companyId')).toBe('1');
    if(request.method()==='POST'){
      expect(path).toBe('/facilities');expect(writes).toBe(0);
      expect(request.postDataJSON()).toEqual({code,name,nominalCapacity:null,installationDate:null,commissioningDate:null,
        managerOrganizationUnitId:null,supplierPartyId:null,facilityTypeId:'1',ownerOrganizationUnitId:'1',assetStatusId:'1',
        parentFacilityId:null,reason:'Synthetic standalone creation'});
      writes++;
      return route.fulfill({status:201,json:{facilityId,version:record.version,associationId:null}});
    }
    expect(request.method()).toBe('GET');
    if(path.startsWith('/facilities/lookups/'))return route.fulfill({json:facilityPage([facilityRef('1')])});
    if(path==='/facilities')return route.fulfill({json:facilityPage(writes?[record]:[])});
    if(path==='/facilities/'+facilityId){
      expect(writes).toBe(1);
      if(!readbacks)expect(new URL(page.url()).pathname).toBe('/network/facilities/new');
      readbacks++;
      return route.fulfill({json:record});
    }
    return route.fulfill({status:403});
  });
  await page.goto('/network/facilities/new');await signIn(page);
  const main=page.getByRole('main'),form=main.locator('form.org-command');
  await expect(form).toBeVisible();
  await expect(form.getByRole('checkbox')).toHaveCount(0);
  await form.locator('[name=code]').fill(code);await form.locator('[name=name]').fill(name);
  await chooseCanonicalReference(page,'Facility type','Facility choice 1');
  await chooseCanonicalReference(page,'Owner organization unit','Facility choice 1');
  await chooseCanonicalReference(page,'Status','Facility choice 1');
  await form.locator('[name=reason]').fill('Synthetic standalone creation');
  await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
  await form.getByRole('button',{name:'Submit',exact:true}).click();
  await expect(page).toHaveURL(new RegExp('/network/assets/facility%3A'+facilityId+'$'));
  await expect(main.getByRole('heading',{level:1,name,exact:true})).toBeVisible();
  expect(writes).toBe(1);expect(readbacks).toBeGreaterThan(0);
});

test('W17-D standalone canonical equipment creation without installation authority @p10608',async({page})=>{
  await mockManagementIdentity(page);
  await page.route(api+'/me/permissions**',route=>route.fulfill({json:{companyId:1,permissionCodes:['equipment.read','equipment.manage']}}));
  const code='D_EQ',name='Standalone synthetic equipment',master=eqMaster({code,name});
  let writes=0,readbacks=0;
  await page.route(api+'/equipment**',route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname.split('/v1')[1];
    expect(url.searchParams.get('companyId')).toBe('1');
    if(request.method()==='POST'){
      // Any unexpected installation mutation is rejected by this assertion.
      expect(path).toBe('/equipment');expect(writes).toBe(0);
      expect(request.postDataJSON()).toEqual({code,name,serialNumber:null,batchNumber:null,manufacturingDate:null,
        decommissioningDate:null,retirementDate:null,ownerOrganizationUnitId:'1',equipmentModelId:eqModel,assetStatusId:'1',
        reason:'Synthetic standalone creation'});
      writes++;
      return route.fulfill({status:201,json:{equipmentId:eqId,resourceId:eqId,version:'0'}});
    }
    expect(request.method()).toBe('GET');
    if(path.startsWith('/equipment/lookups/')){
      const catalog=path.split('/').at(-1)!;
      if(catalog==='models')expect(url.searchParams.get('equipmentTypeId')).toBe(eqType);
      return route.fulfill({json:facilityPage(eqOptions[catalog]??[])});
    }
    if(path==='/equipment/'+eqId){
      expect(writes).toBe(1);
      if(!readbacks)expect(new URL(page.url()).pathname).toBe('/network/equipment/new');
      readbacks++;
      return route.fulfill({json:master});
    }
    return route.fulfill({status:403});
  });
  await page.goto('/network/equipment/new');await signIn(page);
  const main=page.getByRole('main'),form=main.locator('form.org-command');
  await expect(form).toBeVisible();
  await expect(form.getByRole('checkbox')).toHaveCount(0);
  await form.locator('[name=code]').fill(code);await form.locator('[name=name]').fill(name);
  await chooseCanonicalReference(page,'Equipment type','Reference '+eqType);
  await chooseCanonicalReference(page,'Equipment model','Reference '+eqModel);
  await chooseCanonicalReference(page,'Owner organization unit','Reference 1');
  await chooseCanonicalReference(page,'Status','Reference 1');
  await form.locator('[name=reason]').fill('Synthetic standalone creation');
  await expect(form.locator('[aria-busy=true]')).toHaveCount(0);
  await form.getByRole('button',{name:'Submit',exact:true}).click();
  await expect(page).toHaveURL(new RegExp('/network/equipment/'+eqId+'$'));
  await expect(main.getByRole('heading',{level:1,name,exact:true})).toBeVisible();
  expect(writes).toBe(1);expect(readbacks).toBeGreaterThan(0);
});

// R2 retirement: old route aliases resolve to the sole canonical register, even
// when accessed directly; no read is authorized by the redirect itself.
test('W17-A.1-R2 retired asset management URLs redirect and fail closed', async ({page})=>{
  await mockManagementIdentity(page);
  await page.route(api+'/me/permissions**',route=>route.fulfill({json:{companyId:1,permissionCodes:[]}}));
  const calls:string[]=[];
  await page.route(/\/v1\/(topology|facilities|equipment)(?:\/|\?|$)/,route=>{
    calls.push(route.request().url());
    return route.fulfill({status:403});
  });
  await page.goto('/management/network'); await signIn(page);
  const paths=[['/management/network','/network/pipeline-systems'],['/management/facilities','/network/facilities'],['/management/equipment','/network/equipment']];
  for(const [oldPath,canonical] of paths){
    await page.evaluate(path=>{history.pushState(null,'',path);dispatchEvent(new PopStateEvent('popstate'));},oldPath);
    await expect(page).toHaveURL(new RegExp(canonical+'$'));
    await expect(page.getByRole('main').getByRole('alert')).toContainText('This data is unavailable to your account.');
    await expect(page.getByRole('main').locator('.management-master,.management-inspector')).toHaveCount(0);
  }
  expect(calls).toEqual([]);
});

test('W17-A.1-R2 restored owner name survives an empty system register',async({page})=>{
  await mockManagementIdentity(page);
  await page.route(api+'/me/permissions**',route=>route.fulfill({json:{companyId:1,permissionCodes:['topology.read']}}));
  const cursors:string[]=[],terms:string[]=[];
  await page.route(api+'/topology/systems?*',route=>{
    const params=new URL(route.request().url()).searchParams;
    expect(params.get('companyId')).toBe('1');
    expect(params.get('ownerId')).toBe('7');
    return route.fulfill({json:{content:[],page:0,size:25,totalElements:0,totalPages:0,first:true,last:true}});
  });
  await page.route(api+'/topology/lookups/owners?*',route=>{
    const params=new URL(route.request().url()).searchParams;
    expect(params.get('companyId')).toBe('1');
    const after=params.get('afterId')??'0';const search=params.get('search');
    if(search){terms.push(search);return route.fulfill({json:{items:[{id:'7',code:'OPS_N',label:'Northern Operations'}],nextAfterId:null}});}
    cursors.push(after);
    return route.fulfill({json:after==='0'?{items:[{id:'3',code:'EARLY',label:'Earlier'}],nextAfterId:'3'}:{items:[{id:'7',code:'OPS_N',label:'Northern Operations'}],nextAfterId:null}});
  });
  await page.goto('/network/pipeline-systems?ownerId=7');await signIn(page);
  const main=page.getByRole('main');
  await expect(main.locator('.register-active')).toContainText('Northern Operations');
  await expect(main.locator('.register-active')).not.toContainText('OPS_N');
  await expect(main.locator('.register-advanced')).toHaveCount(0);
  expect(cursors).toEqual(['0','3']);
  await main.locator('.register-quick button[aria-expanded]').click();
  const owner=main.locator('.register-advanced').getByRole('combobox',{name:'Owner',exact:true});
  await owner.fill('OPS_N');
  await expect.poll(()=>terms).toContain('OPS_N');
  await expect(page.getByRole('option',{name:'Northern Operations',exact:true})).toBeVisible();
  await expect(page.getByRole('option',{name:/OPS_N/})).toHaveCount(0);
  await owner.fill('Northern');
  await expect.poll(()=>terms).toContain('Northern');
  await page.getByRole('option',{name:'Northern Operations',exact:true}).click();
  await expect(owner).toHaveValue('Northern Operations');
});
