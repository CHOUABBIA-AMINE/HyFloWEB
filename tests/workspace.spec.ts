import { decodePlacementCompany, decodePlacementEnvelope, projectBranches, projectPk, projectGeometryPk, type ReachPlacement } from '../src/modules/topology/elevation/branchPlacement';
import { groupByFacility, systemFacilityChainage, systemFacilityLayout, systemFacilityOffsets } from '../src/modules/topology/systemFacilityChainage';
import { engineeringDisplay } from '../src/shared/presentation/engineeringDisplay';
import { translator } from '../src/shared/i18n/i18n';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

import { parseMapRegion, regionalLinePositions } from '../src/modules/topology/map/regionalMapCamera';
import { facilityGroups, facilityVisible, layerChoices, pipelineZoomVisible, industrialBand, facilityMinimumBand, facilityZoomVisible, placeMinimumZoom, type FacilityClassification } from '../src/modules/topology/map/companyMapLayerRules';
import { decodeInventory, decodeMapFocus, decodeMapInventory, decodeMapFacilities, decodeWorkspaceInventory, decodeWorkspaceGeometry, mapFocusPath, type RouteGeometry } from '../src/processes/workspace/workspaceApi';

const api = '/hyflo/api/v1';
const alpha = 'pipeline-system:10';
const beta = 'pipeline-system:20';
const facility = { assetId: 'facility:31', code: 'STATION_31', label: 'Alpha station', facilityTypeCode: 'STATION' };
const revision = { revisionId: '101', revisionNumber: 2, publishedAt: '2026-12-06T08:00:00Z' };
const context = (scopeId: string) => ({
  scopeId, asOfDate: '2026-12-06', latestPublishedRevision: scopeId === alpha ? revision : null,
});
const counts = (scopeId: string, populated: boolean) => ({
  scopeId, asOfDate: '2026-12-06', pipelineSystems: 1, pipelines: populated ? 1 : 0,
  stations: populated ? 5 : 0, pumpingStations: populated ? 2 : 0, compressionStations: populated ? 3 : 0,
  inletTerminals: 0, outletTerminals: populated ? 1 : 0,
  productCounts:[{productId:'1',productCode:'GAS',nameEn:'Gas',nameFr:'Gaz',nameAr:'غاز',pipelineSystems:1,pipelines:populated?1:0}],
});

function graph(scopeId: string) {
  return {
    ...context(scopeId), source: 'CURRENT_RECORDS', pipeline: null,
    endpointAttachments: [], facilities: scopeId === alpha ? [{ ...facility, markerKind: 'station' }] : [],
    nodes: scopeId === alpha ? [
      { nodeId: '21', code: 'N21', label: 'Alpha station node', assetId: facility.assetId },
      { nodeId: '22', code: 'N22', label: 'Alpha endpoint', assetId: null },
    ] : [],
    connections: scopeId === alpha ? [{
      connectionId: '12', code: 'LINK', fromNodeId: '21', toNodeId: '22',
      connectionTypeCode: 'PIPE', flowDirectionCode: 'FORWARD', pipelineId: null, segmentId: null,
    }] : [],
  };
}

const emptyMapInventory = { asOfDate: '2026-12-06', pipelineSystems: 0, pipelines: 0, stations: 0, pumpingStations: 0, compressionStations: 0 };

test.beforeEach(async ({ page }) => {
  await page.route('**' + api + '/network/map/inventory', route => { throw new Error('Unexpected landing inventory request: ' + route.request().url()); });
  await page.route('**' + api + '/network/map/places?*', route => route.fulfill({ json: { items: [], nextAfterId: null } }));
  await page.route('**' + workspaceInventory, route => route.fulfill({ json: responsePage([]) }));
  await page.route('**' + workspaceNetwork + '/contexts*', route => route.fulfill({ json: responsePage([
    { contextId: alpha, label: 'Alpha' }, { contextId: beta, label: 'Beta' },
  ]) }));
  await page.route('**' + workspaceNetwork + '/assets/*', route => route.fulfill({ status: 403 }));
  await page.route('**' + workspaceNetwork + '/pipelines/*/placements', route => {
    const pipelineId=new URL(route.request().url()).pathname.split('/').at(-2)!;
    return route.fulfill({json:{companyId:'1',systemScopeId:alpha,pipelineId,asOfDate:context(alpha).asOfDate,publishedRevision:revision,placements:[]}});
  });
  await page.route('**' + workspaceNetwork + '/pipelines/*/geometry*', route => route.fulfill({ status: 403 }));
  await page.route('**' + api + '/network/pipelines?*', route => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: [], nextAfterId: null } });
  });
  await page.route('**' + api + '/me/company-operating-scopes*', route => route.fulfill({ json: { items: [], nextAfterId: null } }));
  await page.route('**' + api + '/network/assets?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: [], nextAfterId: null } });
  });
  await page.route('**' + api + '/auth/login', (route) => route.fulfill({ json: {
    tokenType: 'Bearer', accessToken: 'fixture-workspace-token', refreshToken: 'fixture-workspace-refresh',
    accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
    sessionExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  } }));
  await page.route('**' + api + '/me/profile', (route) => route.fulfill({ json: { username: 'workspace', email: null, companyId: 1 } }));
  await page.route('**' + api + '/me/operating-scopes', (route) => route.fulfill({ json: {
    items: [{ scopeId: alpha, label: 'Alpha' }, { scopeId: beta, label: 'Beta' }], nextAfterId: null,
  } }));
});

async function signIn(page: Page, path = '/overview') {
  await page.goto(path);
  await page.getByLabel('Username').fill('workspace');
  await page.getByLabel('Password', { exact: true }).fill('fixture-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator("#workspace")).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
}

const picker = (page: Page) => page.getByRole('combobox', { name: 'Operating scope' });
async function openPath(page: Page, path: string) {
  await page.evaluate(target => {
    history.pushState(null, '', target);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

async function openResource(page: Page, context: string, target?: string) {
  const current = new URL(page.url());
  const path = new URL(target ?? (['/network', '/network/assets', '/engineering'].includes(current.pathname)
    ? current.pathname + current.search : '/network?view=map'), current.origin);
  path.searchParams.set('context', context);
  await openPath(page, path.pathname + path.search);
}

const workspaceApi = api + '/workspace';
const workspaceNetwork = workspaceApi + '/network';
const workspaceInventory = workspaceApi + '/overview/inventory';
function inventoryBlock(id: string, populated: boolean, label = id) {
  const { scopeId, ...values } = counts(id, populated);
  return { ...values, contextId: scopeId, label };
}
const catalogLabel = (code: string, label = code) => ({ code, label });
const pipelineInfo = {
  pipelineType: catalogLabel('GAS', 'Gas pipeline'), operationalStatus: catalogLabel('CURRENT', 'Operating'),
  productCode: null, lengthKm: 10, nominalDiameter: 'DN500', nominalThickness: null, nominalRoughness: null,
  nominalConstructionMaterial: null, designMaxPressureBarAbsolute: 70, designMinPressureBarAbsolute: null,
  operatingMaxPressureBarAbsolute: null, operatingMinPressureBarAbsolute: null,
  designCapacity: 65, operatingCapacity: null, capacityUnitCode: 'CUBIC_METRE_PER_HOUR',
  installationDate: null, commissioningDate: null, decommissioningDate: null, retirementDate: null,
};
const facilityInfo = {
  facilityTypeLabel: 'Station', facilityCategory: null, station: true, markerKind: 'STATION',
  assetStatus: catalogLabel('CURRENT', 'Operating'), productCodes: [], nominalCapacity: null,
  capacityUnitCode: 'CUBIC_METRE_PER_HOUR', installationDate: null, commissioningDate: null,
};
const responsePage = <T>(items: T[], nextAfterId: string | null = null) => ({ items, nextAfterId });

function resourceGeometry(scopeId: string, selected: Parameters<typeof routeGeometry>[1], points: Parameters<typeof routeGeometry>[2]) {
  const { scopeId: _, latestPublishedRevision, ...geometry } = routeGeometry(scopeId, selected, points);
  const segmentDetails = points.map(segment => ({ segmentId: segment.segmentId, lengthKm: '3.000000',
    startChainageKm: String(segment.startChainageKm), endChainageKm: String(segment.endChainageKm),
    outsideDiameterMm: '508.000000', wallThicknessMm: '10.000000', roughnessMm: null,
    operationalStatus: pipelineInfo.operationalStatus, terrainType: null, installationDate: null, commissioningDate: null,
    departureFacility: null, arrivalFacility: null }));
  return { ...geometry, segmentDetails, information: pipelineInfo, pipeline: { ...geometry.pipeline, systemScopeId: scopeId },
    systemContexts: [{ scopeId, label: scopeId, latestPublishedRevision }] };
}

function resourceAsset(item: typeof facility & { location?: unknown; systemScopeIds?: string[] }, system = alpha) {
  const ids = item.systemScopeIds ?? [system];
  return { asOfDate: context(system).asOfDate, information: facilityInfo, asset: { ...item, location: item.location ?? null, systemScopeIds: ids },
    systemContexts: ids.map(scopeId => ({ scopeId, label: scopeId, latestPublishedRevision: context(scopeId).latestPublishedRevision })) };
}

const inventoryNumbers = (page: Page) =>
  page.locator('.workspace-inventory-blocks').locator('strong, dd');

test('shows authorized inventory blocks and follows an independently read schematic facility', async ({ page }) => {
  const detailUrls: string[] = [];
  await page.route('**' + workspaceInventory, route => {
    expect(route.request().headers().authorization).toBe('Bearer fixture-workspace-token');
    return route.fulfill({ json: responsePage([inventoryBlock(alpha, true, 'Alpha'), inventoryBlock(beta, false, 'Beta')]) });
  });
  await page.route('**' + api + '/network/schematic?*', route =>
    route.fulfill({ json: graph(new URL(route.request().url()).searchParams.get('scopeId')!) }));
  await page.route('**' + workspaceNetwork + '/assets/*', route => {
    detailUrls.push(decodeURIComponent(route.request().url()));
    return route.fulfill({ json: resourceAsset(facility) });
  });
  await signIn(page);
  const overview = page.getByRole('region', { name: 'Alpha' });
  await expect(overview.locator('.inventory-grid .summary-card')).toHaveCount(3);
  await expect(overview.locator('.summary-card').last().locator('.station-counts dd')).toHaveText(['2','3']);
  await expect(overview.locator('time')).toHaveCount(0);
  await expect(overview.locator('.product-counts')).toHaveCount(2);
  await expect(overview.locator('.product-counts dt')).toHaveText(['Gas','Gas']);
  await expect(overview.locator('.inventory-card-heading')).toHaveCount(3);
  await expect(overview.locator('h2')).toHaveClass('sr-only');
  await expect(page.getByRole('main').locator('h1')).toHaveClass('sr-only');
  await expect(overview.locator('.terminal-counts')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Alpha' }).locator('strong, dd')).toHaveText(['1', '1', '1', '1', '5', '2', '3']);
  await expect(page.getByRole('region', { name: 'Beta' }).locator('strong, dd')).toHaveText(['1', '1', '0', '0', '0', '0']);
  const networkNavigation = page.locator('#desktop-nav');
  await expect(networkNavigation.getByRole('button', { name: 'Network', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('main').getByRole('link', { name: 'Network topology', exact: true })).toHaveCount(0);
  await openPath(page,'/network');
  await page.getByRole('link', { name: 'Alpha', exact: true }).click();
  await page.locator('.pipeline-system-workspace .asset-tabs').getByRole('link', { name: 'Physical Diagram', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Network connections' })).toContainText('FORWARD');
  const schematic = page.getByRole('region', { name: 'Network schematic' });
  await expect(schematic.getByText('Not to scale')).toBeVisible();
  await schematic.getByRole('link', { name: /Alpha station node/ }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Alpha station' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Summary', exact: true })).toBeVisible();
  for (const name of ['Transport context', 'Systems and revisions']) {
    await expect(page.getByRole('heading', { name, exact: true })).toHaveCount(0);
  }
  const facilityInformation = page.locator('.facility-information');
  await expect(facilityInformation.locator('.asset-groups')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Summary' })).not.toContainText(facility.code);
  await expect(page.getByRole('region', { name: 'Summary' })).toContainText('Station');
  const views = page.getByRole('navigation', { name: 'Views', exact: true });
  await expect(views.locator('a, button')).toHaveText(['Information', 'Composition', 'Physical Diagram', 'Telemetry', 'Alarms']);
  await expect(views.getByRole('link', { name: 'Information', exact: true })).toHaveCSS('text-decoration-line', 'none');
  await expect(facilityInformation.getByText('Latest published system revision', { exact: false })).toHaveCount(0);
  await openResource(page, beta, '/network?view=schematic');
  await expect(page.getByText('Alpha station', { exact: false })).toHaveCount(0);
  expect(detailUrls).toEqual(['http://127.0.0.1:4174' + workspaceNetwork + '/assets/' + facility.assetId + '?language=en']);
});

test('pages the authorized directory across resource kinds and clears a denied continuation', async ({ page }) => {
  const company = { contextId: 'company:9223372036854775807', label: 'Company aggregate' };
  const system = (id: number) => ({ contextId: 'pipeline-system:' + id, label: 'System ' + id });
  const first = [company, ...Array.from({ length: 49 }, (_, index) => system(index + 1))];
  const cursors: (string | null)[] = [];
  let continuation = 0;
  await page.route('**' + workspaceNetwork + '/contexts*', route => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get('afterId');
    cursors.push(cursor);
    expect(url.searchParams.has('scopeId')).toBe(false);
    if (cursor === null) return route.fulfill({ json: responsePage(first, first.at(-1)!.contextId) });
    if (++continuation === 1) return route.fulfill({ json: responsePage([system(49)]) });
    if (continuation === 2) return route.fulfill({ status: 403 });
    return route.fulfill({ json: responsePage([system(50), system(51)]) });
  });
  await signIn(page, '/network');
  const directory = page.getByRole('list', { name: 'Network resources' });
  const more = page.getByRole('button', { name: 'Load more resources' });
  const retry = page.getByRole('button', { name: 'Retry' });
  await expect(directory.getByRole('link')).toHaveCount(50);
  await expect(directory.getByRole('link', { name: company.label })).toHaveAttribute('href',
    '/network?context=company%3A9223372036854775807&view=map');
  await more.click();
  await expect(page.getByRole('alert')).toHaveText('Workspace data could not be loaded.');
  await expect(directory.getByRole('link')).toHaveCount(50);
  await retry.click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(directory).toHaveCount(0);
  await retry.click();
  await more.click();
  await expect(directory.getByRole('link')).toHaveCount(52);
  await expect(directory.getByRole('link', { name: 'System 51' })).toHaveAttribute('href',
    '/network?context=pipeline-system%3A51');
  expect(cursors).toEqual([null, 'pipeline-system:49', 'pipeline-system:49', null, 'pipeline-system:49']);
});

test('guards explicit contexts independently and rejects malformed locators before sending a read', async ({ page }) => {
  const requested: string[] = [];
  await page.route('**' + workspaceNetwork + '/contexts*', route => {
    requested.push('directory');
    return route.fulfill({ status: 503 });
  });
  await page.route('**' + api + '/network/assets?*', route => {
    const id = new URL(route.request().url()).searchParams.get('scopeId')!;
    requested.push(id);
    return id === alpha
      ? route.fulfill({ json: { ...context(alpha), items: [facility], nextAfterId: null } })
      : route.fulfill({ status: 403 });
  });
  await signIn(page, '/network/assets?context=pipeline-system%3A10');
  await expect(page.getByRole('link', { name: facility.label })).toBeVisible();
  await openPath(page, '/network/assets?context=pipeline-system%3A9223372036854775807');
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(page.getByRole('link', { name: facility.label })).toHaveCount(0);
  for (const suffix of ['pipeline-system%3A9223372036854775808', 'pipeline-system%3A010',
    'pipeline-system%3A10&context=pipeline-system%3A20']) {
    await openPath(page, '/network/assets?context=' + suffix);
    await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  }
  expect(requested).toEqual([alpha, 'pipeline-system:9223372036854775807']);
});

test('distinguishes an unavailable inventory from zero and ignores a superseded response', async ({ page }) => {
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route('**' + workspaceInventory, async route => {
    reads++;
    if (reads === 1) {
      await delayed;
      await route.fulfill({ json: responsePage([inventoryBlock(alpha, true, 'Stale Alpha')]) }).catch(() => {});
    } else if (reads === 2) await route.fulfill({ status: 503 });
    else await route.fulfill({ json: responsePage([inventoryBlock(beta, false, 'Beta')]) });
  });
  try {
    await signIn(page);
    await expect(page.getByRole('status')).toHaveText('Loading workspace data…');
    await openPath(page, '/network');
    await openPath(page, '/overview');
    await expect(page.getByRole('alert')).toHaveText('Workspace data could not be loaded.');
    await expect(inventoryNumbers(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(inventoryNumbers(page)).toHaveText(['1', '1', '0', '0', '0', '0']);
    release();
    await expect(page.getByText('Stale Alpha')).toHaveCount(0);
  } finally { release(); }
});

test('searches and pages the facility register and rejects a denied inspector read', async ({ page }) => {
  const itemTwo = { ...facility, assetId: 'facility:33', code: 'STATION_33', label: 'Second station' };
  const stale = { ...facility, assetId: 'facility:41', label: 'Stale search result' };
  let release!: () => void;
  let settle!: () => void;
  const delayed = new Promise<void>((resolve) => { release = resolve; });
  const finished = new Promise<void>((resolve) => { settle = resolve; });
  await page.route('**' + api + '/network/assets?*', async (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('scopeId')).toBe(alpha);
    const query = url.searchParams.get('q');
    const after = url.searchParams.get('afterId');
    if (query === 'old') {
      await delayed;
      try {
        await route.fulfill({ json: { ...context(alpha), items: [stale], nextAfterId: null } });
      } catch {
        // The request can be aborted once the query is replaced.
      } finally {
        settle();
      }
      return;
    }
    if (after !== null) {
      expect(after).toBe('31');
      expect(query).toBe('Station%');
    }
    await route.fulfill({ json: {
      ...context(alpha), items: [after ? itemTwo : facility], nextAfterId: query === 'Station%' && !after ? '31' : null,
    } });
  });
  await page.route('**' + api + '/network/assets/*?*', (route) => route.fulfill({ status: 403 }));

  await signIn(page, '/network/assets');
  await openResource(page, alpha);
  await expect(page.getByRole('rowheader', { name: 'Alpha station' })).toBeVisible();
  const startOld = page.waitForRequest((request) => new URL(request.url()).searchParams.get('q') === 'old');
  await page.getByRole('searchbox', { name: 'Search assets' }).fill('old');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await startOld;
  await page.getByRole('searchbox', { name: 'Search assets' }).fill('Station%');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('button', { name: 'Load more assets' }).click();
  await expect(page.getByRole('rowheader', { name: 'Second station' })).toBeVisible();
  release();
  await finished;
  await expect(page.getByText(stale.label)).toHaveCount(0);

  await page.getByRole('main').getByRole('link', { name: 'Engineering', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Engineering' })).toBeVisible();
  await page.getByRole('link', { name: 'Alpha', exact: true }).click();
  await page.getByRole('link', { name: 'Alpha station' }).click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(page.getByText('STATION_31')).toHaveCount(0);
});

test('lays out a branch, a return and parallel connections in stable schematic order', async ({ page }) => {
  const source = graph(alpha);
  const branch = { nodeId: '23', code: 'N23', label: 'Branch endpoint', assetId: null };
  const branchEdge = {
    pipelineId: null, segmentId: null,
    connectionId: '13', code: 'BRANCH', fromNodeId: '21', toNodeId: '23',
    connectionTypeCode: 'PIPE', flowDirectionCode: 'FORWARD',
  };
  const loop = { ...branchEdge, connectionId: '14', code: 'RETURN', fromNodeId: '23', toNodeId: '21',
    flowDirectionCode: 'RETURN_FLOW' };
  const parallel = { ...source.connections[0], connectionId: '15', code: 'PARALLEL' };
  await page.route('**' + api + '/network/schematic?*', (route) => route.fulfill({ json: {
    ...source, nodes: [branch, ...[...source.nodes].reverse(),
      ...['32', '33', '34', '35'].map(nodeId => ({ nodeId, label: 'Site ' + nodeId, code: nodeId, assetId: 'facility:' + nodeId }))],
    facilities: [...source.facilities, ...['pump', 'compressor', 'terminal', 'other'].map((markerKind, i) =>
      ({ ...facility, assetId: 'facility:' + (32 + i), markerKind }))],
    connections: [parallel, loop, branchEdge, ...source.connections,
      ...['32', '33', '34'].map((fromNodeId, i) => ({ ...branchEdge, connectionId: fromNodeId,
        fromNodeId, toNodeId: String(33 + i), code: 'L' + i }))],
  } }));

  await signIn(page, '/network?view=schematic');
  await openResource(page, alpha);
  const schematic = page.getByRole('region', { name: 'Network schematic' });
  await expect(schematic.locator('.schematic-component')).toHaveCount(2);
  const cards = schematic.locator('.schematic-nodes').first().locator('li');
  await expect(cards.locator('bdi')).toHaveText(['Alpha station node', 'Alpha endpoint', 'Branch endpoint']);
  const boxes = await cards.evaluateAll((items) => items.map((item) => {
    const { x, y } = item.getBoundingClientRect();
    return { x, y };
  }));
  expect(boxes[1].x).toBeGreaterThan(boxes[0].x);
  expect(boxes[2].x).toBe(boxes[1].x);
  expect(boxes[2].y).toBeGreaterThan(boxes[1].y);
  const paths = schematic.locator('[data-edge]');
  await expect(paths).toHaveCount(7);
  const routing = () => paths.evaluateAll(items => items.map(item => [item.getAttribute('data-edge'), item.getAttribute('d')]));
  const original = await routing();
  expect(original.map(([id]) => id)).toEqual(['12', '15', '13', '14', '32', '33', '34']);
  expect(new Set(original.map(([, d]) => d)).size).toBe(7);
  await expect(schematic.locator('[marker-end], [marker-start]')).toHaveCount(0);
  await expect(schematic.locator('[data-marker]')).toHaveText(['S', 'P', 'C', 'T', '◆']);
  const alternate = page.getByRole('list', { name: 'Network connections' });
  await expect(alternate.locator('[data-alternate="true"] button')).toHaveText(['PARALLEL', 'BRANCH', 'RETURN']);
  await expect(alternate).toContainText('PARALLEL');
  await expect(alternate).toContainText('From Branch endpoint');
  await expect(alternate).toContainText('To Alpha station node');
  await expect(alternate).toContainText('RETURN_FLOW');
  await alternate.getByRole('button', { name: 'RETURN', exact: true }).press('Enter');
  await expect(schematic.locator('path.active')).toHaveAttribute('data-edge', '14');
  await page.setViewportSize({ width: 390, height: 810 });
  const view = schematic.locator('.schematic-scroll').first();
  const fitted = () => view.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1);
  await expect.poll(fitted).toBe(true);
  await schematic.getByRole('button', { name: 'Zoom in' }).first().click();
  await view.press('ArrowRight');
  await expect.poll(() => view.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await schematic.getByRole('button', { name: 'Fit network' }).first().click();
  await expect.poll(fitted).toBe(true);
  await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('[data-edge]')).toHaveCount(7);
  await expect(page.locator('path.active[data-edge]')).toHaveCount(0);
  expect(await page.locator('[data-edge]').evaluateAll(items =>
    items.map(item => [item.getAttribute('data-edge'), item.getAttribute('d')]))).toEqual(original);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('ignores a delayed graph after switching to an empty system', async ({ page }) => {
  let release!: () => void;
  let settle!: () => void;
  let betaReads = 0;
  const delayed = new Promise<void>((resolve) => { release = resolve; });
  const finished = new Promise<void>((resolve) => { settle = resolve; });
  await page.route('**' + api + '/network/schematic?*', async (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId');
    if (scope === alpha) {
      await delayed;
      try {
        await route.fulfill({ json: graph(alpha) });
      } catch {
        // The stale request may already have been aborted.
      } finally {
        settle();
      }
      return;
    }
    betaReads += 1;
    if (betaReads === 1) await route.fulfill({ status: 503 });
    else await route.fulfill({ json: graph(beta) });
  });
  await signIn(page, '/network?view=schematic');
  const started = page.waitForRequest((request) => request.url().includes('/network/schematic'));
  await openResource(page, alpha);
  await started;
  await expect(page.getByRole('status')).toHaveText('Loading workspace data…');
  const schematic = page.getByRole('region', { name: 'Network schematic' });
  await expect(schematic).toHaveCount(0);
  await openResource(page, beta);
  await expect(page.getByRole('alert')).toHaveText('Workspace data could not be loaded.');
  await expect(schematic).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('status')).toHaveText('No connections for this operating scope.');
  release();
  await finished;
  await expect(schematic).toHaveCount(0);
});

const mapPipeline = (pipelineId: string, label: string) => ({ pipelineId, code: 'PIPE_' + pipelineId, label });
const westPipeline = mapPipeline('91', 'West pipeline');
const eastPipeline = mapPipeline('9223372036854775807', 'East pipeline');

function mapSegment(segmentId: string, label: string, longitudes: number[]) {
  return {
    segmentId, code: 'SEG_' + segmentId, label, startChainageKm: 0, endChainageKm: 3,
    points: longitudes.map((longitudeDeg, index) => ({
      sequence: index + 1, latitudeDeg: 34, longitudeDeg, chainageKm: index, elevationM: null,
    })),
  };
}

function routeGeometry(scopeId: string, pipeline: ReturnType<typeof mapPipeline>, segments: RouteGeometry['segments']) {
  return {
    ...context(scopeId), pipeline, source: 'CURRENT_RECORDS',
    horizontalReference: null, elevationReference: null, segments,
  };
}

const choosePipeline = (page: Page) => page.getByRole('combobox', { name: 'Pipeline', exact: true });
const routeMap = (page: Page) => page.getByRole('img', { name: 'Pipeline route map' });

test('loads the geographic map on demand and draws separate fitted route segments', async ({ page }) => {
  const cursors: (string | null)[] = [];
  await page.route('**' + api + '/network/schematic?*', route => {
    const id = new URL(route.request().url()).searchParams.get('pipelineId');
    const source = graph(alpha);
    return route.fulfill({ json: id ? { ...source, pipeline: eastPipeline,
      connections: source.connections.map(edge => ({ ...edge, pipelineId: id })),
    } : source });
  });
  await page.route('**' + api + '/network/pipelines?*', (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('scopeId')).toBe(alpha);
    const cursor = url.searchParams.get('afterId');
    cursors.push(cursor);
    if (!cursor || cursors.length === 2) {
      return route.fulfill({ json: { ...context(alpha), items: [westPipeline], nextAfterId: westPipeline.pipelineId } });
    }
    expect(cursor).toBe(westPipeline.pipelineId);
    return route.fulfill({ json: { ...context(alpha), items: [westPipeline, eastPipeline], nextAfterId: null } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('scopeId')).toBe(alpha);
    if (url.pathname.endsWith('/' + westPipeline.pipelineId + '/geometry')) {
      return route.fulfill({ json: routeGeometry(alpha, westPipeline, [mapSegment('9', 'West route', [2, 3])]) });
    }
    expect(url.pathname).toBe(api + '/network/pipelines/' + eastPipeline.pipelineId + '/geometry');
    return route.fulfill({ json: routeGeometry(alpha, eastPipeline, [
      mapSegment('8', 'West reach', [2, 2.03]),
      mapSegment('2', 'Unsurveyed reach', [2.05]),
      mapSegment('4', 'East reach', [2.07, 2.1]),
    ]) });
  });

  await signIn(page, '/network?view=schematic');
  await openResource(page, alpha);
  await expect(page.getByRole('region', { name: 'Network schematic' })).toBeVisible();
  await expect.poll(() => cursors).toEqual([null]);
  cursors.length = 0;

  await page.locator('#workspace').getByRole('link', { name: 'Map', exact: true }).click();
  await expect(page).toHaveURL(/\/network\?context=pipeline-system%3A10&view=map$/);
  await expect(choosePipeline(page)).toHaveValue('');
  await expect(page.getByRole('alert')).toHaveText('Workspace data could not be loaded.');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(choosePipeline(page).getByRole('option')).toHaveCount(3);
  expect(cursors).toEqual([null, westPipeline.pipelineId, westPipeline.pipelineId]);
  await choosePipeline(page).selectOption(eastPipeline.pipelineId);
  await expect(page.getByText('Approximate routes are shown.', { exact: false })).toHaveCount(0);
  await expect(page.locator('.gis-endpoint')).toHaveCount(4);
  await expect(routeMap(page)).toHaveCount(0);
  await page.getByText('Route details', { exact: true }).click();
  await expect(page.getByText('Unspecified datum', { exact: true })).toBeVisible();
  const segments = page.getByRole('list', { name: 'Route segments' }).getByRole('listitem');
  await expect(segments).toHaveText([
    'West reachMapped · 2 recorded points', 'Unsurveyed reachInsufficient coordinates · 1 recorded points',
    'East reachMapped · 2 recorded points',
  ]);
  await expect(page.getByRole('region', { name: 'Geographic pipeline map' })).toHaveCount(1);
  await page.getByRole('link', { name: 'Physical Diagram', exact: true }).click();
  await expect(routeMap(page)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Network schematic' })).toBeVisible();
});

test('rejects map responses from a superseded pipeline and operating scope', async ({ page }) => {
  await page.route('**' + api + '/network/pipelines?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: scope === alpha ? [westPipeline, eastPipeline] : [], nextAfterId: null } });
  });
  const releases: (() => void)[] = [];
  const settled: (() => void)[] = [];
  const delays = Array.from({ length: 2 }, () => new Promise<void>((resolve) => releases.push(resolve)));
  const completions = Array.from({ length: 2 }, () => new Promise<void>((resolve) => settled.push(resolve)));
  let held = 0;
  await page.route('**' + api + '/network/pipelines/*/geometry?*', async (route) => {
    const selected = new URL(route.request().url()).pathname.split('/').at(-2);
    if (selected === westPipeline.pipelineId) {
      const index = held++;
      await delays[index];
      try {
        await route.fulfill({ json: routeGeometry(alpha, westPipeline, [mapSegment('9', 'Stale reach', [2, 3])]) });
      } catch {
        // The client can abort the HTTP request instead of letting it settle.
      } finally {
        settled[index]();
      }
    } else {
      await route.fulfill({ json: routeGeometry(alpha, eastPipeline, [mapSegment('7', 'Current reach', [2, 3])]) });
    }
  });

  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  await expect(choosePipeline(page)).toHaveValue('');
  const requestedWest = () => page.waitForRequest((request) =>
    new URL(request.url()).pathname.endsWith('/' + westPipeline.pipelineId + '/geometry'));
  await expect.poll(() => held).toBe(1);
  await choosePipeline(page).selectOption(westPipeline.pipelineId);
  await choosePipeline(page).selectOption(eastPipeline.pipelineId);
  await page.getByText('Route details', { exact: true }).click();
  await expect(page.getByText('Current reach')).toBeVisible();
  await expect(routeMap(page)).toHaveCount(0);
  releases[0]();
  await completions[0];
  await expect(page.getByText('Current reach')).toBeVisible();
  await expect(page.getByText('Stale reach')).toHaveCount(0);

  await expect(page.getByText('Approximate routes are shown.', { exact: false })).toHaveCount(0);
  await expect(page.locator('.gis-endpoint')).toHaveCount(4);
  await openResource(page, beta);
  await expect(page.locator('.gis-endpoint')).toHaveCount(0);

  const formerScope = requestedWest();
  await openResource(page, alpha);
  await formerScope;
  await choosePipeline(page).selectOption(westPipeline.pipelineId);
  await expect(routeMap(page)).toHaveCount(0);
  // Hold the independent facility response to deterministically exercise the
  // simultaneous empty-pipeline and facility-loading status messages.
  let releaseFacilities!: () => void;
  const facilityDelay = new Promise<void>(resolve => { releaseFacilities = resolve; });
  let finishFacilities!: () => void;
  const facilitiesSettled = new Promise<void>(resolve => { finishFacilities = resolve; });
  await page.route('**' + api + '/network/assets?*', async route => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    if (scope !== beta) return route.fallback();
    await facilityDelay;
    try {
      await route.fulfill({ json: { ...context(beta), items: [], nextAfterId: null } });
    } catch {
      // The request can be aborted when the test or scope ends.
    } finally {
      finishFacilities();
    }
  });
  const emptyStatus = page.getByRole('status').filter({ hasText: /^No pipelines for this operating scope\.$/ });
  const facilityLoading = page.getByRole('status').filter({ hasText: /^Loading map facilities…$/ });
  try {
    await openResource(page, beta);
    releases[1]();
    await completions[1];
    await expect(emptyStatus).toBeVisible();
    await expect(facilityLoading).toBeVisible();
    await expect(choosePipeline(page)).toHaveCount(0);
    await expect(routeMap(page)).toHaveCount(0);
    await expect(page.getByText('Stale reach')).toHaveCount(0);
  } finally {
    releaseFacilities();
  }
  await facilitiesSettled;
  await expect(facilityLoading).toHaveCount(0);
  await expect(emptyStatus).toBeVisible();
  await expect(page.locator('.gis-facility, .gis-route-label, .gis-endpoint')).toHaveCount(0);
  await expect(page.getByText('Stale reach')).toHaveCount(0);
});

test('shows recoverable map read failures and distinguishes insufficient geometry', async ({ page }) => {
  await page.route('**' + api + '/network/pipelines?*', (route) =>
    route.fulfill({ json: { ...context(alpha), items: [westPipeline], nextAfterId: null } }));
  let attempts = 0;
  await page.route('**' + api + '/network/pipelines/*/geometry?*', async (route) => {
    expect(new URL(route.request().url()).pathname).toBe(api + '/network/pipelines/' + westPipeline.pipelineId + '/geometry');
    attempts++;
    if (attempts === 1) await route.fulfill({ status: 403 });
    else if (attempts === 2) await route.fulfill({ status: 503 });
    else if (attempts === 3) await route.fulfill({ json: routeGeometry(alpha, eastPipeline, []) });
    else await route.fulfill({ json: routeGeometry(alpha, westPipeline, [mapSegment('3', 'Recorded point', [2])]) });
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  await expect(choosePipeline(page)).toHaveValue(westPipeline.pipelineId);
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('alert')).toHaveText('Workspace data could not be loaded.');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => attempts).toBe(3);
  await expect(page.getByRole('alert')).toHaveText('Workspace data could not be loaded.');
  await page.getByRole('button', { name: 'Retry' }).click();
  await page.getByText('Route details', { exact: true }).click();
  await expect(page.getByRole('region', { name: 'Pipeline route map' }).getByRole('status')).toHaveText('No drawable route for this pipeline.');
  await expect(routeMap(page)).toHaveCount(0);
});

function elevationSegment(segmentId: string, label: string, pairs: [number | null, number | null][]) {
  return {
    segmentId, code: 'SEG_' + segmentId, label, startChainageKm: 0, endChainageKm: 30,
    points: pairs.map(([chainageKm, elevationM], index) => ({
      sequence: index + 1, latitudeDeg: 34, longitudeDeg: 2 + 0.01 * index, chainageKm, elevationM,
    })),
  };
}

const elevationPlot = (page: Page) => page.getByRole('img', { name: 'Elevation (m) · Chainage (km)' });

test('shares one pipeline with Map and bridges only bounded sample gaps in the elevation curve', async ({ page }) => {
  let pipelineReads = 0;
  let geometryReads = 0;
  await page.route('**' + api + '/network/pipelines?*', (route) => {
    pipelineReads++;
    return route.fulfill({ json: { ...context(alpha), items: [westPipeline, eastPipeline], nextAfterId: null } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', (route) => {
    geometryReads++;
    const url = new URL(route.request().url());
    expect(url.searchParams.get('scopeId')).toBe(alpha);
    if (url.pathname.endsWith('/' + westPipeline.pipelineId + '/geometry')) {
      return route.fulfill({ json: routeGeometry(alpha, westPipeline, [mapSegment('9', 'West route', [2, 3])]) });
    }
    expect(url.pathname).toBe(api + '/network/pipelines/' + eastPipeline.pipelineId + '/geometry');
    return route.fulfill({ json: {
      ...routeGeometry(alpha, eastPipeline, [
        elevationSegment('21', 'West elevation reach', [
          [1, -10], [3, 0], [5, null], [7, 0], [null, 5], [11, 0], [10, -5], [13, -5],
        ]),
        elevationSegment('22', 'Unsurveyed elevation reach', []),
        elevationSegment('23', 'East elevation reach', [[17, 0], [21, 10]]),
      ]),
      elevationReference: 'Synthetic vertical reference',
    } });
  });

  await signIn(page, '/network?view=elevation');
  await openResource(page, alpha);
  await expect(choosePipeline(page)).toHaveValue('');
  await choosePipeline(page).selectOption(eastPipeline.pipelineId);
  const profile = page.getByRole('region', { name: 'Longitudinal elevation profile' });
  await expect(elevationPlot(page)).toBeVisible();
  await expect(profile.getByText('Elevation (m)', { exact: true })).toBeVisible();
  await expect(profile.getByText('Chainage (km)', { exact: true })).toBeVisible();
  await expect(profile.getByText('Synthetic vertical reference')).toBeVisible();
  await expect(profile.getByRole('listitem')).toHaveCount(0);
  await profile.locator('summary').click();
  await expect(profile.getByRole('status')).toHaveText('Partial elevation coverage.');
  await expect(profile.getByRole('listitem')).toHaveText([
    'West elevation reach6/8 usable samples',
    'Unsurveyed elevation reach0/0 usable samples · No usable samples',
    'East elevation reach2/2 usable samples',
  ]);

  // A null elevation and a missing PK are bracketed. Reversal and the unsurveyed reach remain separate.
  await expect.poll(() => elevationPlot(page).evaluate((element: HTMLCanvasElement) => {
    const canvas = element.getContext('2d')!;
    return [1.5, 2, 5, 9, 15, 19].map(km => {
      const pixels = canvas.getImageData(Math.round(element.width * (km - 1) / 20), 0, 1, element.height).data;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 50) return pixels[i] > pixels[i + 1] ? 'bridge' : 'curve';
      }
      return 'empty';
    });
  })).toEqual(['curve', 'curve', 'bridge', 'bridge', 'empty', 'curve']);
  await elevationPlot(page).press('ArrowRight');
  await expect(profile.locator('output')).toContainText('Recorded · 1 km · -10 m');

  await page.locator('#workspace').getByRole('link', { name: 'Map', exact: true }).click();
  await expect(page.getByText('Approximate routes are shown.', { exact: false })).toHaveCount(0);
  await expect(page.locator('.gis-endpoint')).not.toHaveCount(0);
  await expect(routeMap(page)).toHaveCount(0);
  await expect(choosePipeline(page)).toHaveValue(eastPipeline.pipelineId);
  await page.getByRole('link', { name: 'Elevation profile', exact: true }).click();
  await expect(elevationPlot(page)).toBeVisible();
  await expect(choosePipeline(page)).toHaveValue(eastPipeline.pipelineId);
  expect([pipelineReads, geometryReads]).toEqual([1, 2]);
});

test('clears elevation on pipeline and scope changes and distinguishes insufficient data', async ({ page }) => {
  await page.route('**' + api + '/network/pipelines?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: scope === alpha ? [westPipeline, eastPipeline] : [], nextAfterId: null } });
  });
  let entered!: () => void;
  let release!: () => void;
  let finished!: () => void;
  const requested = new Promise<void>((resolve) => { entered = resolve; });
  const delay = new Promise<void>((resolve) => { release = resolve; });
  const settled = new Promise<void>((resolve) => { finished = resolve; });
  let westReads = 0;
  await page.route('**' + api + '/network/pipelines/*/geometry?*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2);
    if (id === eastPipeline.pipelineId) {
      await route.fulfill({ json: routeGeometry(alpha, eastPipeline, [
        elevationSegment('11', 'Missing samples', [[null, 12], [5, null]]),
      ]) });
      return;
    }
    const payload = routeGeometry(alpha, westPipeline, [elevationSegment('12', 'West isolated sample', [[4, 0]])]);
    if (++westReads === 1) {
      await route.fulfill({ json: payload });
      return;
    }
    entered();
    await delay;
    try {
      await route.fulfill({ json: payload });
    } catch {
      // A switch can abort this request before the intercepted response is sent.
    } finally {
      finished();
    }
  });

  await signIn(page, '/network?view=elevation');
  await openResource(page, alpha);
  await choosePipeline(page).selectOption(westPipeline.pipelineId);
  await expect(page.getByText('Insufficient samples for a curve')).toBeVisible();
  await expect(elevationPlot(page)).toHaveCount(0);
  await page.locator('.profile-details summary').click();
  await expect(page.getByText('Unspecified elevation reference')).toBeVisible();
  await expect(page.getByRole('listitem')).toContainText('Isolated samples');
  await choosePipeline(page).selectOption(eastPipeline.pipelineId);
  await expect(page.getByRole('status')).toHaveText('No points with recorded chainage and elevation.');
  await expect(elevationPlot(page)).toHaveCount(0);
  await expect(page.getByText('West isolated sample')).toHaveCount(0);

  await choosePipeline(page).selectOption(westPipeline.pipelineId);
  await expect(page.getByText('Insufficient samples for a curve')).toBeVisible();
  await expect(elevationPlot(page)).toHaveCount(0);
  expect(westReads).toBe(1);
  await openResource(page, beta);
  await expect(elevationPlot(page)).toHaveCount(0);
  await openResource(page, alpha);
  await requested;
  await openResource(page, beta);
  release();
  await settled;
  await expect(page.getByRole('status').filter({ hasText: /^No pipelines for this operating scope\.$/ })).toBeVisible();
  await expect(elevationPlot(page)).toHaveCount(0);
  await expect(page.getByText('West isolated sample')).toHaveCount(0);
});

test('loads system elevation in bounded pages and opens independent pipeline charts', async ({ page }) => {
  const pipelines = Array.from({ length: 51 }, (_, index) => mapPipeline(String(100 + index), 'System line ' + (index + 1)));
  const geometryReads: string[] = [];
  const listReads: Array<string | null> = [];
  const unexpected: string[] = [];
  let active = 0;
  let peak = 0;
  let decodedBytes = 0;
  let firstUsableMs: number | undefined;
  const networkPath = api + '/network/';
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/\/(assets|graph)(?:\/|$)/.test(path) && path.startsWith(networkPath)) unexpected.push(path);
    if (/natural-earth|basemap|satellite/.test(path)) unexpected.push(path);
  });
  await page.route('**' + networkPath + 'pipelines?*', route => {
    const after = new URL(route.request().url()).searchParams.get('afterId');
    listReads.push(after);
    return route.fulfill({ json: { ...context(alpha), items: after ? pipelines.slice(50) : pipelines.slice(0, 50),
      nextAfterId: after ? null : '149' } });
  });
  await page.route('**' + networkPath + 'pipelines/*/geometry?*', async route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    const pipeline = pipelines.find(item => item.pipelineId === id)!;
    geometryReads.push(id);
    peak = Math.max(peak, ++active);
    const dense = Number(id) <= 102;
    const segment = elevationSegment('1', 'Recorded segment', dense ? [[0, -2], [7, 0]] : []);
    if (dense) segment.points = Array.from({ length: 7_500 }, (_, index) => ({
      sequence: index + 1, latitudeDeg: 34, longitudeDeg: 2, chainageKm: index / 1000, elevationM: index / 750 - 10,
    }));
    const body = JSON.stringify({ ...routeGeometry(alpha, pipeline, [segment]),
      elevationReference: dense ? 'Fixture datum ' + id : null });
    decodedBytes += Buffer.byteLength(body);
    try {
      await route.fulfill({ body, contentType: 'application/json' });
    } finally {
      active--;
    }
  });

  await signIn(page, '/network?view=elevation');
  const start = Date.now();
  await openResource(page, alpha);
  const profiles = page.getByRole('region', { name: 'System profiles', exact: true });
  await expect(profiles.getByRole('img').first()).toBeVisible();
  firstUsableMs = Date.now() - start;
  const next = page.getByRole('button', { name: 'Next pipelines' });
  await expect(next).toBeEnabled();
  const settledMs = Date.now() - start;
  await expect(profiles.getByText('Discovered routes (list incomplete)')).toBeVisible();
  await expect(profiles.getByText('Loaded 50', { exact: true })).toBeVisible();
  await expect(profiles.getByRole('img')).toHaveCount(2);
  await expect(profiles.getByText('Fixture datum 100')).toBeVisible();
  await expect(profiles.getByText('Fixture datum 101')).toBeVisible();
  await expect(profiles.getByText('Fixture datum 102')).toHaveCount(0);
  const nextCharts = profiles.getByRole('button', { name: 'Next charts' });
  await nextCharts.focus();
  await nextCharts.press('Enter');
  await expect(profiles.getByText('Fixture datum 102')).toBeVisible();
  await expect(profiles.getByRole('img')).toHaveCount(1);
  expect(listReads).toEqual([null]);
  await next.click();
  await expect(profiles.getByRole('heading', { name: 'System line 51' })).toBeVisible();
  await expect(profiles.getByText('Eligible pipelines 51')).toBeVisible();
  await profiles.getByRole('button', { name: 'Pipeline profile · System line 51' }).click();
  await expect(profiles).toHaveCount(0);
  await expect(choosePipeline(page)).toHaveValue('150');
  expect(listReads).toEqual([null, '149']);
  expect(new Set(geometryReads).size).toBe(51);
  expect(geometryReads).toHaveLength(51);
  expect(peak).toBeLessThanOrEqual(4);
  expect(unexpected).toEqual([]);
  console.log('R07.5.3 controlled system profiles ' + JSON.stringify({
    firstUsableMs, settledMs, decodedBytes, lists: listReads.length, geometry: geometryReads.length, peak,
  }));
});

test('isolates failed system profile reads and requires new discovery after denial', async ({ page }) => {
  let lists = 0;
  let west = 0;
  let east = 0;
  await page.route('**' + api + '/network/pipelines?*', route => {
    lists++;
    return route.fulfill({ json: { ...context(alpha), items: [westPipeline, eastPipeline], nextAfterId: null } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2);
    if (id === westPipeline.pipelineId) {
      west++;
      return route.fulfill({ json: routeGeometry(alpha, westPipeline, [
        elevationSegment('21', 'West extent', [[0, -5], [7, 0]]),
      ]) });
    }
    east++;
    if (east === 2) return route.fulfill({ status: 403, json: {} });
    return route.fulfill({ json: routeGeometry(east === 1 ? beta : alpha, westPipeline, []) });
  });
  await signIn(page, '/network?view=elevation');
  await openResource(page, alpha);
  const profiles = page.getByRole('region', { name: 'System profiles', exact: true });
  await expect(profiles.getByRole('heading', { name: 'West pipeline' })).toBeVisible();
  await expect(profiles.getByRole('heading', { name: 'East pipeline' })).toHaveCount(0);
  await profiles.getByRole('button', { name: 'Retry' }).click();
  await expect(profiles).toHaveCount(0);
  expect([lists, west, east]).toEqual([1, 1, 2]);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(profiles.getByRole('heading', { name: 'West pipeline' })).toBeVisible();
  await expect(profiles.getByRole('alert')).toBeVisible();
  expect([lists, west, east]).toEqual([2, 2, 3]);
});

test('renders referenced GIS with local layers, geographic fit and independent basemap retry', async ({ page }) => {
  const external: string[] = [];
  await page.route(/^https?:\/\//, async (route) => {
    if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4174') {
      external.push(route.request().url());
      await route.abort();
    } else await route.fallback();
  });
  let available = false;
  await page.route('**/maps/natural-earth/countries.geojson', async (route) => {
    expect(route.request().headers().authorization).toBeUndefined();
    if (available) await route.continue();
    else await route.fulfill({ status: 503 });
  });
  await page.route('**' + api + '/network/pipelines?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: scope === alpha ? [westPipeline] : [], nextAfterId: null } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', (route) => route.fulfill({ json: {
    ...routeGeometry(alpha, westPipeline, [
      mapSegment('1', 'First route reach', [2.7, 2.9]),
      mapSegment('2', 'Unsampled reach', []),
      mapSegment('3', 'Second route reach', [3.15, 3.4]),
    ].map(segment => ({ ...segment, points: segment.points.map(point => ({ ...point, latitudeDeg: 36.765 })) }))), horizontalReference: 'EPSG:4326',
  } }));
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  const endpoints = map.locator('.gis-endpoint');
  await expect(endpoints).toHaveCount(2);
  await expect(page.getByRole('alert')).toContainText('Basemap unavailable');
  const spread = async () => {
    const a = await endpoints.first().boundingBox();
    const b = await endpoints.last().boundingBox();
    return b!.x - a!.x;
  };
  const fitted = await spread();
  expect(fitted).toBeGreaterThan(100);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(spread).toBeLessThan(fitted * 0.6);
  await page.getByRole('button', { name: 'Fit to selected route' }).click();
  await expect.poll(spread).toBeGreaterThan(fitted * 0.95);
  available = true;
  const requests = ['countries', 'places'].map(name => page.waitForResponse(r =>
    r.url().endsWith('/' + name + '.geojson') && r.ok()));
  await page.getByRole('button', { name: 'Retry map' }).click();
  await Promise.all(requests);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('Natural Earth · Generalized basemap')).toBeVisible();
  const city = map.getByText('Algiers', { exact: true });
  await expect(city).toBeVisible();
  const left = (await endpoints.first().boundingBox())!;
  const right = (await endpoints.last().boundingBox())!;
  const label = (await city.boundingBox())!;
  // Algiers is at longitude 3.0486, nearly midway through the 2.7–3.4 degree range.
  expect((label.x + label.width / 2 - left.x - left.width / 2) / (right.x - left.x)).toBeCloseTo(0.498, 2);
  await map.scrollIntoViewIfNeeded();
  const viewport = (await map.boundingBox())!;
  await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
  await page.mouse.down();
  await page.mouse.move(viewport.x + viewport.width / 2 + 65, viewport.y + viewport.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await endpoints.first().boundingBox())!.x).toBeGreaterThan(left.x + 25);
  await page.setViewportSize({ width: 850, height: 700 });
  await page.getByRole('button', { name: 'Fit to selected route' }).click();
  // The map may sit below the viewport after the coverage panel wraps.
  // Scroll the map itself, not an endpoint, then prove the geographic fit.
  await map.scrollIntoViewIfNeeded();
  await expect.poll(async () => {
    const frame = await map.boundingBox();
    const markers = await Promise.all([endpoints.first().boundingBox(), endpoints.last().boundingBox()]);
    if (!frame) return false;
    return markers.every(marker => marker !== null &&
      marker.x >= frame.x && marker.y >= frame.y &&
      marker.x + marker.width <= frame.x + frame.width &&
      marker.y + marker.height <= frame.y + frame.height);
  }).toBe(true);
  await expect(endpoints.first()).toBeInViewport();
  await expect(endpoints.last()).toBeInViewport();
  expect(external).toEqual([]);
  await openResource(page, beta);
  await expect(map).toHaveCount(0);
});

test('reports geographic rendering failure without a local plot and rejects a known unsupported reference', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value(this: HTMLCanvasElement, type: string, options?: unknown) {
        return type.startsWith('webgl') ? null : Reflect.apply(original, this, [type, options]);
      },
    });
  });
  await page.route('**' + api + '/network/pipelines?*', (route) =>
    route.fulfill({ json: { ...context(alpha), items: [westPipeline, eastPipeline], nextAfterId: null } }));
  await page.route('**' + api + '/network/pipelines/*/geometry?*', (route) => {
    const selected = route.request().url().includes('/' + westPipeline.pipelineId + '/');
    return route.fulfill({ json: {
      ...routeGeometry(alpha, selected ? westPipeline : eastPipeline, [mapSegment('1', 'Route', [2, 3])]),
      horizontalReference: selected ? null : 'EPSG:3857',
    } });
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  await choosePipeline(page).selectOption(westPipeline.pipelineId);
  await expect(routeMap(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Geographic rendering unavailable');
  await page.getByRole('button', { name: 'Retry map' }).click();
  await expect(page.getByRole('alert')).toContainText('Geographic rendering unavailable');
  await expect(routeMap(page)).toHaveCount(0);
  await choosePipeline(page).selectOption(eastPipeline.pipelineId);
  await page.getByText('Route details', { exact: true }).click();
  await expect(page.getByRole('region', { name: 'Pipeline route map' }).getByRole('status')).toContainText('This reference or route extent cannot be displayed');
  await expect(page.getByText('Approximate routes are shown.', { exact: false })).toHaveCount(0);
  await expect(routeMap(page)).toHaveCount(0);
});

test('fits the system and selects a route from the geographic layer or keyboard', async ({ page }) => {
  const requested: string[] = [];
  await page.route('**' + api + '/auth/logout', (route) => route.fulfill({ status: 204 }));
  await page.route('**' + api + '/network/pipelines?*', (route) =>
    route.fulfill({ json: { ...context(alpha), items: [westPipeline, eastPipeline], nextAfterId: null } }));
  await page.route('**' + api + '/network/pipelines/*/geometry?*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    requested.push(id);
    const west = id === westPipeline.pipelineId;
    const segment = mapSegment('1', west ? 'West reach' : 'East reach', west ? [2, 2.1] : [2.3, 2.4]);
    const base = routeGeometry(alpha, west ? westPipeline : eastPipeline, [{
      ...segment, points: segment.points.map((point) => ({ ...point, elevationM: 150 })),
    }]);
    return route.fulfill({ json: { ...base, horizontalReference: west ? 'EPSG:4326' : null } });
  });
  await page.route('**' + workspaceNetwork + '/pipelines/*/geometry*', route => {
    expect(new URL(route.request().url()).search).toBe('?language=en');
    return route.fulfill({ json: resourceGeometry(alpha, eastPipeline, [mapSegment('1', 'East reach', [2.3, 2.4])]) });
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(map.locator('.gis-endpoint')).toHaveCount(4);
  await page.getByRole('button', { name: 'Fit to system' }).click();

  await map.scrollIntoViewIfNeeded();
  const ends = map.locator(`.gis-endpoint[data-pipeline-id="${eastPipeline.pipelineId}"]`);
  const [start, end] = await Promise.all([ends.nth(0).boundingBox(), ends.nth(1).boundingBox()]);
  expect(start).not.toBeNull();
  expect(end).not.toBeNull();
  const canvas = map.locator('.maplibregl-canvas');
  const frame = (await canvas.boundingBox())!;
  const measureWidth = async (rgb: number[]) => {
    const png = await canvas.screenshot({ scale: 'css', style: '.gis-place, .gis-route-label, .gis-endpoint, .gis-facility, .maplibregl-control-container { visibility: hidden !important; }' });
    return page.evaluate(async ({ data, rgb, x, y }) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const buffer = document.createElement('canvas'); buffer.width = image.width; buffer.height = image.height;
      const ctx = buffer.getContext('2d')!; ctx.drawImage(image, 0, 0); image.close();
      const bytes = ctx.getImageData(0, 0, buffer.width, buffer.height).data;
      let sum = 0;
      for (let dx = -6; dx <= 6; dx++) {
        const offset = (Math.round(y - 7) * buffer.width + Math.round(x) + dx) * 4;
        const bg = Array.from(bytes.slice(offset, offset + 3));
        const delta = rgb.map((v, i) => v - bg[i]);
        const norm = delta.reduce((n, v) => n + v * v, 0);
        if (norm < 1000) continue;
        for (let dy = -5; dy <= 5; dy++) {
          const i = ((Math.round(y) + dy) * buffer.width + Math.round(x) + dx) * 4;
          sum += Math.max(0, Math.min(1, delta.reduce((n, v, c) => n + v * (bytes[i + c] - bg[c]), 0) / norm));
        }
      }
      return sum / 13;
    }, { data: png.toString('base64'), rgb,
      x: (start!.x + end!.x + start!.width) / 2 - frame.x, y: start!.y + start!.height / 2 - frame.y });
  };
  await expect.poll(async () => { const width = await measureWidth([18, 94, 78]); return width >= 1.4 && width <= 2.6; }).toBe(true);
  await canvas.click({ position: {
    x: (start!.x + end!.x + start!.width) / 2 - frame.x,
    y: start!.y + start!.height / 2 - frame.y,
  } });
  await expect(choosePipeline(page)).toHaveValue(eastPipeline.pipelineId);
  await expect(ends.first()).toHaveClass(/gis-endpoint-selected/);
  await expect.poll(async () => { const width = await measureWidth([6, 61, 48]); return width >= 2.4 && width <= 3.6; }).toBe(true);

  // A thin route must still be selectable near the stroke, without treating
  // more distant space or a hidden pipeline as an interaction target.
  await choosePipeline(page).selectOption(westPipeline.pipelineId);
  await expect(map.locator(`.gis-endpoint[data-pipeline-id="${westPipeline.pipelineId}"]`).first()).toHaveClass(/gis-endpoint-selected/);
  const routeCenter = async () => {
    const [a, b, bounds] = await Promise.all([ends.first().boundingBox(), ends.last().boundingBox(), canvas.boundingBox()]);
    if (!a || !b || !bounds) throw new Error('Missing route or canvas bounds');
    return { x: (a.x + a.width / 2 + b.x + b.width / 2) / 2 - bounds.x,
      y: (a.y + a.height / 2 + b.y + b.height / 2) / 2 - bounds.y };
  };
  const center = await routeCenter();
  await canvas.click({ position: { x: center.x, y: center.y + 12 } });
  await expect(choosePipeline(page)).toHaveValue(westPipeline.pipelineId);
  // The scoped settings are siblings of the geographic canvas region,
  // inside the System route map panel, not descendants of the map host.
  const systemMap = page.getByRole('region', { name: 'System route map', exact: true });
  const settings = systemMap.getByText('Map settings', { exact: true });
  await settings.click();
  const routes = systemMap.getByRole('checkbox', { name: 'Pipeline routes', exact: true });
  await expect(routes).toBeChecked();
  const visibleCenter = await routeCenter();
  await routes.uncheck();
  await expect(routes).not.toBeChecked();
  await expect(map).toHaveAttribute('data-hidden-layers', /\bpipelines\b/);
  await expect(ends.first()).toBeHidden();
  await canvas.click({ position: visibleCenter });
  await expect(choosePipeline(page)).toHaveValue(westPipeline.pipelineId);
  await routes.check();
  await expect(routes).toBeChecked();
  await expect(map).not.toHaveAttribute('data-hidden-layers', /\bpipelines\b/);
  await expect(ends.first()).toBeVisible();
  await expect(map.locator(`.gis-endpoint[data-pipeline-id="${westPipeline.pipelineId}"]`).first()).toHaveClass(/gis-endpoint-selected/);
  await settings.click();
  const restoredCenter = await routeCenter();
  await canvas.click({ position: { x: restoredCenter.x, y: restoredCenter.y + 4 } });
  await expect(choosePipeline(page)).toHaveValue(eastPipeline.pipelineId);
  await expect(ends.first()).toHaveClass(/gis-endpoint-selected/);
  await page.getByRole('link', { name: 'Elevation profile', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Longitudinal elevation profile' })).toContainText('East reach');
  await expect(choosePipeline(page)).toHaveValue(eastPipeline.pipelineId);
  await choosePipeline(page).press('Home');
  await expect(choosePipeline(page)).toHaveValue(westPipeline.pipelineId);

  await page.locator('#workspace').getByRole('link', { name: 'Map', exact: true }).click();
  await expect(map.locator('.gis-endpoint')).toHaveCount(4);
  expect(requested.sort()).toEqual([westPipeline.pipelineId, eastPipeline.pipelineId].sort());
  await choosePipeline(page).selectOption(eastPipeline.pipelineId);
  const information = page.getByRole('link', { name: 'Pipeline information' });
  await expect(information).toHaveAttribute('href', '/network/pipelines/' + eastPipeline.pipelineId);
  await information.focus();
  await information.press('Enter');
  await expect(page.getByRole('heading', { name: 'East pipeline', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Summary', exact: true }).getByRole('heading', { name: eastPipeline.code + ' · ' + eastPipeline.label, exact: true })).toHaveCount(0);
  await expect(page.locator('.pipeline-information .engineering-evidence')).toHaveCount(0);
  await page.goBack();
  await expect(choosePipeline(page)).toHaveValue(eastPipeline.pipelineId);
  await information.click();
  await expect(page.locator('.pipeline-workspace > .network-views')).toHaveCount(0);
  await page.goBack();
  const systemTabs = page.locator('.pipeline-system-workspace .asset-tabs');
  await expect(page.locator('.pipeline-system-workspace .network-views')).toHaveCount(0);
  await systemTabs.getByRole('link', { name: 'Elevation profile', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Longitudinal elevation profile' })).toContainText('East reach');
  await page.locator('#workspace').getByRole('link', { name: 'Map', exact: true }).click();
  await expect(choosePipeline(page)).toHaveValue(eastPipeline.pipelineId);
  await information.click();
  await expect(page.getByRole('link', { name: 'Back to system map', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(choosePipeline(page)).toHaveValue(eastPipeline.pipelineId);
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(map).toHaveCount(0);
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  await expect(map.locator('.gis-endpoint')).toHaveCount(4);
  await expect(choosePipeline(page)).toHaveValue('');
});

test('loads all system pages and bounds concurrent reads and rendered points with visible partial results', async ({ page }) => {
  const pipelines = Array.from({ length: 53 }, (_, index) => mapPipeline(String(index + 1), 'Route ' + (index + 1)));
  const cursors: (string | null)[] = [];
  const requested: string[] = [];
  let inFlight = 0;
  let peak = 0;
  let releaseFirstGroup!: () => void;
  const firstGroup = new Promise<void>(resolve => { releaseFirstGroup = resolve; });

  await page.route('**' + api + '/network/pipelines?*', (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('afterId');
    cursors.push(cursor);
    const items = cursor === '52' ? pipelines.slice(52) : cursor ? pipelines.slice(49, 52) : pipelines.slice(0, 50);
    return route.fulfill({ json: { ...context(alpha), items, nextAfterId: cursor === '52' ? null : items.at(-1)!.pipelineId } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    requested.push(id);
    inFlight++;
    peak = Math.max(peak, inFlight);
    try {
      if (requested.length <= 4) {
        if (requested.length === 4) releaseFirstGroup();
        await firstGroup;
      }
      if (id === '4') return await route.fulfill({ status: 503 });
      const points = Number(id) <= 3 ? Array.from({ length: 10_000 }, (_, index) => 2 + index * 0.00001) : [];
      const segment = mapSegment('1', 'Measured reach', points);
      const segments = points.length ? [{ ...segment, endChainageKm: 10_000 }] : [];
      return await route.fulfill({ json: {
        ...routeGeometry(alpha, pipelines[Number(id) - 1], segments), horizontalReference: 'EPSG:4326',
      } });
    } finally {
      inFlight--;
    }
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  await expect.poll(() => requested.length).toBe(53);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(map.locator('.gis-endpoint')).toHaveCount(4);
  await expect(map.locator('.gis-endpoint[data-pipeline-id="3"]')).toHaveCount(0);
  expect(cursors).toEqual([null, '50', '52']);
  expect(new Set(requested).size).toBe(53);
  expect(peak).toBe(4);
  await expect(page.getByText('Some pipelines are outside the map load', { exact: false })).toBeVisible();
  await expect(page.getByText('Showing 2 of 53 routes.')).toBeVisible();
  await page.getByText('Map details', { exact: true }).click();
  await expect(page.getByText('Point limit: 1', { exact: true })).toBeVisible();
  await expect(choosePipeline(page).getByRole('option', { name: 'Route 52' })).toBeAttached();
});

const mappedStation = { ...facility, location: { latitudeDeg: 34, longitudeDeg: 2.25 } };
const mappedTerminal = {
  assetId: 'facility:32', code: 'TERMINAL_32', label: 'Alpha terminal', facilityTypeCode: 'TERMINAL',
  location: { latitudeDeg: 34, longitudeDeg: 2.75 },
};

test('plots scoped facility markers and route labels and opens the existing inspector', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith('http://127.0.0.1:4174/')) external.push(request.url());
  });
  await page.route('**' + api + '/network/assets?*', (route) => {
    expect(route.request().headers().authorization).toBe('Bearer fixture-workspace-token');
    expect(new URL(route.request().url()).searchParams.get('scopeId')).toBe(alpha);
    return route.fulfill({ json: { ...context(alpha), nextAfterId: null, items: [
      mappedStation, mappedTerminal,
      { ...mappedTerminal, assetId: 'facility:33', label: 'Unlocated terminal', location: null },
      { ...mappedTerminal, assetId: 'facility:34', label: 'Unprojectable terminal', location: { latitudeDeg: 89, longitudeDeg: 2 } },
      { ...mappedTerminal, assetId: 'facility:35', label: 'Malformed terminal', location: { latitudeDeg: '34', longitudeDeg: 2 } },
    ] } });
  });
  await page.route('**' + workspaceNetwork + '/assets/*', (route) => {
    const url = new URL(route.request().url());
    expect(url.search).toBe('?language=en');
    expect(decodeURIComponent(url.pathname)).toBe(workspaceNetwork + '/assets/' + facility.assetId);
    return route.fulfill({ json: resourceAsset(mappedStation) });
  });
  await page.route('**' + api + '/network/pipelines?*', (route) =>
    route.fulfill({ json: { ...context(alpha), items: [westPipeline], nextAfterId: null } }));
  await page.route('**' + api + '/network/pipelines/*/geometry?*', (route) =>
    route.fulfill({ json: routeGeometry(alpha, westPipeline, [mapSegment('1', 'West reach', [2, 3])]) }));

  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  const station = map.getByRole('link', { name: 'Station: Alpha station' });
  const terminal = map.getByRole('link', { name: 'Terminal: Alpha terminal' });
  await expect(station).toBeVisible();
  await expect(terminal).toBeVisible();
  await expect(map.locator('.gis-facility')).toHaveCount(2);
  await expect(map.locator('.gis-route-label')).toHaveText(westPipeline.label);
  await page.getByText('Map settings', { exact: true }).click();
  await expect(page.getByRole('list', { name: 'Map legend' })).toContainText('Stations');
  await expect(map.locator('.gis-endpoint')).toHaveCount(2);
  const center = async (locator: ReturnType<Page['locator']>) => {
    const box = (await locator.boundingBox())!;
    return box.x + box.width / 2;
  };
  const left = await center(map.locator('.gis-endpoint').first());
  const right = await center(map.locator('.gis-endpoint').last());
  for (const [marker, fraction] of [[station, 0.25], [terminal, 0.75]] as const) {
    const position = await center(marker.locator('.gis-facility-symbol'));
    expect((position - left) / (right - left)).toBeCloseTo(fraction, 1);
  }

  await station.focus();
  await station.press('Enter');
  await expect(page.getByRole('heading', { name: 'Alpha station' })).toBeVisible();
  expect(external).toEqual([]);
});

test('continues facility-only paging, retries independently and clears markers on denial', async ({ page }) => {
  let scopeAttempts = 0;
  const cursors: Array<string | null> = [];
  await page.route('**' + api + '/network/pipelines?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: [], nextAfterId: null } });
  });
  await page.route('**' + api + '/network/assets?*', (route) => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get('afterId');
    const scope = url.searchParams.get('scopeId')!;
    if (scope === beta) return route.fulfill({ status: 403 });
    cursors.push(cursor);
    if (!cursor) return route.fulfill({ json: { ...context(alpha), items: [mappedStation], nextAfterId: '31' } });
    if (++scopeAttempts === 1) return route.fulfill({ status: 503 });
    if (cursor === '32') return route.fulfill({ json: { ...context(alpha), items: [], nextAfterId: null } });
    return route.fulfill({ json: { ...context(alpha), items: [mappedStation, mappedTerminal], nextAfterId: '32' } });
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const map = page.getByRole('region', { name: 'Geographic facility map' });
  await expect(map.getByRole('link', { name: 'Station: Alpha station' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveText('Map facilities could not be loaded.');
  await page.getByRole('button', { name: 'Retry facilities' }).click();
  await expect(map.locator('.gis-facility')).toHaveCount(2);
  await expect.poll(() => cursors).toEqual([null, '31', '31', '32']);
  await expect(page.getByText('Some facilities are outside the map load.', { exact: false })).toHaveCount(0);
  await openResource(page, beta);
  await expect(page.getByRole('alert')).toHaveText('Map facilities are unavailable to your account.');
  await expect(map).toHaveCount(0);
});

test('discards facility continuations after scope changes and sign-out', async ({ page }) => {
  const held: Array<() => void> = [];
  const completed: Promise<void>[] = [];
  const finished = (gate: Promise<void>, done: () => void) => gate.finally(done);
  await page.route('**' + api + '/auth/logout', (route) => route.fulfill({ status: 204 }));
  await page.route('**' + api + '/network/pipelines?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: [], nextAfterId: null } });
  });
  await page.route('**' + api + '/network/assets?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('scopeId') === beta) return route.fulfill({ json: { ...context(beta), items: [], nextAfterId: null } });
    if (!params.get('afterId')) return route.fulfill({ json: { ...context(alpha), items: [mappedStation], nextAfterId: '31' } });
    let done!: () => void;
    completed.push(new Promise<void>((resolve) => { done = resolve; }));
    await finished((async () => {
      await new Promise<void>((resolve) => held.push(resolve));
      try {
        await route.fulfill({ json: { ...context(alpha), items: [mappedTerminal], nextAfterId: null } });
      } catch {
        // Changing the read context can abort the pending request.
      }
    })(), done);
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  await expect.poll(() => held.length).toBe(1);
  await expect(page.getByRole('link', { name: 'Station: Alpha station' })).toBeVisible();
  await openResource(page, beta);
  held[0]();
  await completed[0];
  await expect(page.locator('.gis-facility')).toHaveCount(0);
  await openResource(page, alpha);
  await expect.poll(() => held.length).toBe(2);
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  held[1]();
  await completed[1];
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('.gis-facility')).toHaveCount(0);
});

test('searches loaded authorized pipelines and keeps the selection across filtering and continuation', async ({ page }) => {
  const north = { ...mapPipeline('9223372036854775806', 'North pipeline'), code: 'NORTH_EXTRA' };
  const cursorReads: Array<string | null> = [];
  const geometries = new Set<string>();
  await page.route('**' + api + '/network/pipelines?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const scope = params.get('scopeId');
    expect(params.has('q')).toBe(false);
    if (scope === beta) return route.fulfill({ json: { ...context(beta), items: [], nextAfterId: null } });
    expect(scope).toBe(alpha);
    const after = params.get('afterId');
    cursorReads.push(after);
    const mid = mapPipeline('92', 'Central pipeline');
    const [item, cursor] = !after ? [westPipeline, westPipeline.pipelineId]
      : after === westPipeline.pipelineId ? [mid, mid.pipelineId] : [north, null];
    return route.fulfill({ json: { ...context(alpha), items: [item], nextAfterId: cursor } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('scopeId')).toBe(alpha);
    const id = url.pathname.split('/').at(-2)!;
    geometries.add(id);
    const item = id === westPipeline.pipelineId ? westPipeline
      : id === north.pipelineId ? north : mapPipeline('92', 'Central pipeline');
    const segment = id === north.pipelineId ? mapSegment('2', 'Northern reach', [2.8, 3.1])
      : mapSegment('1', 'Existing reach', [2, 2.2]);
    return route.fulfill({ json: { ...routeGeometry(alpha, item, [segment]), horizontalReference: 'EPSG:4326' } });
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const search = page.getByRole('searchbox', { name: 'Search pipelines' });
  const select = choosePipeline(page);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(map.locator('.gis-endpoint')).toHaveCount(6);
  await search.fill(' wEsT ');
  await expect(select.getByRole('option', { name: westPipeline.label })).toHaveCount(1);
  await expect(select.getByRole('option', { name: 'Central pipeline' })).toHaveCount(0);
  await select.selectOption(westPipeline.pipelineId);
  await search.fill(' north_extra ');
  await expect(select).toHaveValue(westPipeline.pipelineId);
  await expect(select.locator('optgroup')).toHaveAttribute('label', 'Current selection');
  await expect(select.getByRole('option', { name: north.label })).toHaveCount(1);
  await expect(search).toHaveValue(' north_extra ');
  await expect(page.getByText('No matching loaded pipelines.')).toHaveCount(0);
  await expect(page.getByText('Search covers loaded pipelines.', { exact: false })).toHaveCount(0);
  await select.selectOption(north.pipelineId);
  await expect(map.locator('.gis-route-label').filter({ hasText: north.label })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fit to selected route' })).toBeEnabled();
  expect(cursorReads).toEqual([null, westPipeline.pipelineId, '92']);
  expect(geometries.size).toBe(3);
  await openResource(page, beta);
  await expect(map).toHaveCount(0);
  await expect(search).toHaveCount(0);
});

test('toggles live map layers without moving the map and fits visible targets with a metric scale', async ({ page }) => {
  await page.route('**' + api + '/network/assets?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), nextAfterId: null, items: [
      { ...mappedStation, label: 'Scope station', location: { latitudeDeg: 34, longitudeDeg: 2.9 } },
    ] } });
  });
  await page.route('**' + api + '/network/pipelines?*', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: scope === alpha ? [westPipeline] : [], nextAfterId: null } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', (route) =>
    route.fulfill({ json: { ...routeGeometry(alpha, westPipeline, [mapSegment('1', 'West reach', [2, 2.1])]),
      horizontalReference: 'EPSG:4326' } }));
  await page.setViewportSize({ width: 940, height: 720 });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  const station = map.getByRole('link', { name: 'Station: Scope station' });
  const endpoints = map.locator('.gis-endpoint');
  const scale = map.getByRole('group', { name: 'Map scale' });
  await page.getByText('Map settings', { exact: true }).click();
  const layer = page.getByRole('group', { name: 'Map layers' });
  const fitSystem = page.getByRole('button', { name: 'Fit to system' });
  const fitSelected = page.getByRole('button', { name: 'Fit to selected route' });
  await expect(station).toBeVisible();
  await expect(scale).toHaveText(/\d+\s*(?:km|m)$/);
  const before = await scale.textContent();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(scale).not.toHaveText(before!);
  await fitSystem.click();
  const spread = async () => (await endpoints.last().boundingBox())!.x - (await endpoints.first().boundingBox())!.x;
  const overview = await spread();
  await fitSelected.click();
  await expect.poll(spread).toBeGreaterThan(overview * 2);
  await fitSystem.click();
  await expect.poll(spread).toBeCloseTo(overview, 0);

  const labels = layer.getByRole('checkbox', { name: 'Map labels' });
  await labels.focus();
  await labels.press('Space');
  await expect(labels).not.toBeChecked();
  await expect(map.locator('.gis-route-label')).toBeHidden();
  await expect(station.locator('bdi')).toBeHidden();
  await expect(station).toBeVisible();
  await expect.poll(spread).toBeCloseTo(overview, 0);

  const markers = layer.getByRole('checkbox', { name: 'Stations' });
  await layer.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await markers.uncheck();
  await expect(map.getByRole('link', { name: 'Station: Scope station' })).toHaveCount(0);
  await expect.poll(spread).toBeCloseTo(overview, 0);
  await expect(choosePipeline(page)).toHaveValue(westPipeline.pipelineId);
  await layer.getByRole('checkbox', { name: 'Pipeline routes' }).uncheck();
  await expect(endpoints.first()).toBeHidden();
  await expect(fitSelected).toBeDisabled();
  await expect(fitSystem).toBeDisabled();

  await openResource(page, beta);
  const facilityOnly = page.getByRole('region', { name: 'Geographic facility map' });
  await expect(facilityOnly.getByRole('link', { name: 'Station: Scope station' })).toBeVisible();
  await expect(fitSelected).toBeDisabled();
  await fitSystem.click();
  await expect(facilityOnly.getByRole('group', { name: 'Map scale' })).toBeVisible();
  await page.getByText('Map settings', { exact: true }).click();

  await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
  await expect(page.getByRole('group', { name: 'Couches de la carte' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Échelle de la carte' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Langue' }).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.setViewportSize({ width: 570, height: 720 });
  await expect(page.getByRole('checkbox', { name: 'المحطات' })).toBeChecked();
  await expect(page.getByRole('group', { name: 'مقياس الخريطة' })).toHaveText(/\S+\s*(?:كم|م)$/);
  await page.getByRole('button', { name: 'ملاءمة عرض النظام' }).click();
});


test('draws 102 authorized routes over three pages and retries only failed geometry', async ({ page }) => {
  const pipelines = Array.from({ length: 102 }, (_, i) => mapPipeline(String(i + 1), 'Route ' + (i + 1)));
  const cursors: (string | null)[] = [];
  const requests: string[] = [];
  let active = 0, peak = 0, bytes = 0;
  await page.route('**' + api + '/network/pipelines?*', route => {
    const after = new URL(route.request().url()).searchParams.get('afterId');
    cursors.push(after);
    const offset = Number(after ?? 0);
    const items = pipelines.slice(offset, offset + 50);
    return route.fulfill({ json: { ...context(alpha), items, nextAfterId: offset + 50 < pipelines.length ? items.at(-1)!.pipelineId : null } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', async route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    requests.push(id);
    active++;
    peak = Math.max(peak, active);
    try {
      if (id === '102' && requests.filter(value => value === id).length === 1) return await route.fulfill({ status: 503 });
      const geometry = { ...routeGeometry(alpha, pipelines[Number(id) - 1],
        [mapSegment(id, 'Reach ' + id, [2 + Number(id) / 1000, 2.1 + Number(id) / 1000])]), horizontalReference: 'EPSG:4326' };
      const body = JSON.stringify(geometry);
      bytes += Buffer.byteLength(body);
      await route.fulfill({ contentType: 'application/json', body });
    } finally { active--; }
  });
  await signIn(page, '/network?view=map');
  const started = Date.now();
  await openResource(page, alpha);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(page.getByText('Showing 101 of 102 routes.')).toBeVisible();
  await page.getByText('Map details', { exact: true }).click();
  await expect(page.getByText('Read failed or denied: 1', { exact: true })).toBeVisible();
  await expect(map.locator('.gis-endpoint')).toHaveCount(202);
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('Displayed: 102', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'System route map' }).locator('.gis-map-status')).toHaveCount(0);
  await expect(map.locator('.gis-endpoint')).toHaveCount(204);
  expect(cursors).toEqual([null, '50', '100']);
  expect(requests).toHaveLength(103);
  expect(new Set(requests).size).toBe(102);
  expect(peak).toBeLessThanOrEqual(4);
  console.log('R07.3.7 synthetic coverage', { listRequests: cursors.length, geometryRequests: requests.length, peak, bytes, usableMs: Date.now() - started });
});

test('places both facility kinds from later pages and toggles them independently', async ({ page }) => {
  const cursors: (string | null)[] = [];
  await page.route('**' + api + '/network/pipelines?*', route => route.fulfill({ json: {
    ...context(alpha), items: [westPipeline], nextAfterId: null,
  } }));
  await page.route('**' + api + '/network/pipelines/*/geometry?*', route => route.fulfill({ json: {
    ...routeGeometry(alpha, westPipeline, [mapSegment('1', 'West reach', [2, 3])]), horizontalReference: 'EPSG:4326',
  } }));
  await page.route('**' + api + '/network/assets?*', route => {
    const after = new URL(route.request().url()).searchParams.get('afterId');
    cursors.push(after);
    const first = { ...facility, assetId: 'facility:30', location: null };
    return route.fulfill({ json: { ...context(alpha), items: after ? [mappedStation, mappedTerminal] : [first], nextAfterId: after ? null : '30' } });
  });
  await page.route('**' + workspaceNetwork + '/assets/*', route => {
    const url = new URL(route.request().url());
    expect(url.search).toBe('?language=en');
    const asset = [mappedStation, mappedTerminal].find(item => decodeURIComponent(url.pathname).endsWith('/' + item.assetId));
    expect(asset).toBeTruthy();
    return route.fulfill({ json: resourceAsset(asset!) });
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  const station = map.getByRole('link', { name: 'Station: Alpha station' });
  const terminal = map.getByRole('link', { name: 'Terminal: Alpha terminal' });
  await expect(station).toBeVisible();
  await expect(terminal).toBeVisible();
  expect(cursors).toEqual([null, '30']);
  await page.getByText('Map settings', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'Stations', exact: true }).uncheck();
  await expect(station).toHaveCount(0);
  await expect(terminal).toBeVisible();
  await page.getByRole('checkbox', { name: 'Stations', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Terminals', exact: true }).uncheck();
  await expect(terminal).toHaveCount(0);
  await expect(station).toBeVisible();
  await page.getByRole('checkbox', { name: 'Terminals', exact: true }).check();
  await terminal.focus();
  await terminal.press('Enter');
  await expect(page.getByRole('heading', { name: 'Alpha terminal' })).toBeVisible();
});


test('automatically displays only drawable routes with unverified coordinates', async ({ page }) => {
  await page.setViewportSize({ width: 480, height: 800 });
  const pipelines = ['1', '2', '3', '4', '5', '6'].map(id => mapPipeline(id, 'Route ' + id));
  await page.route('**' + api + '/network/pipelines?*', route => {
    const scopeId = new URL(route.request().url()).searchParams.get('scopeId');
    return route.fulfill({ json: { ...context(scopeId === beta ? beta : alpha), items: pipelines, nextAfterId: null } });
  });
  let releaseGeometry!: () => void;
  const geometryReady = new Promise<void>(resolve => { releaseGeometry = resolve; });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', async route => {
    const url = new URL(route.request().url());
    const id = url.pathname.split('/').at(-2)!;
    const segment = mapSegment(id, 'Reach ' + id, [2, 3]);
    const segments = id === '6' ? [] : id === '5' ? [{
      ...segment, points: segment.points.map(point => ({ ...point, latitudeDeg: 89 })),
    }] : [segment];
    await geometryReady;
    return route.fulfill({ json: {
      ...routeGeometry(url.searchParams.get('scopeId') === beta ? beta : alpha, pipelines[Number(id) - 1], segments),
      horizontalReference: id === '4' ? 'EPSG:3857' : null,
    } });
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const systemMap = page.getByRole('region', { name: 'System route map' });
  const status = systemMap.locator('.gis-map-status').getByRole('status');
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(status).toHaveText('Loading pipeline routes…');
  releaseGeometry();
  await expect(status).toHaveText('Showing 3 of 6 routes.');
  await expect(map.locator('.gis-endpoint')).toHaveCount(6);
  await expect(systemMap.getByRole('button', { name: /Preview approximate routes|Hide approximate routes/ })).toHaveCount(0);
  const details = systemMap.getByText('Map details', { exact: true });
  const unavailable = systemMap.getByText('Unavailable geometry/reference: 3', { exact: true });
  await expect(unavailable).toBeHidden();
  await details.focus();
  await details.press('Enter');
  await expect(unavailable).toBeVisible();
  await expect(systemMap.getByText(/^Pending:|^Read failed or denied:|^Point limit:/)).toHaveCount(0);
  await expect(systemMap.getByText('The map assumes WGS 84 for approximate routes.', { exact: false })).toHaveCount(0);
  await details.press('Enter');

  for (const id of ['4', '5', '6']) {
    await expect(map.locator(`.gis-endpoint[data-pipeline-id="${id}"]`)).toHaveCount(0);
  }
  const language = page.getByRole('combobox', { name: 'Language' });
  await language.selectOption('fr');
  await expect(page.getByText('Détails de la carte', { exact: true })).toBeVisible();
  await expect(page.getByText('Des tracés approximatifs sont affichés.', { exact: false })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Langue' }).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const arabicDetails = page.getByText('تفاصيل الخريطة', { exact: true });
  await arabicDetails.focus();
  await arabicDetails.press('Enter');
  await expect(page.getByText('هندسة أو مرجع غير متاح: 3', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'الخريطة الجغرافية لخط الأنابيب' }).locator('.gis-endpoint')).toHaveCount(6);
  await openResource(page, beta);
  await expect(page.getByRole('combobox', { name: 'نطاق التشغيل' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'الخريطة الجغرافية لخط الأنابيب' }).locator('.gis-endpoint')).toHaveCount(6);

  await page.getByRole('combobox', { name: 'اللغة' }).selectOption('en');
  await choosePipeline(page).selectOption('4');
  await page.getByText('Route details', { exact: true }).click();
  await expect(page.getByText('This reference or route extent cannot be displayed on the geographic map.')).toBeVisible();
  await choosePipeline(page).selectOption('6');
  await page.getByText('Route details', { exact: true }).click();
  await expect(page.getByText('No drawable route for this pipeline.')).toBeVisible();
});

test('defaults to a wide map with accessible collapsed settings and route details', async ({ page }) => {
  await page.setViewportSize({ width: 1539, height: 905 });
  await page.route('**' + api + '/network/pipelines?*', route => route.fulfill({ json: {
    ...context(alpha), items: [westPipeline], nextAfterId: null,
  } }));
  await page.route('**' + api + '/network/assets?*', route => route.fulfill({ json: {
    ...context(alpha), items: [], nextAfterId: null,
  } }));
  await page.route('**' + api + '/network/pipelines/*/geometry?*', route => route.fulfill({ json:
    routeGeometry(alpha, westPipeline, [mapSegment('1', 'Visible reach', [2, 3])]),
  }));
  await page.route('**' + api + '/network/schematic?*', route => {
    const id = new URL(route.request().url()).searchParams.get('pipelineId');
    const source = graph(alpha);
    return route.fulfill({ json: id ? { ...source, pipeline: westPipeline,
      connections: source.connections.map(edge => ({ ...edge, pipelineId: id })),
    } : source });
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(map.locator('.gis-endpoint')).toHaveCount(2);
  const settings = page.getByText('Map settings', { exact: true });
  const routeDetails = page.getByText('Route details', { exact: true });
  await expect(page.getByRole('group', { name: 'Basemap' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Route segments' })).toHaveCount(0);
  for (const viewport of [{ width: 1539, height: 905 }, { width: 1366, height: 768 }]) {
    await page.setViewportSize(viewport);
    await expect.poll(() => map.evaluate((element, height) => {
      const mapBox = element.getBoundingClientRect();
      const workspace = element.closest('.workspace')!.getBoundingClientRect();
      const visible = Math.min(height, mapBox.bottom) - Math.max(0, mapBox.top);
      return mapBox.width / workspace.width >= .9 && visible / height >= .55;
    }, viewport.height)).toBe(true);
  }

  const camera = () => map.locator('.gis-endpoint').evaluateAll(markers =>
    markers.map(marker => (marker as HTMLElement).style.transform));
  // CSS layout precedes MapLibre's resize and marker update. This straight, fitted
  // route has its midpoint at the viewport center even when the ends are clipped.
  await expect.poll(() => map.evaluate(element => {
    const host = element.querySelector('.maplibregl-map') ?? element;
    const frame = host.getBoundingClientRect();
    const ends = Array.from(host.querySelectorAll('.gis-endpoint'), node => node.getBoundingClientRect());
    if (ends.length !== 2) return false;
    const [a, b] = ends;
    return Math.abs((a.left + a.right + b.left + b.right) / 4 - frame.left - frame.width / 2) <= 1 &&
      Math.abs((a.top + a.bottom + b.top + b.bottom) / 4 - frame.top - frame.height / 2) <= 1;
  })).toBe(true);
  const before = await camera();
  await settings.press('Enter');
  await page.getByRole('checkbox', { name: 'Map labels' }).uncheck();
  await settings.press('Enter');
  await expect.poll(camera).toEqual(before);
  await settings.press('Enter');
  await expect(page.getByRole('checkbox', { name: 'Map labels' })).not.toBeChecked();
  await settings.press('Enter');
  await routeDetails.press('Enter');
  await expect(page.getByRole('list', { name: 'Route segments' })).toContainText('Visible reach');
  await routeDetails.press('Enter');

  await page.getByRole('navigation', { name: 'Views', exact: true }).getByRole('link', { name: 'Physical Diagram', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Network schematic' })).toBeVisible();
  await page.getByRole('link', { name: 'Elevation profile', exact: true }).click();
  await expect(choosePipeline(page)).toHaveValue(westPipeline.pipelineId);
  await page.locator('#workspace').getByRole('link', { name: 'Map', exact: true }).click();
  await expect(map.locator('.gis-endpoint')).toHaveCount(2);

  await page.setViewportSize({ width: 390, height: 844 });
  for (const { locale, settingsLabel, detailsLabel } of [
    { locale: 'en', settingsLabel: 'Map settings', detailsLabel: 'Route details' },
    { locale: 'fr', settingsLabel: 'Réglages de la carte', detailsLabel: 'Détails du tracé' },
    { locale: 'ar', settingsLabel: 'إعدادات الخريطة', detailsLabel: 'تفاصيل المسار' },
  ]) {
    await page.locator('select').filter({ has: page.locator('option[value="' + locale + '"]') }).selectOption(locale);
    const localizedSettings = page.getByText(settingsLabel, { exact: true });
    const localizedDetails = page.getByText(detailsLabel, { exact: true });
    await localizedSettings.press('Enter');
    await expect(localizedSettings.locator('..')).toHaveAttribute('open', '');
    await localizedDetails.press('Enter');
    await expect(localizedDetails.locator('..')).toHaveAttribute('open', '');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await localizedSettings.press('Enter');
    await localizedDetails.press('Enter');
  }
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
});

test('validates camera overrides and intersects crossing segments', () => {
  expect(parseMapRegion('[-12,18,28,46]')).toEqual({ region: [-12, 18, 28, 46], invalid: false });
  for (const invalid of ['bad', '[30,20,20,40]', '[-10,-90,20,40]', '[2,34,2.000001,34.000001]']) {
    expect(parseMapRegion(invalid)).toEqual({ region: [-20, 14, 36, 49], invalid: true });
  }
  expect(regionalLinePositions([[-25, 34], [42, 34]]).map(point => point[0])).toEqual([-20, 36]);
  expect(regionalLinePositions([[40, 34], [42, 34]])).toEqual([]);
});

test('contains the camera and retains authorised out-of-region routes in the selector', async ({ page }) => {
  const pipelines = ['1', '2', '3'].map(id => mapPipeline(id, 'Regional route ' + id));
  const longitudes = [[2, 5], [-25, 42], [40, 42]];
  await page.setViewportSize({ width: 1539, height: 905 });
  await page.route('**' + api + '/network/pipelines?*', route => route.fulfill({ json: {
    ...context(alpha), items: pipelines, nextAfterId: null,
  } }));
  await page.route('**' + api + '/network/pipelines/*/geometry?*', route => {
    const index = Number(new URL(route.request().url()).pathname.split('/').at(-2)) - 1;
    return route.fulfill({ json: routeGeometry(alpha, pipelines[index], [mapSegment('1', 'Regional reach', longitudes[index])]) });
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(page.getByText('Showing 2 of 3 routes.', { exact: false })).toBeVisible();
  await page.getByText('Map details', { exact: true }).click();
  await expect(page.getByText('Routes outside the map region: 1')).toBeVisible();
  await expect(page.getByText('Routes partly within the map region: 1')).toBeVisible();
  await page.getByText('Map details', { exact: true }).click();
  const selectedFit = page.getByRole('button', { name: 'Fit to selected route' });
  await choosePipeline(page).selectOption('3');
  await expect(selectedFit).toBeDisabled();
  await choosePipeline(page).selectOption('2');
  await selectedFit.click();

  const extent = () => map.evaluate(element => {
    const frame = element.getBoundingClientRect();
    const [start, end] = [...element.querySelectorAll('.gis-endpoint[data-pipeline-id="1"]')].map(marker => marker.getBoundingClientRect());
    const pixelsPerDegree = (end.left - start.left) / 3;
    const anchorX = start.left + start.width / 2;
    const anchorY = start.top + start.height / 2;
    const equatorY = anchorY + pixelsPerDegree * 180 / Math.PI * Math.asinh(Math.tan(34 * Math.PI / 180));
    const lat = (y: number) => Math.atan(Math.sinh((equatorY - y) / pixelsPerDegree * Math.PI / 180)) * 180 / Math.PI;
    return { west: 2 + (frame.left - anchorX) / pixelsPerDegree, east: 2 + (frame.right - anchorX) / pixelsPerDegree,
      south: lat(frame.bottom), north: lat(frame.top), pixelsPerDegree };
  });
  const contained = async () => {
    const { west, east, south, north } = await extent();
    // Endpoint markers round to device pixels, so allow a small projection-measurement tolerance.
    return west >= -20.6 && east <= 36.6 && south >= 13.4 && north <= 49.6;
  };
  await expect.poll(contained).toBe(true);
  const initial = (await extent()).pixelsPerDegree;
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(async () => (await extent()).pixelsPerDegree).toBeGreaterThan(initial);
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await expect.poll(contained).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await map.scrollIntoViewIfNeeded();
  await expect.poll(contained).toBe(true);
  const frame = (await map.boundingBox())!;
  for (const [dx, dy] of [[-1, -1], [1, 1], [-1, 1], [1, -1]]) {
    await page.mouse.move(frame.x + frame.width * .5, frame.y + frame.height * .5);
    await page.mouse.down();
    await page.mouse.move(frame.x + frame.width * (.5 + dx * .45), frame.y + frame.height * (.5 + dy * .45), { steps: 6 });
    await page.mouse.up();
    await expect.poll(contained).toBe(true);
  }
  const canvas = map.locator('.maplibregl-canvas');
  await canvas.focus();
  await canvas.press('-');
  await canvas.press('ArrowRight');
  await expect.poll(contained).toBe(true);
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await page.mouse.wheel(0, 900);
  await expect.poll(contained).toBe(true);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  const touchPoints = (offset: number) => [-offset, offset].map((dx, id) => ({
    x: frame.x + frame.width / 2 + dx, y: frame.y + frame.height / 2, id,
  }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touchPoints(70) });
  for (const offset of [55, 40, 25, 12]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touchPoints(offset) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  await expect.poll(contained).toBe(true);
});

const localSatelliteManifest = {
  source: 'BlueMarble_ShadedRelief_Bathymetry', date: '2004-08',
  attribution: 'NASA Earth Observatory · MODIS Blue Marble',
  minZoom: 0, maxZoom: 8, bounds: [-180, -85.05112878, 180, 85.05112878],
};

async function satelliteWorkspace(page: Page) {
  await page.route('**' + api + '/auth/logout', route => route.fulfill({ status: 204 }));
  await page.route('**' + api + '/network/pipelines?*', route => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: scope === alpha ? [westPipeline] : [eastPipeline], nextAfterId: null } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', route => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    const pipeline = scope === alpha ? westPipeline : eastPipeline;
    return route.fulfill({ json: {
      ...routeGeometry(scope, pipeline, [mapSegment('1', 'Reach', scope === alpha ? [2, 3] : [5, 6])]),
      horizontalReference: 'EPSG:4326',
    } });
  });
  await page.route('**' + api + '/network/assets?*', route => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: scope === alpha ? [mappedStation, mappedTerminal] : [], nextAfterId: null } });
  });
  await signIn(page, '/network?view=map');
  await openResource(page, alpha);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(map.locator('.gis-endpoint')).toHaveCount(2);
  await expect(map.locator('.gis-facility')).toHaveCount(2);
  await page.getByText('Map settings', { exact: true }).click();
  return map;
}

// A generated uniform JPEG is a test instrument, not satellite imagery.
async function syntheticJpeg(page: Page) {
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgb(157, 55, 193)';
    ctx.fillRect(0, 0, 256, 256);
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
  });
  return Buffer.from(encoded, 'base64');
}

async function expectSyntheticRaster(page: Page, map: ReturnType<Page['locator']>) {
  const rasterCanvas = map.locator('.maplibregl-canvas');
  // Map-first settings are below the canvas. Interacting with them can scroll the
  // map behind the sticky application header; an element screenshot includes
  // overlapping page content. Capture the full, unobstructed map instead.
  await rasterCanvas.evaluate(element => element.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await expect.poll(() => rasterCanvas.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const header = document.querySelector('.topbar')?.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 &&
      rect.top >= Math.max(0, header?.bottom ?? 0) && rect.bottom <= window.innerHeight &&
      rect.left >= 0 && rect.right <= window.innerWidth;
  }), { message: 'Raster capture must not be clipped or covered by the sticky header' }).toBe(true);
  await expect.poll(async () => {
    const png = await rasterCanvas.screenshot();
    return await page.evaluate(async base64 => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob());
      const canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0); image.close();
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let matched = 0, sampled = 0;
      for (let i = 0; i < data.length; i += 4 * 97) {
        sampled++;
        if (Math.abs(data[i] - 157) < 6 && Math.abs(data[i + 1] - 55) < 6 && Math.abs(data[i + 2] - 193) < 6) matched++;
      }
      return matched / sampled;
    }, png.toString('base64'));
  }).toBeGreaterThan(0.65);
}

test('switches a decoded local raster backdrop without changing authorized overlays or camera', async ({ page }) => {
  const external: string[] = [];
  const imageryRequests: string[] = [];
  await page.route(/^https?:\/\//, async route => {
    if (new URL(route.request().url()).origin !== 'http://127.0.0.1:4174') {
      external.push(route.request().url());
      await route.abort();
    } else await route.fallback();
  });
  const map = await satelliteWorkspace(page);
  const jpeg = await syntheticJpeg(page);
  await page.context().addCookies([{ name: 'imagery-boundary-probe', value: 'fixture', url: 'http://127.0.0.1:4174' }]);
  const checkImagery = async (request: import('@playwright/test').Request) => {
    const url = new URL(request.url());
    const headers = await request.allHeaders();
    expect(url.origin).toBe('http://127.0.0.1:4174');
    expect(url.search).toBe('');
    expect(headers.authorization).toBeUndefined();
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    imageryRequests.push(url.pathname);
  };
  await page.route('**/maps/satellite/manifest.json', async route => {
    await checkImagery(route.request());
    await route.fulfill({ json: localSatelliteManifest });
  });
  await page.route('**/maps/satellite/tiles/**', async route => {
    await checkImagery(route.request());
    expect(new URL(route.request().url()).pathname).toMatch(/\/maps\/satellite\/tiles\/\d+\/\d+\/\d+\.jpg$/);
    await route.fulfill({ contentType: 'image/jpeg', body: jpeg });
  });
  const standard = page.getByRole('button', { name: 'Standard', exact: true });
  const satellite = page.getByRole('button', { name: 'Satellite (Local)', exact: true });
  const labels = page.getByRole('checkbox', { name: 'Map labels' });
  const stations = page.getByRole('checkbox', { name: 'Stations', exact: true });
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  expect(imageryRequests).toEqual([]);
  await labels.uncheck();
  await stations.uncheck();
  await page.getByRole('button', { name: 'Fit to system' }).click();
  const endpoints = map.locator('.gis-endpoint');
  const relativeEndpoints = async () => {
    const frame = (await map.boundingBox())!;
    return await Promise.all([endpoints.first(), endpoints.last()].map(async endpoint => {
      const box = (await endpoint.boundingBox())!;
      return [Math.round(box.x - frame.x), Math.round(box.y - frame.y)];
    }));
  };
  const before = await relativeEndpoints();
  await satellite.click();
  await expect(satellite).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('NASA Earth Observatory · MODIS Blue Marble', { exact: false })).toBeVisible();
  await expect.poll(() => imageryRequests.some(path => path.includes('/tiles/'))).toBe(true);
  await expectSyntheticRaster(page, map);
  await expect.poll(relativeEndpoints).toEqual(before);
  await expect(endpoints.first()).toHaveClass(/gis-endpoint-selected/);
  await expect(choosePipeline(page)).toHaveValue(westPipeline.pipelineId);
  await expect(labels).not.toBeChecked();
  await expect(stations).not.toBeChecked();
  await expect(map.getByRole('link', { name: 'Terminal: Alpha terminal' })).toBeVisible();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(relativeEndpoints).not.toEqual(before);
  await page.getByRole('button', { name: 'Fit to system' }).click();
  await expect.poll(relativeEndpoints).toEqual(before);
  await standard.click();
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(relativeEndpoints).toEqual(before);
  await expect(page.getByText('NASA Earth Observatory · MODIS Blue Marble', { exact: false })).toHaveCount(0);
  await satellite.click();
  await expect(satellite).toHaveAttribute('aria-pressed', 'true');
  await openResource(page, beta);
  await page.getByText('Map settings', { exact: true }).click();
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  await expect(map.locator('.gis-endpoint[data-pipeline-id="' + westPipeline.pipelineId + '"]')).toHaveCount(0);
  await expect(map.locator('.gis-endpoint[data-pipeline-id="' + eastPipeline.pipelineId + '"]')).toHaveCount(2);
  await expect(map.locator('.gis-facility')).toHaveCount(0);
  await satellite.click();
  await expect(satellite).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(map).toHaveCount(0);
  await expect(satellite).toHaveCount(0);
  expect(external).toEqual([]);
});

test('rejects absent, unsafe and out-of-view satellite manifests without replacing Standard', async ({ page }) => {
  const map = await satelliteWorkspace(page);
  let scenario = 0, tiles = 0;
  await page.route('**/maps/satellite/tiles/**', route => { tiles++; return route.abort(); });
  await page.route('**/maps/satellite/manifest.json', route => {
    if (scenario === 0) return route.fulfill({ status: 404 });
    if (scenario === 1) return route.fulfill({ json: { ...localSatelliteManifest, tiles: ['https://example.invalid/tile.jpg'] } });
    if (scenario === 2) return route.fulfill({ json: { ...localSatelliteManifest, source: 'unapproved' } });
    if (scenario === 3) return route.fulfill({ json: { ...localSatelliteManifest, bounds: [3, 90, 2, 95] } });
    return route.fulfill({ json: { ...localSatelliteManifest, bounds: [110, -45, 115, -40] } });
  });
  const standard = page.getByRole('button', { name: 'Standard', exact: true });
  const satellite = page.getByRole('button', { name: 'Satellite (Local)', exact: true });
  const retry = page.getByRole('button', { name: 'Retry satellite imagery' });
  for (scenario = 0; scenario < 5; scenario++) {
    if (scenario === 0) await satellite.click();
    else await retry.click();
    await expect(retry).toBeVisible();
    await expect(satellite).toBeDisabled();
    await expect(standard).toHaveAttribute('aria-pressed', 'true');
    await expect(map.locator('.gis-endpoint')).toHaveCount(2);
    await expect(map.locator('.gis-facility')).toHaveCount(2);
  }
  expect(tiles).toBe(0);
  await standard.click();
  await expect(retry).toHaveCount(0);
  await expect(satellite).toBeEnabled();
});

test('keeps overlays when local raster tiles fail or are corrupt, and restores Standard', async ({ page }) => {
  const map = await satelliteWorkspace(page);
  let scenario = 0;
  let requested = 0;
  const external: string[] = [];
  page.on('request', request => {
    if (request.url().startsWith('https://example.invalid')) external.push(request.url());
  });
  await page.route('https://example.invalid/**', route => route.abort());
  await page.route('**/maps/satellite/manifest.json', route => route.fulfill({ json: localSatelliteManifest }));
  await page.route('**/maps/satellite/tiles/**', route => {
    requested++;
    if (scenario === 0) return route.fulfill({ status: 404 });
    if (scenario === 1) return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from([255, 216, 255, 0]) });
    return route.fulfill({ status: 302, headers: { location: 'https://example.invalid/tile.jpg' } });
  });
  const standard = page.getByRole('button', { name: 'Standard', exact: true });
  const satellite = page.getByRole('button', { name: 'Satellite (Local)', exact: true });
  const restore = page.getByRole('button', { name: 'Restore Standard' });
  const markers = map.locator('.gis-endpoint');
  const spread = async () => (await markers.last().boundingBox())!.x - (await markers.first().boundingBox())!.x;
  const fitted = await spread();
  for (scenario = 0; scenario < 3; scenario++) {
    const count = requested;
    await satellite.click();
    await expect(restore).toBeVisible();
    await expect.poll(() => requested).toBeGreaterThan(count);
    await expect(map).toBeVisible();
    await expect(markers).toHaveCount(2);
    await expect(map.locator('.gis-facility')).toHaveCount(2);
    await expect(page.getByText('Geographic rendering unavailable.', { exact: true })).toHaveCount(0);
    await expect.poll(spread).toBeCloseTo(fitted, 0);
    await restore.click();
    await expect(standard).toHaveAttribute('aria-pressed', 'true');
    await expect(restore).toHaveCount(0);
    await expect.poll(spread).toBeCloseTo(fitted, 0);
  }
  expect(external).toEqual([]);
});

test('reports regional satellite coverage outside the current viewport without losing the route', async ({ page }) => {
  const map = await satelliteWorkspace(page);
  const jpeg = await syntheticJpeg(page);
  await page.route('**/maps/satellite/manifest.json', route => route.fulfill({ json: {
    ...localSatelliteManifest, bounds: [2.45, 33, 3.5, 35],
  } }));
  await page.route('**/maps/satellite/tiles/**', route => route.fulfill({ contentType: 'image/jpeg', body: jpeg }));
  await page.getByRole('button', { name: 'Satellite (Local)', exact: true }).click();
  await expect(page.getByText('Satellite coverage is incomplete.', { exact: false })).toBeVisible();
  await expect(map.locator('.gis-endpoint')).toHaveCount(2);
  await page.getByRole('button', { name: 'Restore Standard' }).click();
  await expect(page.getByRole('button', { name: 'Standard', exact: true })).toHaveAttribute('aria-pressed', 'true');
});


test('discards a pending local imagery manifest when the operating scope changes', async ({ page }) => {
  const map = await satelliteWorkspace(page);
  let release!: () => void;
  let started!: () => void;
  let finished!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const requested = new Promise<void>(resolve => { started = resolve; });
  const completed = new Promise<void>(resolve => { finished = resolve; });
  let tiles = 0;
  await page.route('**/maps/satellite/manifest.json', async route => {
    started();
    await pending;
    try {
      await route.fulfill({ json: localSatelliteManifest });
    } catch {
      // The scoped workspace can abort the read instead of receiving the response.
    } finally { finished(); }
  });
  await page.route('**/maps/satellite/tiles/**', route => { tiles++; return route.abort(); });
  await page.getByRole('button', { name: 'Satellite (Local)', exact: true }).click();
  await requested;
  await openResource(page, beta);
  await expect(map.locator('.gis-endpoint[data-pipeline-id="' + eastPipeline.pipelineId + '"]')).toHaveCount(2);
  release();
  await completed;
  await page.getByText('Map settings', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Standard', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('NASA Earth Observatory · MODIS Blue Marble', { exact: false })).toHaveCount(0);
  expect(tiles).toBe(0);
});

const onlineTileBase = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/';

async function activateOnline(page: Page) {
  await page.getByRole('button', { name: 'Satellite (Online)', exact: true }).click();
  await expect(page.getByText('NASA GIBS receives the tile indices', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Load online imagery' }).click();
}

test('opts in to decoded online WMTS tiles, preserves map state and cancels stale imagery', async ({ page }) => {
  const onlinePaths: string[] = [];
  const denied: string[] = [];
  const map = await satelliteWorkspace(page);
  const jpeg = await syntheticJpeg(page);
  await page.context().addCookies([{ name: 'probe', value: 'fixture', url: onlineTileBase }]);
  await page.route(/^https?:\/\//, async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === 'http://127.0.0.1:4174') return route.fallback();
    if (!url.href.startsWith(onlineTileBase)) {
      denied.push(url.origin);
      return route.abort();
    }
    const tile = url.href.slice(onlineTileBase.length);
    expect(tile).toMatch(/^\d+\/\d+\/\d+\.jpeg$/);
    const headers = await request.allHeaders();
    expect(headers.authorization).toBeUndefined();
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    onlinePaths.push(tile);
    await route.fulfill({ contentType: 'image/jpeg', body: jpeg });
  });
  let localAvailable = false;
  await page.route('**/maps/satellite/manifest.json', route =>
    localAvailable ? route.fulfill({ json: localSatelliteManifest }) : route.fulfill({ status: 404 }));
  await page.route('**/maps/satellite/tiles/**', route => route.fulfill({ contentType: 'image/jpeg', body: jpeg }));
  const standard = page.getByRole('button', { name: 'Standard', exact: true });
  const local = page.getByRole('button', { name: 'Satellite (Local)', exact: true });
  const online = page.getByRole('button', { name: 'Satellite (Online)', exact: true });
  const labels = page.getByRole('checkbox', { name: 'Map labels' });
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  await expect(local).toBeEnabled();
  await expect(online).toBeEnabled();
  await labels.uncheck();
  const camera = async () => map.locator('.gis-endpoint').evaluateAll(markers =>
    markers.map(marker => (marker as HTMLElement).style.transform));
  const before = await camera();
  await local.click();
  await expect(page.getByText('Local satellite imagery is unavailable', { exact: false })).toBeVisible();
  await online.focus();
  await online.press('Enter');
  await expect(page.getByRole('button', { name: 'Load online imagery' })).toBeVisible();
  expect(onlinePaths).toEqual([]);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(onlinePaths).toEqual([]);

  await activateOnline(page);
  await expect(online).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('NASA GIBS · Historical imagery', { exact: false })).toBeVisible();
  // At this fixture viewport the native zoom-8 tiles have row near 102 and column near 129.
  await expect.poll(() => onlinePaths.some(path => /^8\/(10[0-4])\/(12[7-9]|13[0-1])\.jpeg$/.test(path))).toBe(true);
  await expectSyntheticRaster(page, map);
  await expect.poll(camera).toEqual(before);
  await expect(labels).not.toBeChecked();
  await expect(choosePipeline(page)).toHaveValue(westPipeline.pipelineId);
  await expect(map.locator('.gis-facility')).toHaveCount(2);
  localAvailable = true;
  await local.click();
  await expect(local).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('NASA GIBS · Historical imagery', { exact: false })).toHaveCount(0);
  await expect.poll(camera).toEqual(before);
  const count = onlinePaths.length;
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Fit to system' }).click();
  await expect.poll(camera).toEqual(before);
  expect(onlinePaths.length).toBe(count);
  await standard.click();
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(camera).toEqual(before);
  await expect(labels).not.toBeChecked();

  let receiveTile!: () => void;
  const tileStarted = new Promise<void>(resolve => { receiveTile = resolve; });
  let finishTile!: () => void;
  const delayedTile = new Promise<void>(resolve => { finishTile = resolve; });
  await page.route(onlineTileBase + '**', async route => {
    receiveTile();
    await delayedTile;
    await route.fulfill({ contentType: 'image/jpeg', body: jpeg }).catch(() => {});
  });
  await activateOnline(page);
  await tileStarted;
  const cancelled = page.waitForEvent('requestfailed', request => request.url().startsWith(onlineTileBase));
  await openResource(page, beta);
  await cancelled;
  finishTile();
  await page.getByText('Map settings', { exact: true }).click();
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  await expect(map.locator('.gis-facility')).toHaveCount(0);
  await expect(choosePipeline(page)).toHaveValue(eastPipeline.pipelineId);
  await expect(page.getByText('Online satellite coverage is incomplete.', { exact: false })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('button', { name: 'صور الأقمار الصناعية (عبر الإنترنت)' })).toBeVisible();
  expect(denied).toEqual([]);
});

test('rejects online tile errors and redirects without disrupting the geographic map', async ({ page }) => {
  test.setTimeout(45_000);
  const map = await satelliteWorkspace(page);
  const unexpected: string[] = [];
  await page.route(/^https?:\/\//, route => {
    if (new URL(route.request().url()).origin === 'http://127.0.0.1:4174') return route.fallback();
    unexpected.push(route.request().url());
    return route.abort();
  });
  let scenario = 0;
  let releaseTimeout: (() => void) | undefined;
  const timeoutHold = new Promise<void>(resolve => { releaseTimeout = resolve; });
  await page.route(onlineTileBase + '**', async route => {
    if (scenario === 0) return route.fulfill({ status: 503 });
    if (scenario === 1) return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from([255, 216, 255, 0]) });
    if (scenario === 2) return route.fulfill({ status: 302, headers: { location: 'https://example.invalid/tile.jpeg' } });
    if (scenario === 3) return route.fulfill({ contentType: 'image/jpeg', body: Buffer.alloc(2_097_153) });
    await timeoutHold;
    await route.abort().catch(() => {});
  });
  for (scenario = 0; scenario < 5; scenario++) {
    await activateOnline(page);
    const restore = page.getByRole('button', { name: 'Restore Standard' });
    await expect(restore).toBeVisible({ timeout: 15_000 });
    await expect(map).toBeVisible();
    await expect(map.locator('.gis-facility')).toHaveCount(2);
    await expect(page.getByText('Geographic rendering unavailable.', { exact: true })).toHaveCount(0);
    if (scenario === 0) {
      await page.getByRole('button', { name: 'Retry satellite imagery' }).click();
      await expect(restore).toBeVisible();
    }
    await restore.click();
    await expect(page.getByRole('button', { name: 'Standard', exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  releaseTimeout?.();
  expect(unexpected).toEqual([]);
});

test('validates direct pipeline information against resource identity and authorized membership', async ({ page }) => {
  const pipelinePath = '/network/pipelines/' + eastPipeline.pipelineId;
  const reads: Array<string | null> = [];
  let scenario = 'transient';
  await page.route('**' + workspaceNetwork + '/pipelines/*/geometry*', route => {
    reads.push(new URL(route.request().url()).searchParams.get('scopeId'));
    if (scenario === 'transient') return route.fulfill({ status: 503, json: {} });
    if (scenario === 'wrongId') return route.fulfill({ json: resourceGeometry(alpha, westPipeline, []) });
    if (scenario === 'wrongScope') return route.fulfill({ json: { ...resourceGeometry(alpha, eastPipeline, []),
      systemContexts: [{ scopeId: beta, label: 'Wrong', latestPublishedRevision: null }] } });
    if (scenario === 'denied') return route.fulfill({ status: 403, json: { code: 'ACCESS_DENIED' } });
    return route.fulfill({ json: resourceGeometry(alpha, eastPipeline, []) });
  });
  await signIn(page, pipelinePath + '?scopeId=company%3A999');
  const unavailable = page.getByRole('alert');
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  await expect(unavailable).toBeVisible();
  for (const issue of ['wrongId', 'wrongScope', 'denied']) {
    const count = reads.length + 1;
    scenario = issue;
    await retry.click();
    await expect.poll(() => reads.length).toBe(count);
    await expect(unavailable).toBeVisible();
    await expect(page.getByRole('heading', { name: 'East pipeline', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'West pipeline', exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Elevation', exact: true })).toHaveCount(0);
  }
  await expect(unavailable).toHaveText('This data is unavailable to your account.');
  scenario = 'empty';
  await retry.click();
  await expect(page.getByRole('heading', { name: 'East pipeline', exact: true })).toBeVisible();
  await expect(page.locator('.pipeline-information .engineering-evidence')).toHaveCount(0);
  await expect(page.locator('.segment-inspector')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Composition', exact: true })).toHaveCount(0);
  expect(reads).toEqual(Array(5).fill(null));
  await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
  await expect(page.getByRole('heading', { name: 'East pipeline', exact: true })).toBeVisible();
  await page.locator('select').filter({ has: page.locator('option[value="ar"]') }).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('link', { name: 'العودة إلى خريطة النظام', exact: true })).toHaveCount(0);
  await expect(page.locator('.pipeline-workspace .asset-tabs a[aria-current="page"]')).toBeVisible();
});

test('rejects malformed pipeline IDs and discards delayed information on scope change', async ({ page }) => {
  const reads: Array<string | null> = [];
  let received!: () => void;
  const requestSeen = new Promise<void>(resolve => { received = resolve; });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**' + api + '/network/pipelines?*', route => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: { ...context(scope), items: [], nextAfterId: null } });
  });
  await page.route('**' + workspaceNetwork + '/pipelines/*/geometry*', async route => {
    reads.push(new URL(route.request().url()).searchParams.get('scopeId'));
    received();
    await pending;
    await route.fulfill({ json: resourceGeometry(alpha, eastPipeline, []) }).catch(() => {});
  });
  await signIn(page, '/network/pipelines/01');
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  expect(reads).toEqual([]);

  await signIn(page, '/network/pipelines/' + eastPipeline.pipelineId);
  await requestSeen;
  await openResource(page, beta);
  try {
    await expect(page).toHaveURL(/\/network\?view=map&context=pipeline-system%3A20$/);
    await expect(page.getByText('No pipelines for this operating scope.')).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole('heading', { name: 'East pipeline', exact: true })).toHaveCount(0);
  expect(reads).toEqual([null]);
});

for (const mode of ['ordinary', 'overview', 'network', 'both'] as const) {
  test('company workspace respects ' + mode + ' capability', async ({ page }) => {
    const overview = mode === 'overview' || mode === 'both';
    const network = mode === 'network' || mode === 'both';
    const company = 'company:10';
    let legacyDiscovery = 0;
    await page.route('**' + api + '/me/*operating-scopes*', route => {
      legacyDiscovery++;
      return route.fulfill({ status: 503 });
    });
    await page.route('**' + workspaceInventory, route => overview
      ? route.fulfill({ json: responsePage([inventoryBlock(company, true, 'Company ten')]) }) : route.fulfill({ status: 403 }));
    await page.route('**' + workspaceNetwork + '/contexts*', route => route.fulfill({ json: responsePage(
      network ? [{ contextId: company, label: 'Company ten' }] : [],
    ) }));
    for (const endpoint of ['/network/pipelines', '/network/assets']) {
      await page.route('**' + api + endpoint + '?*', route => network
        ? route.fulfill({ json: { ...context(company), items: [], nextAfterId: null, systemContexts: [] } })
        : route.fulfill({ status: 403 }));
    }
    await signIn(page);
    if (overview) await expect(page.getByRole('region', { name: 'Company ten' })).toBeVisible();
    else await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
    await openPath(page, '/network');
    await expect(page.getByRole('link', { name: 'Company ten', exact: true })).toHaveCount(network ? 1 : 0);
    await openResource(page, company, '/network?view=map');
    await expect(page.getByText(network ? 'No pipelines for this operating scope.' :
      'This data is unavailable to your account.', { exact: true })).toBeVisible();
    expect(legacyDiscovery).toBe(0);
  });
}

test('company inventory denial clears protected data and requires a fresh request', async ({ page }) => {
  let revoked = false;
  let reads = 0;
  await page.route('**' + workspaceInventory, route => {
    reads++;
    return revoked ? route.fulfill({ status: 403 })
      : route.fulfill({ json: responsePage([inventoryBlock('company:10', true, 'Company ten')]) });
  });
  await signIn(page);
  await expect(inventoryNumbers(page)).toHaveText(['1', '1', '1', '1', '5', '2', '3']);
  revoked = true;
  await openPath(page, '/network');
  await openPath(page, '/overview');
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(inventoryNumbers(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => reads).toBe(3);
  await expect(inventoryNumbers(page)).toHaveCount(0);
});

test('company Overview preserves earlier blocks on unavailable continuation and clears them on denial', async ({ page }) => {
  const blocks = Array.from({ length: 50 }, (_, i) => ({ ...inventoryBlock('company:' + (i + 1), false), pipelineSystems: 0, productCounts: [] }));
  let continuation = 0;
  await page.route('**' + workspaceInventory + '*', route => {
    const cursor = new URL(route.request().url()).searchParams.get('afterId');
    if (cursor === null) return route.fulfill({ json: responsePage(blocks, 'company:50') });
    expect(cursor).toBe('company:50');
    return route.fulfill({ status: ++continuation === 1 ? 503 : 403 });
  });
  await signIn(page);
  await expect(page.getByRole('region', { name: 'company:50', exact: true }).locator('strong, dd')).toHaveText(['0','0','0','0','0']);
  await page.getByRole('button', { name: 'Load more resources' }).click();
  await expect(page.getByRole('alert')).toHaveText('Workspace data could not be loaded.');
  await expect(inventoryNumbers(page)).toHaveCount(250);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(inventoryNumbers(page)).toHaveCount(0);
});

const companyScope = 'company:10';
const represented = Array.from({ length: 22 }, (_, i) => ({
  scopeId: 'pipeline-system:' + (i + 10), label: 'Represented ' + (i + 1), latestPublishedRevision: i === 0 ? revision : null,
}));
const companyContext = (ids: string[]) => ({
  ...context(companyScope), systemContexts: represented.filter(row => ids.includes(row.scopeId)),
});
async function companySession(page: Page) {
  await page.route('**' + api + '/me/company-operating-scopes*', route => route.fulfill({ json: {
    items: [{ scopeId: companyScope, label: 'Synthetic company', network: true, overviewInventory: false }], nextAfterId: null,
  } }));
}
function companyPage<T extends { pipelineId?: string; assetId?: string; systemScopeId?: string; systemScopeIds?: string[] }>(rows: T[], after: string | null) {
  const offset = Number(after ?? 0);
  const items = rows.slice(offset, offset + 50);
  const ids = items.flatMap(row => row.systemScopeIds ?? (row.systemScopeId ? [row.systemScopeId] : []));
  const last = items.at(-1);
  return { ...companyContext(ids), items, nextAfterId: offset + 50 < rows.length ? last?.pipelineId ?? last?.assetId?.split(':')[1] : null };
}
test('company GIS traverses 102 routes and 53 facilities, filters membership and recovers one geometry', async ({ page }) => {
  await companySession(page);
  // The selected system must also be independently admitted by the workspace directory.
  await page.route('**' + workspaceNetwork + '/contexts*', route => route.fulfill({ json: responsePage(
    represented.map(row => ({ contextId: row.scopeId, label: row.label })),
  ) }));
  const pipelines = Array.from({ length: 102 }, (_, i) => ({ ...mapPipeline(String(i + 1), 'Company route ' + (i + 1)), systemScopeId: represented[i % 22].scopeId }));
  const assets = Array.from({ length: 53 }, (_, i) => ({
    ...facility, assetId: 'facility:' + (i + 1), code: 'C' + (i + 1), label: 'Company facility ' + (i + 1),
    facilityTypeCode: i === 1 ? 'TERMINAL' : 'STATION', // Keep the target marker pointer-accessible. Other synthetic fixtures deliberately cluster,
    // but the W15 mouse-navigation assertion must not be blocked by a different marker.
    location: i === 52 ? null : i === 0 ? { latitudeDeg: 34.2, longitudeDeg: 2.2 }
      : { latitudeDeg: 34 + i / 1000, longitudeDeg: 2 + i / 1000 },
    systemScopeIds: i === 0 ? [represented[0].scopeId, represented[1].scopeId] : [represented[i % 22].scopeId],
  }));
  const listCursors: (string | null)[] = [], assetCursors: (string | null)[] = [], reads: string[] = [];
  let active = 0, peak = 0, bytes = 0;
  await page.route('**' + api + '/network/pipelines?*', route => {
    const url = new URL(route.request().url());
    const scope = url.searchParams.get('scopeId');
    if (scope === represented[1].scopeId) {
      return route.fulfill({ json: { ...context(scope), items: [pipelines[1]], nextAfterId: null } });
    }
    expect(scope).toBe(companyScope);
    const after = url.searchParams.get('afterId'); listCursors.push(after);
    return route.fulfill({ json: companyPage(pipelines, after) });
  });
  await page.route('**' + api + '/network/assets?*', route => {
    const after = new URL(route.request().url()).searchParams.get('afterId'); assetCursors.push(after);
    return route.fulfill({ json: companyPage(assets, after) });
  });
  await page.route('**' + workspaceNetwork + '/assets/*', route => {
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)!);
    const asset = assets.find(row => row.assetId === id)!;
    return route.fulfill({ json: { ...resourceAsset(asset), systemContexts: companyContext(asset.systemScopeIds).systemContexts } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', async route => {
    const url = new URL(route.request().url());
    const id = url.pathname.split('/').at(-2)!;
    const item = pipelines[Number(id) - 1];
    if (url.searchParams.get('scopeId') === represented[1].scopeId) {
      return route.fulfill({ json: routeGeometry(represented[1].scopeId, item, [mapSegment(id, 'System reach', [2, 3])]) });
    }
    reads.push(id); active++; peak = Math.max(peak, active);
    try {
      if (id === '102' && reads.filter(value => value === id).length === 1) return await route.fulfill({ status: 503 });
      const geometry = { ...routeGeometry(companyScope, item, id === '100' ? [] :
        [mapSegment(id, 'Company reach ' + id, [2 + Number(id) / 1000, 2.1 + Number(id) / 1000])]),
        ...companyContext([item.systemScopeId]), horizontalReference: id === '101' ? 'EPSG:2154' : id === '1' ? null : 'EPSG:4326' };
      const body = JSON.stringify(geometry); bytes += Buffer.byteLength(body);
      await route.fulfill({ contentType: 'application/json', body });
    } finally { active--; }
  });
  const graphs: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === api + '/network/schematic') graphs.push(request.url()); });
  await page.route('**' + workspaceNetwork + '/pipelines/*/geometry*', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    const item = pipelines[Number(id) - 1];
    const geometry = resourceGeometry(item.systemScopeId, item, [mapSegment(id, 'Company reach ' + id, [2.002, 2.102])]);
    return route.fulfill({ json: { ...geometry, systemContexts: companyContext([item.systemScopeId]).systemContexts } });
  });
  await signIn(page);
  const started = Date.now();
  await openResource(page, companyScope);
  const map = page.getByRole('region', { name: 'Geographic pipeline map' });
  await expect(map.locator('.gis-route-label').first()).toBeVisible();
  const usableMs = Date.now() - started;
  await expect.poll(() => reads.length).toBe(102);
  await expect(page.getByText('Showing 99 of 102 routes.')).toBeVisible();
  await expect(map.locator('.gis-facility')).toHaveCount(52);
  await page.getByText('Map details', { exact: true }).click();
  await expect(page.getByText('Read failed or denied: 1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('Displayed: 100', { exact: true })).toBeVisible();
  await expect(map.locator('.gis-route-label')).toHaveCount(100);
  const finalMs = Date.now() - started;
  expect(listCursors).toEqual([null, '50', '100']);
  expect(assetCursors).toEqual([null, '50']);
  expect(reads).toHaveLength(103);
  expect(new Set(reads).size).toBe(102);
  expect(peak).toBeLessThanOrEqual(4);
  expect(graphs).toEqual([]);
  console.log('R07.4.5 controlled company workload', { pipelines: 102, systems: 22, facilities: 53, displayed: 100, unavailable: 2, listRequests: listCursors.length, assetRequests: assetCursors.length, geometryRequests: reads.length, peak, decodedGeometryBodyBytes: bytes, usableMs, finalMs });
  const filter = page.getByRole('combobox', { name: 'Represented pipeline systems' });
  await expect(filter.locator('option')).toHaveCount(23);
  await choosePipeline(page).selectOption('1');
  await filter.selectOption(represented[1].scopeId);
  await expect(choosePipeline(page)).toHaveValue('');
  await expect(map.getByRole('link', { name: 'Station: Company facility 1', exact: true })).toHaveCount(1);
  await expect(choosePipeline(page).locator('option[value="1"]')).toHaveCount(0);
  await choosePipeline(page).selectOption('2');
  await page.getByRole('link', { name: 'Pipeline information', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Company route 2' })).toBeVisible();
  const evidence = page.locator('.pipeline-information .engineering-evidence');
  await expect(evidence).toHaveCount(0);
  const profileTab = page.locator('.pipeline-workspace .asset-tabs').getByRole('link', { name: 'Elevation profile', exact: true });
  await profileTab.click();
  await expect(page).toHaveURL(/\/network\/pipelines\/2\/elevation$/);
  await expect(profileTab).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await page.goBack();
  await expect(map.getByRole('link', { name: 'Station: Company facility 1', exact: true })).toHaveCount(1);
  const facilityMarker = map.getByRole('link', { name: 'Station: Company facility 1', exact: true });
  await expect(facilityMarker).toBeVisible();
  // Map restoration can recreate markers between focus and keyboard activation.
  // Retry the actual keyboard interaction only while still on the map.
  await expect(async () => {
    if (!new URL(page.url()).pathname.includes('/network/assets/')) {
      await facilityMarker.focus();
      await facilityMarker.press('Enter');
    }
    await expect(page).toHaveURL(/\/network\/assets\/facility(?:%3A|:)1$/i, { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  await expect(page.getByRole('heading', { level: 1, name: 'Company facility 1', exact: true })).toBeVisible();
  const facilityTabs = page.getByRole('navigation', { name: 'Views', exact: true });
  await expect(facilityTabs.getByRole('link', { name: 'Information', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(facilityTabs.getByRole('link', { name: 'Composition', exact: true })).toBeVisible();
  await expect(facilityTabs.getByRole('link', { name: 'Alarms', exact: true })).toBeVisible();
  await expect(facilityTabs.getByRole('button', { name: 'Telemetry', exact: true })).toBeDisabled();
  await expect(facilityTabs.getByRole('link', { name: 'Information', exact: true })).toHaveCSS('background-color', 'rgb(232, 243, 239)');
  await expect(facilityTabs.getByRole('link', { name: 'Information', exact: true })).toHaveCSS('border-bottom-width', '2px');
  await expect(facilityTabs.getByRole('link', { name: 'Composition', exact: true })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(facilityTabs.getByRole('link', { name: 'Composition', exact: true })).toHaveCSS('border-top-width', '0px');
  // W15 panel parity: operational-only readers retain the same Pipeline white
  // surface and do not need an independently authorized management owner read.
  const facilityPanel = page.locator('.facility-workspace .facility-information-section').first();
  await expect(facilityPanel).toBeVisible();
  await expect(facilityPanel).toHaveAttribute('data-facility-fallback', 'true');
  await expect(facilityPanel.getByText('Facility category', { exact: false })).toHaveCount(0);
  await expect(facilityPanel.getByRole('button', { name: 'Amend', exact: true })).toHaveCount(0);
  await expect(facilityPanel).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(facilityPanel).toHaveCSS('border-top-width', '1px');
  await expect(facilityPanel).not.toHaveCSS('box-shadow', 'none');
  // W15 field parity: Pipeline-style vertical labels, separators and
  // responsive information grid remain available for operational-only readers.
  const facilityFields = facilityPanel.locator('.record-fields');
  await expect(facilityFields).toBeVisible();
  const firstFacilityField = facilityFields.locator(':scope > div').first();
  await expect(firstFacilityField).toHaveCSS('flex-direction', 'column');
  await expect(firstFacilityField).toHaveCSS('border-bottom-width', '1px');
  await expect(firstFacilityField.locator('dd')).toHaveCSS('font-weight', '650');
  await expect(page.locator('.facility-information').getByText('Represented 1', { exact: true })).toHaveCount(0);
  await expect(page.locator('.facility-information').getByText('Represented 2', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Back to Network', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(filter).toHaveValue(represented[1].scopeId);
  await expect(choosePipeline(page)).toHaveValue('2');
  await expect(map.getByRole('link', { name: 'Station: Company facility 1', exact: true })).toBeVisible();
  await facilityMarker.click();
  await expect(page).toHaveURL(/\/network\/assets\/facility(?:%3A|:)1$/i);
  await expect(page.getByRole('heading', { level: 1, name: 'Company facility 1', exact: true })).toBeVisible();
  await page.goBack();
  await expect(filter).toHaveValue(represented[1].scopeId);
  await expect(choosePipeline(page)).toHaveValue('2');
});

for (const denyAt of ['list', 'continuation', 'geometry', 'detail'] as const) {
  test('company Network denial clears authority at ' + denyAt, async ({ page }) => {
    await companySession(page);
    const item = { ...mapPipeline('1', 'Protected route'), systemScopeId: represented[0].scopeId };
    let denial = false;
    await page.route('**' + api + '/network/pipelines?*', route => {
      const after = new URL(route.request().url()).searchParams.get('afterId');
      if (denyAt === 'list' || (denyAt === 'continuation' && after)) { denial = true; return route.fulfill({ status: 403 }); }
      return route.fulfill({ json: { ...companyContext([item.systemScopeId]), items: [item], nextAfterId: denyAt === 'continuation' ? '1' : null } });
    });
    await page.route('**' + api + '/network/assets?*', route => route.fulfill({ json: { ...companyContext([]), items: [], nextAfterId: null } }));
    await page.route('**' + api + '/network/pipelines/*/geometry?*', route => {
      if (denyAt === 'geometry') { denial = true; return route.fulfill({ status: 403 }); }
      return route.fulfill({ json: { ...routeGeometry(companyScope, item, [mapSegment('1', 'Protected reach', [2, 3])]), ...companyContext([item.systemScopeId]) } });
    });
    await page.route('**' + workspaceNetwork + '/assets/*', route => { denial = true; return route.fulfill({ status: 403 }); });
    await signIn(page);
    if (denyAt === 'detail') await openPath(page, '/network/assets/facility:999');
    else await openResource(page, companyScope);
    await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
    expect(denial).toBe(true);
    await expect(page.locator('.gis-facility, .gis-route-label')).toHaveCount(0);
    await expect(picker(page)).toHaveCount(0);
  });
}

test('rejects company geometry with mismatched system membership and retains verified routes', async ({ page }) => {
  await companySession(page);
  const items = [
    { ...mapPipeline('1', 'Verified route'), systemScopeId: represented[0].scopeId },
    { ...mapPipeline('2', 'Mismatched route'), systemScopeId: represented[1].scopeId },
  ];
  await page.route('**' + api + '/network/pipelines?*', route => route.fulfill({ json: {
    ...companyContext(items.map(row => row.systemScopeId)), items, nextAfterId: null,
  } }));
  await page.route('**' + api + '/network/assets?*', route => route.fulfill({ json: { ...companyContext([]), items: [], nextAfterId: null } }));
  await page.route('**' + api + '/network/pipelines/*/geometry?*', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    const item = { ...items[Number(id) - 1], systemScopeId: represented[0].scopeId };
    return route.fulfill({ json: { ...routeGeometry(companyScope, item, [mapSegment(id, 'Reach ' + id, [2, 3])]), ...companyContext([item.systemScopeId]) } });
  });
  await signIn(page);
  await openResource(page, companyScope);
  await expect(page.getByText('Showing 1 of 2 routes.')).toBeVisible();
  await page.getByText('Map details', { exact: true }).click();
  await expect(page.getByText('Read failed or denied: 1', { exact: true })).toBeVisible();
  await expect(page.locator('.gis-route-label')).toHaveCount(1);
});

for (const defect of ['repeat final page', 'missing context', 'wrong scope', 'duplicate IDs'] as const) {
  test('rejects malformed company pipeline page: ' + defect, async ({ page }) => {
    await companySession(page);
    const item = { ...mapPipeline('1', 'Current route'), systemScopeId: represented[0].scopeId };
    await page.route('**' + api + '/network/pipelines?*', route => {
      const after = new URL(route.request().url()).searchParams.get('afterId');
      const payload = { ...companyContext([item.systemScopeId]), items: [item], nextAfterId: null as string | null };
      if (defect === 'repeat final page' && !after) payload.nextAfterId = '1';
      if (defect === 'missing context') payload.systemContexts = [];
      if (defect === 'wrong scope') payload.scopeId = 'company:20';
      if (defect === 'duplicate IDs') payload.items = [item, item];
      return route.fulfill({ json: payload });
    });
    await page.route('**' + api + '/network/assets?*', route => route.fulfill({ json: { ...companyContext([]), items: [], nextAfterId: null } }));
    await page.route('**' + api + '/network/pipelines/*/geometry?*', route => route.fulfill({ json: { ...routeGeometry(companyScope, item, []), ...companyContext([item.systemScopeId]) } }));
    await signIn(page);
    await openResource(page, companyScope);
      await expect(page.getByRole('alert')).toHaveText('Workspace data could not be loaded.');
    await expect(page.locator('.gis-route-label')).toHaveCount(0);
  });
}

test('discards a late company geometry when switching to an authorized system', async ({ page }) => {
  await companySession(page);
  const item = { ...mapPipeline('1', 'Late company route'), systemScopeId: represented[0].scopeId };
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let settled!: () => void;
  const finished = new Promise<void>(resolve => { settled = resolve; });
  await page.route('**' + api + '/network/pipelines?*', route => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: scope === companyScope ? { ...companyContext([item.systemScopeId]), items: [item], nextAfterId: null } : { ...context(scope), items: [], nextAfterId: null } });
  });
  await page.route('**' + api + '/network/assets?*', route => {
    const scope = new URL(route.request().url()).searchParams.get('scopeId')!;
    return route.fulfill({ json: scope === companyScope ? { ...companyContext([]), items: [], nextAfterId: null } : { ...context(scope), items: [], nextAfterId: null } });
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', async route => {
    await delayed;
    try { await route.fulfill({ json: { ...routeGeometry(companyScope, item, [mapSegment('1', 'Late reach', [2, 3])]), ...companyContext([item.systemScopeId]) } }); }
    catch { /* aborted */ } finally { settled(); }
  });
  await signIn(page);
  const started = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/geometry'));
  await openResource(page, companyScope);
  await started;
  await openResource(page, beta);
  release();
  await finished;
  await expect(page.getByText('No pipelines for this operating scope.')).toBeVisible();
  await expect(page.getByText('Late company route', { exact: true })).toHaveCount(0);
  await expect(page.locator('.gis-route-label')).toHaveCount(0);
});

test('selects only discovered pipeline schematics and keeps endpoint evidence separate', async ({ page }) => {
  const first = mapPipeline('91', 'West pipeline');
  const second = mapPipeline('92', 'East pipeline');
  const reads: (string | null)[] = [];
  await page.route('**' + api + '/network/pipelines?*', route => route.fulfill({ json: {
    ...context(alpha), items: [first, second], nextAfterId: null,
  } }));
  await page.route('**' + api + '/network/schematic?*', route => {
    const id = new URL(route.request().url()).searchParams.get('pipelineId');
    reads.push(id);
    const source = graph(alpha);
    if (id === '92') return route.fulfill({ json: { ...source, pipeline: second, nodes: [], connections: [],
      endpointAttachments: [{ pipelineId: '92', pipelineCode: second.code, pipelineLabel: second.label, assetId: facility.assetId, role: 'ARRIVAL' }] } });
    return route.fulfill({ json: { ...source, pipeline: id ? first : null,
      connections: source.connections.map(edge => ({ ...edge, pipelineId: '91' })) } });
  });
  await signIn(page, '/network?view=schematic');
  await openResource(page, alpha);
  const selection = page.getByRole('combobox', { name: 'Schematic selection' });
  await expect(selection.getByRole('option')).toHaveCount(3);
  await selection.selectOption('91');
  await expect(page.getByRole('list', { name: 'Network connections' })).toContainText('LINK');
  await expect(page.getByRole('link', { name: 'Inspect physical composition' })).toHaveAttribute('href', '/network/pipelines/91/schematic');
  await selection.selectOption('92');
  await expect(page.getByRole('heading', { name: 'Recorded endpoint declarations' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Network connections' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Connected facilities' })).toBeVisible();
  expect(reads).toEqual([null, '91', '92']);
});

test('restores a later-page schematic selection through browser history after keyboard inspection', async ({ page }) => {
  const first = mapPipeline('91', 'First pipeline');
  const second = mapPipeline('92', 'Second pipeline');
  const cursors: (string | null)[] = [];
  const projections: (string | null)[] = [];
  await page.route('**' + api + '/network/pipelines?*', route => {
    const cursor = new URL(route.request().url()).searchParams.get('afterId');
    cursors.push(cursor);
    return route.fulfill({ json: {
      ...context(alpha), items: cursor ? [second] : [first], nextAfterId: cursor ? null : first.pipelineId,
    } });
  });
  await page.route('**' + api + '/network/schematic?*', route => {
    const id = new URL(route.request().url()).searchParams.get('pipelineId');
    projections.push(id);
    const source = graph(alpha);
    if (!id) return route.fulfill({ json: source });
    expect(id).toBe(second.pipelineId);
    return route.fulfill({ json: { ...source, pipeline: second,
      connections: source.connections.map(edge => ({ ...edge, pipelineId: id })),
    } });
  });
  await page.route('**' + workspaceNetwork + '/assets/*', route => {
    expect(decodeURIComponent(new URL(route.request().url()).pathname)).toBe(workspaceNetwork + '/assets/' + facility.assetId);
    return route.fulfill({ json: resourceAsset(facility) });
  });

  await signIn(page, '/network?view=schematic');
  await openResource(page, alpha);
  const diagram = page.getByRole('region', { name: 'Network schematic' });
  const selection = page.getByRole('combobox', { name: 'Schematic selection' });
  await expect(diagram).toBeVisible();
  await page.getByRole('button', { name: 'Load more pipelines' }).click();
  await selection.selectOption(second.pipelineId);
  await diagram.getByRole('link', { name: /Alpha station node/ }).press('Enter');
  await expect(page.getByRole('heading', { name: facility.label, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to Network', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(selection).toHaveValue(second.pipelineId);
  await expect(page.getByRole('link', { name: facility.label, exact: true })).toBeVisible();
  expect(cursors).toEqual([null, '91', null, '91']);
  expect(projections).toEqual([null, '92', '92']);
});

const sharedMapApi = api + '/network/map';
const sharedMapRegion = (page: Page) => page.getByRole('region', { name: 'Geographic company network' });

// Zoom-band updates rebuild the DOM markers. Resolve the current locator and read
// the rectangle in one browser-side operation rather than sampling a stale handle.
type MapBox = { x: number; y: number; width: number; height: number };
async function readMapBox(locator: Locator): Promise<MapBox | null> {
  return locator.evaluateAll(nodes => {
    if (nodes.length !== 1 || !nodes[0].isConnected) return null;
    const node = nodes[0];
    const { x, y, width, height } = node.getBoundingClientRect();
    const visibility = getComputedStyle(node).visibility;
    return width > 0 && height > 0 && visibility !== 'hidden' && visibility !== 'collapse' &&
      [x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : null;
  });
}
async function captureMapBox(locator: Locator): Promise<MapBox> {
  const sample: { box: MapBox | null } = { box: null };
  await expect.poll(async () => {
    sample.box = await readMapBox(locator);
    return sample.box !== null;
  }, { message: 'Wait for one connected, visible map element before sampling its position' }).toBe(true);
  if (!sample.box) throw new Error('Missing map element bounds');
  return sample.box;
}
async function expectMapPosition(locator: Locator, before: MapBox) {
  await expect.poll(async () => {
    const after = await readMapBox(locator);
    return after ? Math.max(Math.abs(after.x - before.x), Math.abs(after.y - before.y)) : Infinity;
  }, { message: 'Preserve the rendered map position on both axes' }).toBeLessThan(.5);
}
async function expectOnlyMapIdentity(locator: Locator, attribute: 'data-asset-id' | 'data-pipeline-id', identity: string) {
  // Count and identity are sampled atomically: no strict-mode read of an
  // intermediate ordinary projection, and an incorrect/extra marker still fails.
  await expect.poll(() => locator.evaluateAll((nodes, name) =>
    nodes.map(node => node.getAttribute(name)), attribute)).toEqual([identity]);
}


async function ensureMapPanel(page: Page, name: string) {
  const trigger = page.getByRole('button', { name, exact: true });
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  return trigger;
}

async function retryCompanyMap(page: Page) {
  await ensureMapPanel(page, 'Filters');
  await page.getByRole('region', { name: 'Filters', exact: true }).getByRole('button', { name: 'Retry map', exact: true }).click();
}

async function expectMapFeedback(page: Page, message: string) {
  const tool = /satellite|imagery|coverage is incomplete/i.test(message) ? 'Basemap' :
    /asset access|unavailable to your account/i.test(message) ? 'Find map assets' : 'Filters';
  const trigger = page.getByRole('button', { name: tool, exact: true });
  const wasOpen = await trigger.getAttribute('aria-expanded') === 'true';
  await ensureMapPanel(page, tool);
  const panel = page.locator('[id="' + await trigger.getAttribute('aria-controls') + '"]');
  await expect(panel.getByText(message, { exact: false })).toBeVisible();
  await expect(page.locator('.company-map-notices, .company-map-feedback')).toHaveCount(0);
  await expect(page.locator('.company-map-attribution')).toBeVisible();
  if (!wasOpen) await trigger.press('Escape');
}

// Read the actual camera zoom reported by the landing map, not a guessed zoom level.
async function landingZoom(page: Page) {
  const map = page.locator('.company-map-frame .gis-map');
  await expect(map).toHaveAttribute('data-map-zoom', /[0-9]/);
  return Number(await map.getAttribute('data-map-zoom'));
}
async function zoomLandingAtLeast(page: Page, minimum: number) {
  const zoom = page.getByRole('button', { name: /^(Zoom in|Zoom avant|تكبير)$/ });
  for (let i = 0; i < 16 && await landingZoom(page) < minimum; i++) await zoom.click();
  expect(await landingZoom(page)).toBeGreaterThanOrEqual(minimum);
}
async function zoomLandingBelow(page: Page, threshold: number) {
  const zoom = page.getByRole('button', { name: /^(Zoom out|Zoom arrière|تصغير)$/ });
  for (let i = 0; i < 16 && await landingZoom(page) >= threshold; i++) await zoom.click();
  expect(await landingZoom(page)).toBeLessThan(threshold);
}

const sharedPipeline = (pipelineId: string) => ({ pipelineId, code: 'PIPE_' + pipelineId, label: 'Shared pipeline ' + pipelineId, pipelineTypeCode: null, productCode: null });
const sharedGeometry = (pipelineId: string) => ({
  pipelineId, horizontalReference: null,
  segments: [
    { points: [{ latitudeDeg: 33.8, longitudeDeg: 1.9 }, { latitudeDeg: 34, longitudeDeg: 2 }] },
    { points: [] },
    { points: [{ latitudeDeg: 34.1, longitudeDeg: 2.1 }, { latitudeDeg: 34.2, longitudeDeg: 2.2 }] },
  ],
});

test('opens the company map at the workspace root and loads both lists without an operating scope', async ({ page }) => {
  const pipelineCursors: (string | null)[] = [];
  const facilityCursors: (string | null)[] = [];
  const firstId = '9007199254740993';
  let inFlight = 0;
  let peak = 0;
  let complete = 0;
  let startGeometry: () => void = () => {};
  const geometryGate = new Promise<void>(resolve => { startGeometry = resolve; });
  await page.route('**' + sharedMapApi + '/pipelines*', async route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.has('scopeId')).toBe(false);
    const afterId = url.searchParams.get('afterId');
    pipelineCursors.push(afterId);
    await route.fulfill({ json: afterId ? {
      items: ['9007199254740994', '9007199254740995', '9007199254740996', '9007199254740997'].map(sharedPipeline),
      nextAfterId: null,
    } : { items: [sharedPipeline(firstId)], nextAfterId: firstId } });
  });
  await page.route('**' + sharedMapApi + '/facilities*', async route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.has('scopeId')).toBe(false);
    const afterId = url.searchParams.get('afterId');
    facilityCursors.push(afterId);
    await route.fulfill({ json: afterId ? {
      items: [{ assetId: 'facility:32', code: 'FAC_32', facilityTypeCode: null, facilityTypeLabel: 'Unclassified', facilityCategory: null, station: false, terminal: false, markerKind: 'other', productCodes: [], label: 'Unlocated facility', location: null }], nextAfterId: null,
    } : { items: [{ assetId: 'facility:31', code: 'FAC_31', facilityTypeCode: null, facilityTypeLabel: 'Unclassified', facilityCategory: null, station: false, terminal: false, markerKind: 'other', productCodes: [], label: 'Shared facility', location: { latitudeDeg: 34, longitudeDeg: 2 } }], nextAfterId: '31' } });
  });
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', async route => {
    const url = new URL(route.request().url());
    expect(url.search).toBe('');
    peak = Math.max(peak, ++inFlight);
    await geometryGate;
    const pipelineId = url.pathname.split('/').at(-2)!;
    await route.fulfill({ json: pipelineId === firstId ? sharedGeometry(pipelineId) : { ...sharedGeometry(pipelineId), segments: [] } });
    inFlight--;
    complete++;
  });
  await page.setViewportSize({ width: 390, height: 740 });
  try {
    await signIn(page, '/');
    await expect(page).toHaveURL(/\/network\/map$/);
    await expect(page.getByRole('status')).toContainText('Loading the company network');
    await expectMapFeedback(page, 'Loading the company network');
    await expect.poll(() => peak).toBe(4);
  } finally {
    startGeometry();
  }
  const map = sharedMapRegion(page);
  await expect(map.getByRole('button', { name: 'Facility: Shared facility' })).toBeVisible();
  await expect(map.locator('.gis-route-label')).toHaveAccessibleName(new RegExp('Shared pipeline ' + firstId));
  await expect(map.locator('.gis-endpoint')).toHaveCount(2);
  await expect(map.getByRole('link')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Company map', exact: true }).getByRole('combobox')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Some assets have no displayable location or route.');
  await expectMapFeedback(page, 'Some assets have no displayable location or route.');
  expect(pipelineCursors).toEqual([null, firstId]);
  expect(facilityCursors).toEqual([null, '31']);
  expect(complete).toBe(5);
  expect(peak).toBe(4);
  const box = await map.boundingBox();
  expect(box?.width).toBe(390);
  await expect(page.getByRole('region', { name: 'Company inventory', exact: true })).toHaveCount(0);
  expect(box!.height).toBeGreaterThan(600);
  await page.getByRole('button', { name: 'Fit network' }).click();
  await expect(picker(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/network\/map$/);
  await expect(map.getByRole('button', { name: 'Facility: Shared facility' })).toBeVisible();
  expect(pipelineCursors).toHaveLength(2);
  expect(facilityCursors).toHaveLength(2);
  await page.getByRole('button', { name: 'Toggle navigation' }).click();
  const mobileNavigation = page.locator('.mobile-nav');
  await expect(mobileNavigation.getByRole('button', { name: 'Network', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await mobileNavigation.getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page).toHaveURL(/\/overview$/);
});

test('renders an empty company map after direct sign-in and preserves explicit destinations', async ({ page }) => {
  await page.route('**' + sharedMapApi + '/**', route => {
    expect(new URL(route.request().url()).pathname).not.toContain('/inventory');
    return route.fulfill({ json: { items: [], nextAfterId: null } });
  });
  await signIn(page, '/login');
  await expect(page).toHaveURL(/\/network\/map$/);
  await expect(page.getByRole('status')).toContainText('No routes or facilities to show in this region.');
  await expectMapFeedback(page, 'No routes or facilities to show in this region.');
  const filters = await ensureMapPanel(page, 'Filters');
  for (const name of ['Products', 'Facility Types', 'Pipeline Types']) {
    const group = page.getByRole('group', { name, exact: true }).getByRole('checkbox', { name: 'Select all', exact: true });
    await expect(group).toBeDisabled();
    await expect(group).not.toBeChecked();
    await expect(group).toHaveJSProperty('indeterminate', false);
  }
  await filters.press('Escape');
  await expect(page.getByRole('status')).not.toContainText('Some assets have no displayable location or route.');
  await expect(sharedMapRegion(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fit network' })).toBeDisabled();
  await signIn(page, '/overview');
  await expect(page).toHaveURL(/\/overview$/);
});

test('R05.02 authoritative inventory validates counts, survives non-auth failures and clears denied reads', async ({ page }) => {
  const totals = { asOfDate: '2026-12-06', pipelineSystems: 12, pipelines: 34, stations: 5, pumpingStations: 2, compressionStations: 3 };
  const invalidRows = [
    { ...totals, pumpingStations: undefined }, { ...totals, compressionStations: null },
    { ...totals, asOfDate: '2026-02-30' }, { ...totals, pipelines: -1 },
    { ...totals, stations: 5.5 }, { ...totals, pumpingStations: '2' },
    { ...totals, pipelineSystems: Number.MAX_SAFE_INTEGER + 1 },
    { ...totals, stations: 4 }, { ...totals, pumpingStations: Number.MAX_SAFE_INTEGER, compressionStations: 1 },
  ];
  for (const row of invalidRows) {
    expect(() => decodeMapInventory(row)).toThrow();
    expect(() => decodeInventory({ ...row, scopeId: alpha, inletTerminals: 0, outletTerminals: 1 }, alpha)).toThrow();
    expect(() => decodeWorkspaceInventory(responsePage([{ ...row, contextId: alpha, label: 'Alpha', inletTerminals: 0, outletTerminals: 1 }]))).toThrow();
  }
  expect(decodeMapInventory(emptyMapInventory)).toEqual(emptyMapInventory);
  const fixture = await classifiedMapFixture(page);
  let mode: 'ready' | 'unavailable' | 'invalid' | 'denied' = 'ready';
  let requests = 0;
  let delayNext = false;
  let releaseOld = () => {};
  const oldGate = new Promise<void>(resolve => { releaseOld = resolve; });
  let oldStarted = () => {};
  const oldPending = new Promise<void>(resolve => { oldStarted = resolve; });
  const inventoryRequests: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === sharedMapApi + '/inventory') inventoryRequests.push(request.url()); });
  await page.route('**' + sharedMapApi + '/places?*', async route => {
    requests++;
    expect(route.request().method()).toBe('GET');
    expect(route.request().headers().authorization).toBe('Bearer fixture-workspace-token');
    const language = new URL(route.request().url()).searchParams.get('language');
    const place = { pointId: '99', kind: 'CITY', priority: 100, label: language === 'ar' ? 'مدينة حديثة' : 'Current locality',
      location: { latitudeDeg: 34.18, longitudeDeg: 2.18 } };
    if (delayNext) {
      delayNext = false;
      oldStarted();
      await oldGate;
      return route.fulfill({ json: responsePage([{ ...place, label: 'Old locale locality' }]) }).catch(() => {});
    }
    return route.fulfill(mode === 'ready' ? { json: responsePage([place]) } : mode === 'invalid'
      ? { json: responsePage([{ ...place, priority: 101 }]) } : { status: mode === 'denied' ? 403 : 503 });
  });
  await signIn(page, '/login');
  const map = page.locator('.company-map-frame .gis-map');
  const strip = page.locator('.company-map-inventory');
  await expect(strip).toHaveCount(0);
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  const filters = await ensureMapPanel(page, 'Filters');
  await page.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true }).uncheck();
  await filters.press('Escape');
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  expect(requests).toBe(1);
  const basemap = await ensureMapPanel(page, 'Basemap');
  await page.getByRole('button', { name: 'Standard', exact: true }).click();
  await basemap.press('Escape');
  expect(requests).toBe(1);
  mode = 'unavailable';
  fixture.setPartial(true);
  await openPath(page, '/overview');
  await expect(strip).toHaveCount(0);
  await openPath(page, '/network/map');
  await expect(page.getByRole('status')).toContainText('Geographic reference data is unavailable.');
  await expect(map.locator('.gis-route-label')).not.toHaveCount(0);
  mode = 'invalid';
  await retryCompanyMap(page);
  await expect(page.getByRole('status')).toContainText('Geographic reference data is unavailable.');
  await expect(map.locator('.gis-place[data-point-id="99"]')).toHaveCount(0);
  mode = 'ready';
  fixture.setPartial(false);
  await retryCompanyMap(page);
  await expect(map.locator('.gis-route-label')).not.toHaveCount(0);
  await zoomLandingAtLeast(page, 8);
  await expect(map.locator('.gis-place[data-point-id="99"]')).toContainText('Current locality');
  delayNext = true;
  try {
    await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('fr');
    await oldPending;
    await expect(map.locator('.gis-place[data-point-id="99"]')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Langue', exact: true }).selectOption('ar');
    await expect(map.locator('.gis-place[data-point-id="99"]')).toContainText('مدينة حديثة');
    releaseOld();
    await expect(map.locator('.gis-place[data-point-id="99"]')).toContainText('مدينة حديثة');
  } finally { releaseOld(); }
  await expect(map.locator('.gis-place').filter({ hasText: 'Old locale locality' })).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.getByRole('combobox', { name: 'اللغة' }).selectOption('fr');
  await expect(map.locator('.gis-place[data-point-id="99"]')).toContainText('Current locality');
  await page.getByRole('combobox', { name: 'Langue' }).selectOption('en');
  await expect(map.locator('.gis-place[data-point-id="99"]')).toContainText('Current locality');
  mode = 'denied';
  fixture.setPartial(true);
  await openPath(page, '/overview');
  await openPath(page, '/network/map');
  await expect(page.getByRole('status')).toContainText('Company map data is unavailable.');
  await expect(map.locator('.gis-route-label, .gis-facility, .gis-place[data-point-id]')).toHaveCount(0);
  await expect(strip).toHaveCount(0);
  expect(inventoryRequests).toEqual([]);

});

test('reports missing geography when the company has records but nothing drawable', async ({ page }) => {
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: {
    items: [sharedPipeline('1')], nextAfterId: null,
  } }));
  await page.route('**' + sharedMapApi + '/pipelines/1/geometry', route => route.fulfill({ json: {
    ...sharedGeometry('1'), segments: [],
  } }));
  await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: {
    items: [{ assetId: 'facility:31', code: 'FAC_31', facilityTypeCode: null, facilityTypeLabel: 'Unclassified', facilityCategory: null, station: false, terminal: false, markerKind: 'other', productCodes: [], label: 'Unlocated facility', location: null }], nextAfterId: null,
  } }));
  await signIn(page, '/login');
  const status = page.getByRole('status');
  await expect(status).toContainText('Some assets have no displayable location or route.');
  await expect(status).not.toContainText('No routes or facilities to show in this region.');
  await expect(sharedMapRegion(page).locator('.gis-route-label, .gis-facility')).toHaveCount(0);
  const filters = await ensureMapPanel(page, 'Filters');
  await expect(page.getByRole('group', { name: 'Facility Types', exact: true }).getByRole('checkbox', { name: 'Select all', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Facility: Unclassified/ })).toBeChecked();
  await filters.press('Escape');
  await expect(page.getByRole('button', { name: 'Fit network' })).toBeDisabled();
});

test('loads all facility pages beyond the former cap while preserving pipeline limits', async ({ page }) => {
  test.setTimeout(90_000);
  const cursors: (string | null)[] = [];
  const pipelineCursors: (string | null)[] = [];
  let count = 1002;
  let limitPipelines = false;
  const first = 9007199254740993n;
  const idAt = (index: number) => String(first + BigInt(index));
  const row = (index: number) => ({
    assetId: 'facility:' + idAt(index), code: 'FAC_' + index,
    facilityTypeCode: 'PROD', facilityTypeLabel: 'Production site', facilityCategory: { code: 'PRODUCTION', label: 'Production' },
    station: false, terminal: false, markerKind: 'other', productCodes: [], label: 'Shared facility ' + index,
    location: index === 0 || index === 1000 ? { latitudeDeg: 34 + (index === 0 ? 0 : 0.1), longitudeDeg: 2 } : null,
  });
  await page.route('**' + sharedMapApi + '/pipelines*', route => {
    const cursor = new URL(route.request().url()).searchParams.get('afterId');
    pipelineCursors.push(cursor);
    if (!limitPipelines) return route.fulfill({ json: { items: [], nextAfterId: null } });
    const id = String(Number(cursor) + 1);
    return route.fulfill({ json: { items: [sharedPipeline(id)], nextAfterId: id } });
  });
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    return route.fulfill({ json: sharedGeometry(id) });
  });
  await page.route('**' + sharedMapApi + '/facilities*', route => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('language')).toBe('en');
    expect(params.has('scopeId')).toBe(false);
    const cursor = params.get('afterId');
    cursors.push(cursor);
    const offset = cursor === null ? 0 : Number(BigInt(cursor) - first + 1n);
    const items = Array.from({ length: Math.min(50, Math.max(0, count - offset)) }, (_, i) => row(offset + i));
    return route.fulfill({ json: { items, nextAfterId: offset + items.length < count ? idAt(offset + items.length - 1) : null } });
  });
  await signIn(page, '/login');
  const status = page.getByRole('status');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-facility[data-asset-id="facility:' + idAt(1000) + '"]')).toHaveCount(1, { timeout: 20_000 });
  await expect(map.locator('.gis-facility')).toHaveCount(2);
  await expect(status).not.toContainText('Map coverage is limited.');
  const search = page.getByRole('button', { name: 'Find map assets', exact: true });
  await search.click();
  await page.getByRole('searchbox', { name: 'Name or code' }).fill('FAC_1001');
  const last = page.getByRole('region', { name: 'Find map assets', exact: true }).getByRole('listitem');
  await expect(last).toHaveAttribute('data-candidate-key', 'facility:' + idAt(1001));
  await expect(last.getByText('No map location', { exact: true })).toBeVisible();
  expect(cursors).toEqual([null, ...Array.from({ length: 20 }, (_, i) => idAt((i + 1) * 50 - 1))]);
  await search.press('Escape');

  // Remount the same authorized route for the exact page-size boundaries.
  for (const total of [0, 50, 51, 1001]) {
    count = total;
    cursors.length = 0;
    await openPath(page, '/overview');
    await expect(map).toHaveCount(0);
    await openPath(page, '/network/map');
    if (total === 0) {
      await expect(status).toContainText('No routes or facilities to show in this region.');
    } else {
      await expect(map.locator('.gis-facility')).toHaveCount(total === 1001 ? 2 : 1);
      await expect(status).not.toContainText('Map coverage is limited.');
    }
    expect(cursors).toEqual([null, ...Array.from({ length: Math.max(0, Math.ceil(total / 50) - 1) }, (_, i) => idAt((i + 1) * 50 - 1))]);
  }
  count = 50;
  limitPipelines = true;
  pipelineCursors.length = 0;
  cursors.length = 0;
  await openPath(page, '/overview');
  await expect(map).toHaveCount(0);
  await openPath(page, '/network/map');
  await expect(status).toContainText('Map coverage is limited.', { timeout: 20_000 });
  await expect(map.locator('.gis-facility')).toHaveCount(1);
  expect(cursors).toEqual([null]);
  expect(pipelineCursors).toEqual([null, ...Array.from({ length: 19 }, (_, i) => String(i + 1))]);
});

test('reports limited company map coverage and admits only whole routes at the point budget', async ({ page }) => {
  const geometryRequests: string[] = [];
  const pointCounts = new Map([['1', 9000], ['2', 9000], ['3', 3000], ['4', 2000], ['5', 2]]);
  await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: {
    items: [], nextAfterId: null,
  } }));
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: {
    items: Array.from(pointCounts.keys(), sharedPipeline), nextAfterId: null,
  } }));
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => {
    const pipelineId = new URL(route.request().url()).pathname.split('/').at(-2)!;
    geometryRequests.push(pipelineId);
    const points = Array.from({ length: pointCounts.get(pipelineId)! }, (_, index) => ({
      latitudeDeg: 34 + Number(pipelineId) / 10,
      longitudeDeg: 2 + index / 100_000,
    }));
    return route.fulfill({ json: { ...sharedGeometry(pipelineId), segments: [{ points }] } });
  });
  await signIn(page, '/login');
  const status = page.getByRole('status');
  await expect(status).toContainText('Map coverage is limited.');
  await expect(status).not.toContainText('No routes or facilities to show in this region.');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(3);
  for (const id of ['1', '2', '4']) await expect(map.locator('.gis-route-label[data-pipeline-id="' + id + '"]')).toHaveAccessibleName(new RegExp('Shared pipeline ' + id));
  await expect(map.locator('.gis-endpoint[data-pipeline-id="4"]')).toHaveCount(2);
  await expect(map.locator('.gis-endpoint[data-pipeline-id="3"]')).toHaveCount(0);
  expect(geometryRequests.sort()).toEqual(['1', '2', '3', '4']);
});

test('reports a partial map read and clears the whole batch on denial during a retry', async ({ page }) => {
  let mode: 'partial' | 'denied' | 'success' = 'partial';
  let release: () => void = () => {};
  const siblingGate = new Promise<void>(resolve => { release = resolve; });
  let siblingStarted: () => void = () => {};
  const siblingRequest = new Promise<void>(resolve => { siblingStarted = resolve; });
  test.setTimeout(90_000);
  let facilityMode: 'terminal' | 'duplicate' | 'regression' | 'badCursor' | 'failed' | 'denied' | 'recover' = 'terminal';
  const facilityCursors: (string | null)[] = [];
  let releasePlace = () => {};
  const placeGate = new Promise<void>(resolve => { releasePlace = resolve; });
  let placeStarted = () => {};
  const placePending = new Promise<void>(resolve => { placeStarted = resolve; });
  await page.route('**' + sharedMapApi + '/places?*', async route => {
    const blocked = facilityMode === 'denied';
    if (blocked) { placeStarted(); await placeGate; }
    await route.fulfill({ json: { items: [], nextAfterId: null } }).catch(error => { if (!blocked) throw error; });
  });
  const facilityRow = (id: string) => ({
    assetId: 'facility:' + id, code: 'FAC_' + id, facilityTypeCode: null,
    facilityTypeLabel: 'Unclassified', facilityCategory: null, station: false, terminal: false, markerKind: 'other', productCodes: [],
    label: id === '31' ? 'Shared facility' : 'Later facility ' + id,
    location: { latitudeDeg: id === '31' ? 34 : 34.1, longitudeDeg: 2 },
  });
  await page.route('**' + sharedMapApi + '/facilities?*', async route => {
    const cursor = new URL(route.request().url()).searchParams.get('afterId');
    facilityCursors.push(cursor);
    if (cursor === null) return route.fulfill({ json: {
      items: [facilityRow('31')], nextAfterId: facilityMode === 'terminal' ? null : '31',
    } });
    if (facilityMode === 'denied') { await placePending; return route.fulfill({ status: 403 }); }
    if (facilityMode === 'failed') return route.fulfill({ status: 503 });
    if (facilityMode === 'duplicate') return route.fulfill({ json: { items: [facilityRow('32'), facilityRow('32')], nextAfterId: '32' } });
    if (facilityMode === 'regression') return route.fulfill({ json: { items: [facilityRow('30')], nextAfterId: '30' } });
    if (facilityMode === 'badCursor') return route.fulfill({ json: { items: [facilityRow('32')], nextAfterId: '31' } });
    return route.fulfill({ json: { items: [facilityRow('32')], nextAfterId: null } });
  });
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: {
    items: [sharedPipeline('1'), sharedPipeline('2')], nextAfterId: null,
  } }));
  await page.route('**' + sharedMapApi + '/pipelines/1/geometry', async route => {
    if (mode === 'denied') {
      siblingStarted();
      await siblingGate;
    }
    await route.fulfill({ json: sharedGeometry('1') }).catch(error => {
      if (mode !== 'denied') throw error;
    });
  });
  await page.route('**' + sharedMapApi + '/pipelines/2/geometry', async route => {
    if (mode === 'denied') await siblingRequest;
    await route.fulfill(mode === 'success' ? { json: sharedGeometry('2') } : { status: mode === 'partial' ? 503 : 403 });
  });
  try {
    await signIn(page, '/login');
    const map = sharedMapRegion(page);
    await expect(map.getByRole('button', { name: 'Facility: Shared facility' })).toBeVisible();
    await expect(map.locator('.gis-route-label')).toHaveAccessibleName(/Shared pipeline 1/);
    await expect(page.getByRole('status')).toContainText('Some map data could not be loaded.');
    await expectMapFeedback(page, 'Some map data could not be loaded.');
    mode = 'success';
    for (const failure of ['duplicate', 'regression', 'badCursor', 'failed'] as const) {
      facilityMode = failure;
      facilityCursors.length = 0;
      await retryCompanyMap(page);
      await expect(page.getByRole('status')).toContainText('Some map data could not be loaded.');
      await expect(map.locator('.gis-facility')).toHaveCount(1);
      await expect(map.locator('.gis-facility[data-asset-id="facility:32"]')).toHaveCount(0);
      expect(facilityCursors).toEqual([null, '31']);
    }
    facilityMode = 'recover';
    facilityCursors.length = 0;
    await retryCompanyMap(page);
    await expect(map.locator('.gis-facility')).toHaveCount(2);
    expect(facilityCursors).toEqual([null, '31']);
    await expect(page.getByRole('status')).toHaveCount(0);
    facilityMode = 'denied';
    const placeAborted = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === sharedMapApi + '/places');
    await openPath(page, '/overview');
    await expect(map).toHaveCount(0);
    await openPath(page, '/network/map');
    await expect(page.getByRole('status')).toContainText('Company map data is unavailable.');
    await placeAborted;
    releasePlace();
    await expect(map.locator('.gis-route-label, .gis-facility')).toHaveCount(0);
    facilityMode = 'terminal';
    mode = 'denied';
    const aborted = page.waitForEvent('requestfailed', request =>
      new URL(request.url()).pathname === sharedMapApi + '/pipelines/1/geometry');
    await retryCompanyMap(page);
    await expect(page.getByRole('status')).toContainText('Company map data is unavailable.');
    await expectMapFeedback(page, 'Company map data is unavailable.');
    await aborted;
    release();
    await expect(map.locator('.gis-route-label, .gis-facility')).toHaveCount(0);
  } finally {
    releasePlace();
    release();
  }
});

async function classifiedMapFixture(page: Page) {
  const requests: string[] = [];
  const locales: string[] = [];
  let malformed = false;
  let partial = false;
  let denied = false;
  await page.route('**' + sharedMapApi + '/pipelines', route => {
    requests.push('pipelines');
    return route.fulfill({ json: { items: [
      { ...sharedPipeline('1'), pipelineTypeCode: 'GAS_TRANSMISSION', productCode: 'GN', operationalStatusCode: 'IN_SERVICE' },
      { ...sharedPipeline('2'), pipelineTypeCode: 'LIQUID_TRANSMISSION', productCode: 'PB', operationalStatusCode: 'MAINTENANCE' },
      { ...sharedPipeline('3'), pipelineTypeCode: 'CS', productCode: 'COND', operationalStatusCode: 'REDUCED' },
      { ...sharedPipeline('4'), pipelineTypeCode: 'OTHER', productCode: 'GPL', operationalStatusCode: 'STOPPED' },
      { ...sharedPipeline('5'), pipelineTypeCode: null, productCode: 'NEW_PRODUCT', operationalStatusCode: 'EMERGENCY' },
      sharedPipeline('6'),
      { ...sharedPipeline('7'), pipelineTypeCode: 'UNDRAWABLE', productCode: 'UNLOCATED_PRODUCT' },
    ].map(row => malformed ? { ...row, productCode: 42 } : row), nextAfterId: null } });
  });
  await page.route('**' + sharedMapApi + '/facilities?*', route => {
    requests.push('facilities');
    const language = new URL(route.request().url()).searchParams.get('language')!;
    locales.push(language);
    return route.fulfill({ json: { items: [
      { assetId: 'facility:31', code: 'FAC_31', label: 'Multi product', facilityTypeCode: 'CS', facilityTypeLabel: language === 'fr' ? 'Station de compression' : language === 'ar' ? 'محطة ضغط' : 'Compression station', facilityCategory: { code: 'TRANSPORT', label: 'Transport' }, station: true, terminal: false, markerKind: 'compressor', productCodes: ['COND', 'PB'], location: { latitudeDeg: 34.15, longitudeDeg: 2.12 } },
      { assetId: 'facility:32', code: 'FAC_32', label: 'Blue pump', facilityTypeCode: 'PS', facilityTypeLabel: 'Pumping station', facilityCategory: { code: 'TRANSPORT', label: 'Transport' }, station: true, terminal: false, markerKind: 'pump', productCodes: ['GPL'], location: { latitudeDeg: 34.22, longitudeDeg: 2.25 } },
      { assetId: 'facility:33', code: 'FAC_33', label: 'Unknown product', facilityTypeCode: 'DT', facilityTypeLabel: 'Distribution terminal', facilityCategory: { code: 'TRANSFORMATION', label: 'Transformation' }, station: false, terminal: true, markerKind: 'terminal', productCodes: ['NEW_PRODUCT'], location: { latitudeDeg: 34.3, longitudeDeg: 2.4 } },
      { assetId: 'facility:34', code: 'FAC_34', label: 'Unclassified', facilityTypeCode: null, facilityTypeLabel: 'Unclassified', facilityCategory: null, station: false, terminal: false, markerKind: 'other', productCodes: [], location: { latitudeDeg: 34.4, longitudeDeg: 2.6 } },
      { assetId: 'facility:35', code: 'FAC_35', label: 'Unlocated', facilityTypeCode: 'MISSING_LOCATION', facilityTypeLabel: 'Production site', facilityCategory: { code: 'PRODUCTION', label: 'Production' }, station: false, terminal: false, markerKind: 'other', productCodes: ['UNLOCATED_PRODUCT'], location: null },
    ], nextAfterId: null } });
  });
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    requests.push(id);
    if (id === '7' && denied) return route.fulfill({ status: 403 });
    if (id === '7' && partial) return route.fulfill({ status: 503 });
    const raw = sharedGeometry(id);
    const x = Number(id) * .04;
    return route.fulfill({ json: { ...raw, horizontalReference: id === '1' ? 'EPSG:4326' : null,
      segments: id === '7' ? [] : [{ points: [
        { latitudeDeg: 34 + x, longitudeDeg: 2 }, { latitudeDeg: 34 + x, longitudeDeg: 2.2 + x },
      ] }] } });
  });
  return { requests, locales, setMalformed: (value: boolean) => { malformed = value; }, setPartial: (value: boolean) => { partial = value; },
    setDenied: (value: boolean) => { denied = value; } };
}

test('filters the authorized company map by recorded products and namespaced types without reloading or moving the camera', async ({ page }) => {
  test.setTimeout(60_000);
  const sample = (category: string | null, code: string | null): FacilityClassification => ({
    facilityCategory: category === null ? null : { code: category, label: 'Shared' },
    facilityTypeCode: code, facilityTypeLabel: 'Same', productCodes: ['GN'],
    station: false, terminal: false, markerKind: 'other',
  });
  const first = sample('NEW_A', 'X'), second = sample('NEW_B', 'X');
  const missing = sample(null, null), literal = sample(null, 'NULL');
  const grouped = facilityGroups(layerChoices([], [first, second, first, missing, literal]));
  expect(grouped.map(group => [group.code, group.children.length])).toEqual([['NEW_A', 1], ['NEW_B', 1], [null, 2]]);
  const hidden = new Set([grouped[0].children[0].key, grouped[2].children.find(child => child.code === null)!.key]);
  expect([first, second, missing, literal].map(row => facilityVisible(row, hidden))).toEqual([false, true, false, true]);
  const fixture = await classifiedMapFixture(page);
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  await expect(map.locator('.gis-facility')).toHaveCount(4);
  const trigger = page.getByRole('button', { name: 'Filters', exact: true });
  const panel = page.getByRole('region', { name: 'Filters', exact: true });
  await trigger.hover();
  await expect(panel).toBeHidden();
  await trigger.click();
  await expect(panel).toBeVisible();
  const checkboxes = panel.getByRole('checkbox');
  for (const item of await checkboxes.all()) await expect(item).toBeChecked();
  const product = (name: string) => panel.getByRole('group', { name: 'Products', exact: true }).getByRole('checkbox', { name, exact: true });
  for (const [id, name, color, rgb] of [
    ['1', 'Natural gas (GN)', '#FF0000', 'rgb(255, 0, 0)'],
    ['2', 'Crude oil (PB)', '#008000', 'rgb(0, 128, 0)'],
    ['3', 'Condensate (COND)', '#FFA500', 'rgb(255, 165, 0)'],
    ['4', 'LPG (GPL)', '#0000FF', 'rgb(0, 0, 255)'],
    ['5', 'NEW_PRODUCT', '#808080', 'rgb(128, 128, 128)'],
    ['6', 'Unclassified', '#808080', 'rgb(128, 128, 128)'],
  ]) {
    await expect(map.locator('.gis-route-label[data-pipeline-id="' + id + '"]')).toHaveAttribute('data-route-color', color);
    await expect(product(name).locator('..').locator('.company-layer-swatch')).toHaveCSS('background-color', rgb);
  }
  for (const [id, pattern] of [['1', 'solid'], ['2', 'short'], ['3', 'long'], ['4', 'dot'], ['5', 'dashdot'], ['6', 'fallback']]) {
    await expect(map.locator('.gis-route-label[data-pipeline-id="' + id + '"]')).toHaveAttribute('data-status-pattern', pattern);
  }
  await expect(map.locator('.gis-route-label[data-pipeline-id="1"]')).toHaveAttribute('data-approximate', 'false');
  await expect(map.locator('.gis-route-label[data-pipeline-id="2"]')).toHaveAttribute('data-approximate', 'true');
  await expect(map.locator('.gis-route-label[data-pipeline-id="2"]')).toHaveAttribute('data-route-width', '2');
  await expect(map.locator('.gis-route-label[data-pipeline-id="1"]')).toHaveAttribute('data-route-width', '2');
  await expect(panel.getByText('Dashed outer casing:', { exact: false })).toHaveCount(0);
  await expect(panel.locator('.company-status-key')).toHaveCount(0);
  const legendTrigger = page.getByRole('button', { name: 'Legend', exact: true });
  const legend = page.getByRole('region', { name: 'Legend', exact: true });
  await legendTrigger.click();
  await expect(panel).toBeHidden();
  await expect(legend.getByRole('checkbox')).toHaveCount(0);
  await expect(legend.locator('.company-status-key')).toHaveCount(6);
  // P1-04A/04C: the accepted candidate widens the transparent gaps, not the stroke.
  await expect(legend.locator('.company-status-key[data-status-pattern="short"] line')).toHaveAttribute('stroke-dasharray', '4 6');
  await expect(legend.locator('.company-status-key[data-status-pattern="dot"] line')).toHaveAttribute('stroke-dasharray', '0.5 6.5');
  await expect(legend.locator('.company-status-key[data-status-pattern="dashdot"] line')).toHaveAttribute('stroke-dasharray', '8 6 0.5 6');
  await expect(legend.getByText('Natural gas (GN)', { exact: true }).locator('..').locator('.company-layer-swatch')).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await expect(legend.locator('[data-symbol="compressor"]')).toContainText('C');
  await expect(legend.getByText('National capitals')).toBeVisible();
  await expect(legend.locator('[data-capital="true"]')).toHaveText('★');
  await legendTrigger.press('Escape');
  await expect(legendTrigger).toBeFocused();
  await trigger.click();
  await expect(product('UNLOCATED_PRODUCT')).toBeChecked();
  await expect(panel.getByRole('checkbox', { name: 'Pipeline: UNDRAWABLE', exact: true })).toBeChecked();
  const multi = map.getByRole('button', { name: /Multi product.*Compression station.*Condensate.*Crude oil/ });
  await expect(multi.locator('[data-symbol="compressor"]')).toHaveCSS('background-image', /conic-gradient/);
  const blue = map.getByRole('button', { name: /Blue pump.*Pumping station/ });
  await expect(blue.locator('[data-symbol="pump"]')).toHaveCSS('background-color', 'rgb(0, 0, 255)');
  const anchor = map.locator('.gis-route-label[data-pipeline-id="4"]');
  const initial = await captureMapBox(anchor);
  const initialRequests = [...fixture.requests];
  await product('Crude oil (PB)').uncheck();
  await expect(map.locator('[data-pipeline-id="2"]')).toHaveCount(0);
  await expect(multi).toBeVisible();
  await panel.getByRole('checkbox', { name: 'Pipeline: CS', exact: true }).uncheck();
  await expect(map.locator('[data-pipeline-id="3"]')).toHaveCount(0);
  await expect(multi).toBeVisible();
  await panel.getByRole('checkbox', { name: /Facility: Compression station/ }).uncheck();
  await expect(multi).toHaveCount(0);
  const facilityTypes = panel.getByRole('group', { name: 'Facility Types', exact: true });
  const selectTypes = facilityTypes.getByRole('checkbox', { name: 'Select all', exact: true });
  const category = facilityTypes.getByRole('checkbox', { name: 'Transport', exact: true });
  const stations = facilityTypes.getByRole('checkbox', { name: 'Stations', exact: true });
  const disclosure = facilityTypes.getByRole('button', { name: 'Toggle category: Transport' });
  await expect(facilityTypes.getByRole('checkbox', { name: 'Uncategorized', exact: true })).toBeChecked();
  await expect(category).toHaveJSProperty('indeterminate', true);
  await expect(stations).toHaveJSProperty('indeterminate', true);
  await disclosure.press('Enter');
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  await expect(stations).toBeHidden();
  await disclosure.press('Tab');
  await expect(category).toBeFocused();
  await category.press('Space');
  await expect(multi).toBeVisible();
  await category.uncheck();
  await expect(blue).toHaveCount(0);
  await expect(map.locator('[data-asset-id="facility:33"]')).toHaveCount(1);
  await facilityTypes.getByRole('button', { name: 'Collapse all' }).click();
  await expect(facilityTypes.getByRole('checkbox', { name: /Production site/ })).toBeHidden();
  await facilityTypes.getByRole('button', { name: 'Expand all' }).click();
  await expect(stations).not.toBeChecked();
  await stations.check();
  await expect(category).toBeChecked();
  await product('Condensate (COND)').uncheck();
  await expect(multi).toHaveCount(0);
  await product('Condensate (COND)').check();
  await expect(multi).toBeVisible();
  await panel.getByRole('checkbox', { name: /Facility: Compression station/ }).uncheck();
  await expect(selectTypes).toHaveJSProperty('indeterminate', true);
  await expect(facilityTypes.getByRole('checkbox', { name: /Production site/ })).toBeChecked();
  await expect(facilityTypes.getByRole('checkbox', { name: /Distribution terminal/ })).toBeChecked();
  await selectTypes.click();
  await expect(multi).toBeVisible();
  await expect(blue).toBeVisible();
  await selectTypes.uncheck();
  await expect(multi).toHaveCount(0);
  await expect(blue).toHaveCount(0);
  await selectTypes.check();
  await expect(multi).toBeVisible();
  await expect(blue).toBeVisible();
  await expectMapPosition(anchor, initial);
  for (const input of await panel.locator('label:not(.company-layer-parent) > input[type=checkbox]').all()) await input.uncheck();
  await expect(page.getByRole('status')).toContainText('No drawable assets match the selected filters.');
  await expectMapFeedback(page, 'No drawable assets match the selected filters.');
  await expect(page.getByRole('status')).not.toContainText('No routes or facilities to show in this region.');
  await expect(map.locator('.gis-route-label, .gis-endpoint, .gis-facility')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Fit network' })).toBeDisabled();
  await expect(panel.getByText(/Active filters:/)).toBeVisible();
  await expect(page.locator('.company-layer-count, .company-layer-active')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Reset filters' }).click();
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  await expect(map.locator('.gis-facility')).toHaveCount(4);
  expect(fixture.requests).toEqual(initialRequests);
  await expect(map.getByRole('link')).toHaveCount(0);
  await panel.getByRole('checkbox').first().focus();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.press('Enter');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: 'Fit network' }).click();
  await page.getByRole('combobox', { name: 'Language' }).hover();
  await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
  const frenchTrigger = page.getByRole('button', { name: 'Filtres', exact: true });
  await expect(frenchTrigger).toHaveAttribute('aria-expanded', 'false');
  await frenchTrigger.click();
  await expect(page.getByRole('group', { name: 'Produits', exact: true })).toBeVisible();
  const frenchGas = page.getByRole('checkbox', { name: 'Gaz naturel (GN)', exact: true });
  await expect(frenchGas).toBeChecked();
  const frenchMap = page.getByRole('region', { name: 'Réseau géographique de l’entreprise' });
  await expect(frenchMap.locator('.gis-route-label')).toHaveCount(6);
  await expect(frenchMap.getByRole('button', { name: /Multi product.*Station de compression/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tout déplier', exact: true })).toBeVisible();
  await frenchGas.uncheck();
  await expect(frenchMap.locator('.gis-route-label')).toHaveCount(5);
  await expect(frenchMap.locator('[data-pipeline-id="1"]')).toHaveCount(0);
  // Leave the panel pinned while changing locale; pointer movement alone must not close it.
  await page.getByRole('combobox', { name: 'Langue' }).hover();
  await expect(frenchTrigger).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('combobox', { name: 'Langue' }).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const arabicTrigger = page.getByRole('button', { name: 'عوامل التصفية', exact: true });
  await expect(arabicTrigger).toHaveAttribute('aria-expanded', 'false');
  await arabicTrigger.click();
  await expect(page.getByRole('group', { name: 'المنتجات', exact: true })).toBeVisible();
  const arabicGas = page.getByRole('checkbox', { name: 'الغاز الطبيعي (GN)', exact: true });
  await expect(arabicGas).not.toBeChecked();
  const arabicMap = page.getByRole('region', { name: 'الشبكة الجغرافية للشركة' });
  await expect(arabicMap.locator('.gis-route-label')).toHaveCount(5);
  await expect(arabicMap.locator('[data-pipeline-id="1"]')).toHaveCount(0);
  await arabicGas.check();
  await expect(arabicMap.locator('.gis-route-label')).toHaveCount(6);
  await page.setViewportSize({ width: 375, height: 740 });
  await page.getByRole('button', { name: 'طي الكل', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'المحطات', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'توسيع الكل', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'المحطات', exact: true })).toBeChecked();
  expect(await page.locator('.company-layer-panel:visible').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  expect(fixture.locales).toEqual(['en', 'fr', 'ar']);
  expect(fixture.requests.length).toBe(initialRequests.length * 3);
});

test('renders classified line colors, widths and geometry gaps and fits only visible routes', async ({ page }) => {
  // Use long horizontal routes so the browser can distinguish a solid line, an
  // actual missing segment, status dashes and equal widths independently of reference.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: {
    items: [
      { ...sharedPipeline('1'), pipelineTypeCode: 'GAS_TRANSMISSION', productCode: 'GN', operationalStatusCode: 'IN_SERVICE' },
      { ...sharedPipeline('2'), pipelineTypeCode: 'LIQUID_TRANSMISSION', productCode: 'PB', operationalStatusCode: 'MAINTENANCE' },
    ], nextAfterId: null,
  } }));
  await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: { items: [], nextAfterId: null } }));
  const segment = (latitudeDeg: number, from: number, to: number) => ({ points: [
    { latitudeDeg, longitudeDeg: from }, { latitudeDeg, longitudeDeg: to },
  ] });
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    return route.fulfill({ json: { ...sharedGeometry(id),
      horizontalReference: id === '1' ? 'EPSG:4326' : null,
      segments: id === '1' ? [segment(33.5, 1.5, 2.1), { points: [] }, segment(33.5, 2.9, 3.5)]
        : [segment(34.5, 1.5, 3.5)],
    } });
  });
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  const canvas = map.locator('.maplibregl-canvas');
  const fit = page.getByRole('button', { name: 'Fit network', exact: true });
  await expect(map.locator('.gis-route-label')).toHaveCount(2);
  await expect(map.locator('.gis-endpoint')).toHaveCount(4);
  await fit.click();
  const band = async (id: string) => {
    const frame = await captureMapBox(canvas);
    const ends = map.locator('.gis-endpoint[data-pipeline-id="' + id + '"]');
    const start = await captureMapBox(ends.first());
    const end = await captureMapBox(ends.last());
    return { left: start.x + start.width / 2 - frame.x,
      right: end.x + end.width / 2 - frame.x,
      y: start.y + start.height / 2 - frame.y, height: frame.height };
  };
  const red = await band('1');
  const green = await band('2');
  expect(red.right - red.left).toBeGreaterThan(200);
  expect(red.y - green.y).toBeGreaterThan(100);
  // Capture actual WebGL output, not the label's data attributes. Hide only
  // unrelated DOM overlays during the capture so they cannot affect pixel reads.
  const sample = async () => {
    const png = await canvas.screenshot({ scale: 'css', style:
      '.company-map-frame .gis-controls, .company-map-feedback, .gis-place, .gis-route-label, .gis-endpoint, .maplibregl-control-container, .company-map-attribution { visibility: hidden !important; }' });
    return page.evaluate(async ({ base64, red, green }) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob());
      const buffer = document.createElement('canvas');
      buffer.width = image.width; buffer.height = image.height;
      const ctx = buffer.getContext('2d')!;
      ctx.drawImage(image, 0, 0); image.close();
      const pixels = ctx.getImageData(0, 0, buffer.width, buffer.height).data;
      function measure(line: typeof red, from: number, to: number, rgb: number[]) {
        const x0 = Math.ceil(line.left + (line.right - line.left) * from);
        const x1 = Math.floor(line.left + (line.right - line.left) * to);
        let covered = 0, thickness = 0, peakWidth = 0;
        for (let x = x0; x < x1; x++) {
          let matches = 0, integrated = 0;
          const center = Math.round(line.y);
          const bg = Array.from(pixels.slice(((center - 6) * buffer.width + x) * 4, ((center - 6) * buffer.width + x) * 4 + 3));
          const delta = rgb.map((value, c) => value - bg[c]);
          const norm = delta.reduce((n, value) => n + value * value, 0);
          for (let y = center - 6; y <= center + 6; y++) {
            if (x < 0 || y < 0 || x >= buffer.width || y >= buffer.height) continue;
            const i = (y * buffer.width + x) * 4;
            if (rgb.every((value, channel) => Math.abs(pixels[i + channel] - value) < 24)) matches++;
            if (norm > 1000) integrated += Math.max(0, Math.min(1,
              delta.reduce((n, value, c) => n + value * (pixels[i + c] - bg[c]), 0) / norm));
          }
          if (matches) { covered++; thickness += matches; peakWidth = Math.max(peakWidth, integrated); }
        }
        return { coverage: covered / Math.max(1, x1 - x0),
          thickness: thickness / Math.max(1, covered), peakWidth };
      }
      return { left: measure(red, .08, .22, [255, 0, 0]),
        gap: measure(red, .4, .6, [255, 0, 0]),
        right: measure(red, .78, .92, [255, 0, 0]),
        dashed: measure(green, .12, .88, [0, 128, 0]) };
    }, { base64: png.toString('base64'), red, green });
  };
  await expect.poll(async () => {
    const rendered = await sample();
    return {
      solidLeft: rendered.left.coverage > .9,
      solidRight: rendered.right.coverage > .9,
      gap: rendered.gap.coverage < .02,
      dashed: rendered.dashed.coverage > .3 && rendered.dashed.coverage < .92,
      thinEqual: [rendered.left, rendered.right, rendered.dashed].every(line => line.peakWidth >= 1.4 && line.peakWidth <= 2.7) && Math.abs(rendered.left.peakWidth - rendered.dashed.peakWidth) < .8,
    };
  }, { timeout: 15_000 }).toEqual({ solidLeft: true, solidRight: true, gap: true, dashed: true, thinEqual: true });
  const frame = (await canvas.boundingBox())!;
  await page.mouse.move(frame.x + red.left + .15 * (red.right - red.left), frame.y + red.y);
  await expect(map.locator('.company-map-hover-label')).toHaveText('PIPE_1');
  await page.mouse.move(frame.x + (red.left + red.right) / 2, frame.y + red.y);
  await expect(map.locator('.company-map-hover-label')).toHaveCount(0);
  const trigger = page.getByRole('button', { name: 'Filters', exact: true });
  await trigger.click();
  await page.getByRole('checkbox', { name: 'Crude oil (PB)', exact: true }).uncheck();
  await trigger.press('Escape');
  await expect(map.locator('[data-pipeline-id="2"]')).toHaveCount(0);
  const beforeFit = await band('1');
  expect(beforeFit.left).toBeCloseTo(red.left, 0);
  expect(beforeFit.right).toBeCloseTo(red.right, 0);
  expect(beforeFit.y).toBeCloseTo(red.y, 0);
  await expect.poll(async () => (await sample()).dashed.coverage).toBeLessThan(.02);
  await fit.click();
  await expect.poll(async () => {
    const visible = await band('1');
    return Math.abs(visible.y - visible.height / 2);
  }).toBeLessThan(15);
});

test('retains same-context filter choices on retry and rejects malformed classifications', async ({ page }) => {
  const fixture = await classifiedMapFixture(page);
  fixture.setPartial(true);
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  await expect(page.getByRole('status')).toContainText('Some map data could not be loaded.');
  const trigger = page.getByRole('button', { name: 'Filters', exact: true });
  const panel = page.getByRole('region', { name: 'Filters', exact: true });
  const search = page.getByRole('button', { name: 'Find map assets', exact: true });
  await expect(trigger).toHaveCount(1);
  await expect(search).toHaveCount(1);
  await trigger.click();
  await panel.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true }).uncheck();
  await expect(map.locator('[data-pipeline-id="1"]')).toHaveCount(0);
  await trigger.press('Escape');
  await retryCompanyMap(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(5);
  await expect(trigger).toHaveCount(1);
  await expect(search).toHaveCount(1);
  await trigger.click();
  await expect(panel.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true })).not.toBeChecked();
  await trigger.press('Escape');
  fixture.setDenied(true);
  await retryCompanyMap(page);
  await expect(page.getByRole('status')).toContainText('Company map data is unavailable.');
  await expect(map.locator('.gis-route-label, .gis-endpoint, .gis-facility')).toHaveCount(0);
  await expect(trigger).toHaveCount(1);
  await expect(search).toHaveCount(0);
  fixture.setDenied(false);
  await retryCompanyMap(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  await expect(trigger).toHaveCount(1);
  await expect(search).toHaveCount(1);
  await trigger.click();
  await expect(panel.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true })).toBeChecked();
  await trigger.press('Escape');
  fixture.setMalformed(true);
  await retryCompanyMap(page);
  await expect(page.getByRole('status')).toContainText('Some map data could not be loaded.');
  await expect(map.locator('.gis-route-label, .gis-endpoint')).toHaveCount(0);
  await zoomLandingAtLeast(page, 9);
  await expect(map.locator('.gis-facility')).toHaveCount(4);
});

test.describe('touch company map layers', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 740 } });
  test('opens and resets filters by touch in a narrow layout', async ({ page }) => {
    await classifiedMapFixture(page);
    await page.route('**' + sharedMapApi + '/focus/*', route => route.fulfill({ json: { assetId: 'facility:31', facilityIds: ['facility:31'] } }));
    await signIn(page, '/login');
    const map = sharedMapRegion(page);
    await expect(map.locator('.gis-route-label')).toHaveCount(6);
    const trigger = page.getByRole('button', { name: 'Filters', exact: true });
    await trigger.tap();
    const panel = page.getByRole('region', { name: 'Filters', exact: true });
    await expect(panel).toBeVisible();
    await panel.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true }).tap();
    await expect(map.locator('[data-pipeline-id="1"]')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Reset filters' }).tap();
    await expect(map.locator('.gis-route-label')).toHaveCount(6);
    await trigger.tap();
    await expect(panel).toBeHidden();
    const legend = page.getByRole('button', { name: 'Legend', exact: true });
    await legend.tap();
    const key = page.getByRole('region', { name: 'Legend', exact: true });
    const bounds = await key.boundingBox();
    expect(bounds?.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
    await expect(key.getByRole('checkbox')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ar');
    const arabicLegend = page.getByRole('button', { name: 'مفتاح الخريطة', exact: true });
    await expect(arabicLegend).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(sharedMapRegion(page)).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'الشبكة الجغرافية للشركة' }).locator('.gis-route-label')).toHaveCount(6);
    await arabicLegend.tap();
    await expect(page.getByRole('region', { name: 'مفتاح الخريطة', exact: true })).toBeVisible();
    const arabicSearch = page.getByRole('button', { name: 'البحث في الخريطة', exact: true });
    await arabicSearch.tap();
    await page.getByRole('searchbox', { name: 'الاسم أو الرمز' }).fill('FAC_31');
    await page.getByRole('button', { name: 'تصفية', exact: true }).tap();
    await expectOnlyMapIdentity(page.locator('.gis-facility'), 'data-asset-id', 'facility:31');
    await expect(page.locator('.gis-route-label')).toHaveCount(0);
    await arabicSearch.tap();
    const clear = page.getByRole('button', { name: 'مسح التصفية', exact: true });
    await expect(clear).toHaveAttribute('title', 'مسح التصفية');
    const box = (await clear.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await clear.tap();
    await expect(clear).toHaveCount(0);
    await expect(page.locator('.gis-route-label')).toHaveCount(6);
  });
  test('P1-04A selects a physical route and facility by touch without a hover label', async ({ page }) => {
    await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: {
      items: [{ ...sharedPipeline('1'), operationalStatusCode: 'IN_SERVICE' }], nextAfterId: null,
    } }));
    await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => route.fulfill({ json: {
      ...sharedGeometry('1'), horizontalReference: 'EPSG:4326',
      segments: [{ points: [{ latitudeDeg: 34, longitudeDeg: 1 }, { latitudeDeg: 34, longitudeDeg: 4 }] }],
    } }));
    await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: {
      items: [{ assetId: 'facility:31', code: 'FAC_31', label: 'Touch facility', facilityTypeCode: 'PROD', facilityTypeLabel: 'Production site', facilityCategory: { code: 'PRODUCTION', label: 'Production' }, station: false, terminal: false, markerKind: 'other',
        productCodes: [], location: { latitudeDeg: 34.3, longitudeDeg: 2.5 } }], nextAfterId: null,
    } }));
    await signIn(page, '/login');
    const map = sharedMapRegion(page);
    const canvas = map.locator('.maplibregl-canvas');
    await expect(map.locator('.gis-route-label')).toHaveCount(1);
    await page.getByRole('button', { name: 'Fit network' }).tap();
    const ends = map.locator('.gis-endpoint[data-pipeline-id="1"]');
    const a = await captureMapBox(ends.first()), b = await captureMapBox(ends.last());
    const x = (a.x + a.width / 2 + b.x + b.width / 2) / 2, y = a.y + a.height / 2;
    const frame = (await canvas.boundingBox())!;
    expect(y).toBeGreaterThan(frame.y);
    await page.touchscreen.tap(x, y);
    await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
    await expect(map.locator('.company-map-hover-label')).toHaveCount(0);
    await map.locator('.gis-facility[data-asset-id="facility:31"]').tap();
    await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
    await expect(map.locator('.company-map-hover-label')).toHaveCount(0);
    await expect(page).toHaveURL(/\/network\/map$/);
  });
});

test('clears company map filter exclusions on sign out and a new account session', async ({ page }) => {
  await classifiedMapFixture(page);
  await page.route('**' + api + '/auth/logout', route => route.fulfill({ status: 204 }));
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  const trigger = page.getByRole('button', { name: 'Filters', exact: true });
  const panel = page.getByRole('region', { name: 'Filters', exact: true });
  await trigger.click();
  await panel.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true }).uncheck();
  await expect(map.locator('[data-pipeline-id="1"]')).toHaveCount(0);
  await trigger.press('Escape');
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect(map).toHaveCount(0);
  await page.route('**' + api + '/me/profile', route => route.fulfill({ json: { username: 'another-workspace', email: null } }));
  await page.getByLabel('Username').fill('another-workspace');
  await page.getByLabel('Password', { exact: true }).fill('fixture-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  await trigger.click();
  await expect(panel.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true })).toBeChecked();
});

test('switches the landing basemap after explicit selection while preserving the camera and filters', async ({ page }) => {
  const fixture = await classifiedMapFixture(page);
  const requests: string[] = [];
  let manifest: 'missing' | 'malformed' | 'valid' = 'missing';
  let onlineFails = false;
  await page.goto('/login');
  const jpeg = await syntheticJpeg(page);
  await page.context().addCookies([{ name: 'probe', value: 'fixture', url: onlineTileBase }]);
  await page.route('**/maps/satellite/manifest.json', route => {
    requests.push('manifest');
    if (manifest === 'missing') return route.fulfill({ status: 404 });
    return route.fulfill({ json: manifest === 'valid' ? localSatelliteManifest : { ...localSatelliteManifest, maxZoom: 99 } });
  });
  await page.route('**/maps/satellite/tiles/**', async route => {
    const url = new URL(route.request().url());
    expect(url.origin).toBe('http://127.0.0.1:4174');
    expect(url.pathname).toMatch(/\/maps\/satellite\/tiles\/\d+\/\d+\/\d+\.jpg$/);
    requests.push('xyz');
    await route.fulfill({ contentType: 'image/jpeg', body: jpeg });
  });
  await page.route('https://gibs.earthdata.nasa.gov/**', async route => {
    const url = route.request().url();
    expect(url.startsWith(onlineTileBase)).toBe(true);
    expect(url.slice(onlineTileBase.length)).toMatch(/^\d+\/\d+\/\d+\.jpeg$/);
    const headers = await route.request().allHeaders();
    for (const name of ['authorization', 'cookie', 'referer']) expect(headers[name]).toBeUndefined();
    requests.push('wmts');
    if (onlineFails) await route.fulfill({ status: 503 });
    else await route.fulfill({ contentType: 'image/jpeg', body: jpeg });
  });
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  const layers = page.getByRole('button', { name: 'Filters', exact: true });
  const product = page.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true });
  await layers.click();
  await product.uncheck();
  await layers.press('Escape');
  await expect(map.locator('.gis-route-label')).toHaveCount(5);
  await expect(map.locator('.gis-facility')).toHaveCount(4);
  await expect(map.locator('.gis-endpoint')).toHaveCount(10);
  const camera = () => map.locator('.gis-endpoint').evaluateAll(nodes =>
    nodes.map(node => (node as HTMLElement).style.transform));
  const before = await camera();
  const businessReads = [...fixture.requests];
  const trigger = page.getByRole('button', { name: 'Basemap', exact: true });
  const choice = (name: string) => page.getByRole('button', { name, exact: true });
  const standard = choice('Standard');
  const local = choice('Satellite (Local)');
  const online = choice('Satellite (Online)');
  await trigger.press('Enter');
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  await expect(online).toHaveAccessibleDescription(/NASA GIBS receives the tile indices/);
  await online.hover();
  await online.focus();
  expect(requests).toEqual([]);
  await online.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(online).toBeHidden();
  await trigger.click();

  await local.click();
  await expect(page.getByText('Local satellite imagery is unavailable', { exact: false })).toBeVisible();
  await expectMapFeedback(page, 'Local satellite imagery is unavailable');
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  manifest = 'malformed';
  await choice('Retry satellite imagery').click();
  await expect.poll(() => requests.filter(kind => kind === 'manifest').length).toBe(2);
  await expect(page.getByText('Local satellite imagery is unavailable', { exact: false })).toBeVisible();
  expect(requests).toEqual(['manifest', 'manifest']);
  manifest = 'valid';
  await local.click();
  await expect(local).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => requests.includes('xyz')).toBe(true);
  await expect(page.locator('.company-map-attribution')).toContainText('MODIS Blue Marble');

  await online.press('Enter');
  await expect(online).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => requests.includes('wmts')).toBe(true);
  await expect(page.locator('.company-map-attribution')).toContainText('NASA GIBS');
  await expect(choice('Load online imagery')).toHaveCount(0);
  await expect(picker(page)).toHaveCount(0);
  await expect(online).toHaveAttribute('aria-pressed', 'true');

  await standard.click();
  onlineFails = true;
  await online.click();
  await expect(page.getByText('Online satellite coverage is incomplete', { exact: false })).toBeVisible();
  await expectMapFeedback(page, 'Online satellite coverage is incomplete');
  await choice('Restore Standard').click();
  await expect(standard).toHaveAttribute('aria-pressed', 'true');
  await expect(map.locator('.gis-route-label')).toHaveCount(5);
  await expect(map.locator('.gis-facility')).toHaveCount(4);
  await expect.poll(camera).toEqual(before);
  expect(fixture.requests).toEqual(businessReads);
  await trigger.press('Escape');
  await layers.click();
  await expect(product).not.toBeChecked();
});

test('cancels delayed landing imagery on Standard, map denial and sign out', async ({ page }) => {
  const fixture = await classifiedMapFixture(page);
  fixture.setPartial(true);
  await page.route('**' + api + '/auth/logout', route => route.fulfill({ status: 204 }));
  let release = () => {};
  let attempts = 0;
  let tiles = 0;
  await page.route('**/maps/satellite/manifest.json', async route => {
    attempts++;
    await new Promise<void>(resolve => { release = resolve; });
    await route.fulfill({ json: localSatelliteManifest }).catch(error => {
      if (!/closed|cancelled|canceled|Invalid InterceptionId/i.test(String(error))) throw error;
    });
  });
  await page.route('**/maps/satellite/tiles/**', route => { tiles++; return route.abort(); });
  try {
    await signIn(page, '/login');
    const trigger = page.getByRole('button', { name: 'Basemap', exact: true });
    const local = page.getByRole('button', { name: 'Satellite (Local)', exact: true });
    const standard = page.getByRole('button', { name: 'Standard', exact: true });
    const cancelled = () => page.waitForEvent('requestfailed', request => new URL(request.url()).pathname.endsWith('/satellite/manifest.json'));
    await trigger.click();
    await local.click();
    await expect.poll(() => attempts).toBe(1);
    await expectMapFeedback(page, 'Checking local satellite imagery');
    const switched = cancelled();
    await standard.click();
    await switched;
    release();
    await expect(standard).toHaveAttribute('aria-pressed', 'true');

    await local.click();
    await expect.poll(() => attempts).toBe(2);
    fixture.setDenied(true);
    const denied = cancelled();
    await trigger.press('Escape');
    await retryCompanyMap(page);
    await denied;
    release();
    await expect(page.getByRole('status').filter({ hasText: 'Company map data is unavailable.' })).toBeVisible();
    await expect(trigger).toHaveCount(0);

    fixture.setDenied(false);
    await retryCompanyMap(page);
    await trigger.click();
    await expect(standard).toHaveAttribute('aria-pressed', 'true');
    await local.click();
    await expect.poll(() => attempts).toBe(3);
    const signedOut = cancelled();
    await trigger.press('Escape');
    await page.getByRole('button', { name: 'Account', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
    await signedOut;
    release();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    expect(tiles).toBe(0);
  } finally {
    release();
  }
});

test.describe('company map touch controls', () => {
  test.use({ viewport: { width: 390, height: 740 }, hasTouch: true });

  test('uses the localized landing basemap control on a narrow touch screen', async ({ page }) => {
    await classifiedMapFixture(page);
    let manifests = 0;
    await page.route('**/maps/satellite/manifest.json', route => { manifests++; return route.fulfill({ status: 404 }); });
    await signIn(page, '/login');
    const english = page.getByRole('button', { name: 'Basemap', exact: true });
    await english.tap();
    await expect(page.getByRole('button', { name: 'Standard', exact: true })).toBeVisible();
    await english.tap();
    await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ar');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.getByRole('button', { name: 'خريطة الأساس', exact: true }).tap();
    const panel = page.getByRole('group', { name: 'خريطة الأساس', exact: true });
    await expect(panel.getByRole('button', { name: 'قياسية', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const bounds = await panel.boundingBox();
    expect(bounds?.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
    expect(manifests).toBe(0);
    await panel.getByRole('button', { name: 'صور الأقمار الصناعية (محلية)', exact: true }).tap();
    await expect(page.getByRole('alert').filter({ hasText: 'تبقى الخريطة القياسية متاحة' })).toBeVisible();
    expect(manifests).toBe(1);
  });
});

test('searches loaded asset codes and retains the map on denied admission', async ({ page }) => {
  const fixture = await classifiedMapFixture(page);
  const reads: string[] = [];
  await page.route('**' + workspaceNetwork + '/pipelines/*/geometry*', route => {
    reads.push(route.request().url());
    return route.fulfill({ status: 403 });
  });
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  const before = [...fixture.requests];
  await page.getByRole('button', { name: 'Find map assets', exact: true }).click();
  const search = page.getByRole('region', { name: 'Find map assets', exact: true });
  const query = search.getByRole('searchbox', { name: 'Name or code' });
  await query.fill('  fac_35  ');
  await expect(search.getByText('No map location', { exact: true })).toBeVisible();
  await expect(search.getByRole('button', { name: 'Center', exact: true })).toBeDisabled();
  await search.getByRole('button', { name: 'Open asset', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expectMapFeedback(page, 'This data is unavailable to your account.');
  await query.fill('pipe_1');
  await expect(search.getByText('Shared pipeline 1', { exact: true })).toBeVisible();
  await search.getByRole('button', { name: 'Center', exact: true }).click();
  expect(fixture.requests).toEqual(before);
  expect(reads).toEqual([]);
  await search.getByRole('button', { name: 'Open asset', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  expect(reads).toHaveLength(1);
  expect(new URL(reads[0]).search).toBe('?language=en');
  await expect(page).toHaveURL(/\/network\/map$/);
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  await query.press('Escape');
  await expect(search).toBeHidden();
});

test('P1-04E.01 focuses only admitted recorded assets and fences focus lifecycle', async ({ page }) => {
  test.setTimeout(60_000);
  const high = 'pipeline:9007199254740993';
  const large = Array.from({ length: 1001 }, (_, index) => 'facility:' + (9007199254740993n + BigInt(index)));
  expect(mapFocusPath(high)).toBe('/network/map/focus/pipeline%3A9007199254740993');
  expect(decodeMapFocus({ assetId: high, facilityIds: large }, high).facilityIds).toEqual(large);
  expect(decodeMapFocus({ assetId: high, facilityIds: [] }, high).facilityIds).toEqual([]);
  for (const value of [
    { assetId: 'pipeline:1', facilityIds: [] }, { assetId: high }, { assetId: high, facilityIds: [], extra: true },
    ...[['facility:0'], ['facility:-1'], ['facility:01'], ['facility:9223372036854775808'],
      ['pipeline:1'], [31], ['facility:2', 'facility:2'], ['facility:10', 'facility:2']].map(facilityIds => ({ assetId: high, facilityIds })),
  ]) expect(() => decodeMapFocus(value, high)).toThrow();
  expect(() => decodeMapFocus({ assetId: 'facility:31', facilityIds: [] }, 'facility:31')).toThrow();
  expect(() => decodeMapFocus({ assetId: 'facility:31', facilityIds: ['facility:32'] }, 'facility:31')).toThrow();
  const fixture = await classifiedMapFixture(page);
  const requests: string[] = [];
  let reply: unknown = { assetId: 'pipeline:1', facilityIds: ['facility:31', 'facility:35', ...large] };
  let code = 200;
  let release: (() => void) | undefined;
  let wait: Promise<void> | undefined;
  let protectedReads = 0;
  await page.route('**' + workspaceNetwork + '/pipelines/*/geometry*', route => {
    protectedReads++;
    return route.fulfill({ status: 403 });
  });
  await page.route('**' + sharedMapApi + '/focus/*', async route => {
    const url = new URL(route.request().url());
    requests.push(decodeURIComponent(url.pathname.split('/').at(-1)!));
    expect(url.search).toBe('');
    expect(route.request().method()).toBe('GET');
    const captured = reply, status = code, gate = wait;
    if (gate) await gate;
    await route.fulfill({ status, json: captured }).catch(() => {});
  });
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  const inventory = page.getByRole('region', { name: 'Company inventory', exact: true });
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  await expect(inventory).toHaveCount(0);
  await expect(map.locator('.gis-facility')).toHaveCount(4);
  const ordinaryReads = [...fixture.requests];
  const layers = page.getByRole('button', { name: 'Filters', exact: true });
  const trigger = page.getByRole('button', { name: 'Find map assets', exact: true });
  await layers.click();
  await page.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true }).uncheck();
  const production = page.getByRole('checkbox', { name: 'Production', exact: true });
  await production.uncheck();
  await layers.press('Escape');
  await expect(map.locator('.gis-route-label')).toHaveCount(5);
  const marker = map.locator('.gis-facility[data-asset-id="facility:31"]');
  const prior = await captureMapBox(marker);
  await trigger.click();
  const search = page.getByRole('region', { name: 'Find map assets', exact: true });
  const query = search.getByRole('searchbox', { name: 'Name or code' });
  const filter = search.getByRole('button', { name: 'Filter', exact: true });
  await query.fill('pipe_1');
  await expect(search.getByRole('button', { name: 'Center', exact: true })).toBeDisabled();
  expect(requests).toEqual([]);
  await filter.click();
  await expect(map.locator('.gis-route-label')).toHaveCount(1);
  await expectOnlyMapIdentity(map.locator('.gis-route-label'), 'data-pipeline-id', '1');
  await expect(map.locator('.gis-facility')).toHaveCount(1);
  await expect(marker).toBeVisible();
  await expect(search.getByRole('status')).toContainText('map coverage is incomplete');
  await expect(inventory).toHaveCount(0);
  await query.fill('pipe_2');
  await expect(search.getByText('Outside the current asset filter')).toBeVisible();
  await expect(search.getByRole('button', { name: 'Open asset', exact: true })).toBeDisabled();
  await layers.click();
  await expect(page.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true })).not.toBeChecked();
  await expect(map.locator('.gis-route-label')).toHaveCount(1);
  await trigger.click();
  await query.fill('fac_32');
  reply = { assetId: 'facility:32', facilityIds: ['facility:32'] };
  await filter.click();
  await expect(map.locator('.gis-route-label')).toHaveCount(0);
  await expectOnlyMapIdentity(map.locator('.gis-facility'), 'data-asset-id', 'facility:32');
  await trigger.click();
  await page.getByRole('button', { name: 'Clear filter', exact: true }).click();
  await expect(map.locator('.gis-route-label')).toHaveCount(5);
  await expect(map.locator('.gis-facility')).toHaveCount(4);
  await layers.click();
  await expect(production).not.toBeChecked();
  await production.check();
  await layers.press('Escape');
  await expectMapPosition(marker, prior);
  expect(requests).toEqual(['pipeline:1', 'facility:32']);
  expect(fixture.requests).toEqual(ordinaryReads);
  expect(protectedReads).toBe(0);

  await trigger.click();
  await query.fill('pipe_1');
  reply = { assetId: 'pipeline:1', facilityIds: [] };
  await filter.click();
  await expect(search.getByRole('status')).toContainText('No linked facilities');
  await expect(map.locator('.gis-route-label')).toHaveCount(1);
  await expect(map.locator('.gis-facility')).toHaveCount(0);
  await search.getByRole('button', { name: 'Open asset', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  expect(protectedReads).toBe(1);
  await search.getByRole('button', { name: 'Clear filter', exact: true }).click();
  await query.fill('fac_35');
  reply = { assetId: 'facility:35', facilityIds: ['facility:35'] };
  await filter.click();
  await expect(map.locator('.gis-route-label, .gis-facility')).toHaveCount(0);
  await expect(search.getByText('No map location')).toBeVisible();
  await expect(search.getByRole('status')).toContainText('map coverage is incomplete');
  await search.getByRole('button', { name: 'Clear filter', exact: true }).click();

  await query.fill('pipe_1');
  wait = new Promise<void>(resolve => { release = resolve; });
  reply = { assetId: 'pipeline:1', facilityIds: ['facility:31'] };
  try {
    const started = page.waitForRequest(request => decodeURIComponent(new URL(request.url()).pathname).endsWith('/focus/pipeline:1'));
    await filter.click();
    await started;
    await expect(search.getByRole('status')).toContainText('Checking asset links');
    const aborted = page.waitForEvent('requestfailed', request =>
      decodeURIComponent(new URL(request.url()).pathname).endsWith('/focus/pipeline:1'));
    await search.getByRole('button', { name: 'Clear filter', exact: true }).click();
    await aborted;
    release?.();
    wait = undefined;
    await expect(map.locator('.gis-route-label')).toHaveCount(5);
    await expect(search.getByText('Asset filter active.')).toHaveCount(0);
  } finally { release?.(); }
  // Replace a pending request; a completion from the previous generation cannot win.
  wait = new Promise<void>(resolve => { release = resolve; });
  reply = { assetId: 'pipeline:1', facilityIds: ['facility:31'] };
  try {
    const before = requests.length;
    const started = page.waitForRequest(request => decodeURIComponent(new URL(request.url()).pathname).endsWith('/focus/pipeline:1'));
    await filter.click();
    await started;
    await expect.poll(() => requests.length).toBe(before + 1);
    const aborted = page.waitForEvent('requestfailed', request =>
      decodeURIComponent(new URL(request.url()).pathname).endsWith('/focus/pipeline:1'));
    wait = undefined;
    reply = { assetId: 'facility:32', facilityIds: ['facility:32'] };
    await query.fill('fac_32');
    await filter.click();
    await aborted;
    release?.();
    await expect(map.locator('.gis-route-label')).toHaveCount(0);
    await expectOnlyMapIdentity(map.locator('.gis-facility'), 'data-asset-id', 'facility:32');
    await search.getByRole('button', { name: 'Clear filter', exact: true }).click();
    await expect(map.locator('.gis-route-label')).toHaveCount(5);
  } finally { release?.(); }
  await query.fill('pipe_1');
  reply = { assetId: 'pipeline:1', facilityIds: ['facility:31', 'facility:31'] };
  await filter.click();
  await expect(search.getByRole('alert')).toHaveText('Asset filter unavailable. Try again.');
  await expect(map.locator('.gis-route-label')).toHaveCount(5);
  code = 503;
  await filter.click();
  await expect(search.getByRole('alert')).toHaveText('Asset filter unavailable. Try again.');
  code = 403;
  await filter.click();
  await expect(map.locator('.gis-route-label, .gis-facility')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Asset filter access denied');
  code = 200;
  await page.getByRole('button', { name: 'Retry map', exact: true }).click();
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  await expect(inventory).toHaveCount(0);
  await expect(page).toHaveURL(/\/network\/map$/);

  let refreshes = 0;
  await page.route('**' + api + '/auth/refresh', route => {
    refreshes++;
    return route.fulfill({ json: {
      tokenType: 'Bearer', accessToken: 'fixture-focus-renewed', refreshToken: 'fixture-focus-refresh',
      accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      sessionExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    } });
  });
  await trigger.click();
  await query.fill('pipe_1');
  const beforeUnauthorized = requests.length;
  code = 401;
  await filter.click();
  await expect(map.locator('.gis-route-label, .gis-facility')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Asset filter access denied');
  expect(refreshes).toBe(1);
  expect(requests.slice(beforeUnauthorized)).toEqual(['pipeline:1', 'pipeline:1']);
  code = 200;
  await page.getByRole('button', { name: 'Retry map', exact: true }).click();
  await expect(map.locator('.gis-route-label')).toHaveCount(6);

  // Real locale changes discard focus state; action labels remain available in RTL and narrow layouts.
  await trigger.click();
  await query.fill('pipe_1');
  reply = { assetId: 'pipeline:1', facilityIds: ['facility:31'] };
  await filter.click();
  await expect(map.locator('.gis-route-label')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
  const frenchMap = page.getByRole('region', { name: 'Réseau géographique de l’entreprise', exact: true });
  await expect(frenchMap.locator('.gis-route-label')).toHaveCount(6);
  await page.getByRole('button', { name: 'Rechercher sur la carte', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Nom ou code' }).fill('pipe_1');
  const frenchFilter = page.getByRole('button', { name: 'Filtrer', exact: true });
  await expect(frenchFilter).toBeVisible();
  await expect(page.getByRole('button', { name: 'Effacer le filtre', exact: true })).toHaveCount(0);
  wait = new Promise<void>(resolve => { release = resolve; });
  try {
    const started = page.waitForRequest(request => decodeURIComponent(new URL(request.url()).pathname).endsWith('/focus/pipeline:1'));
    await frenchFilter.click();
    await started;
    const aborted = page.waitForEvent('requestfailed', request =>
      decodeURIComponent(new URL(request.url()).pathname).endsWith('/focus/pipeline:1'));
    await page.getByRole('combobox', { name: 'Langue' }).selectOption('ar');
    await aborted;
    release?.();
    wait = undefined;
  } finally { release?.(); }
  const arabicMap = page.getByRole('region', { name: 'الشبكة الجغرافية للشركة', exact: true });
  await expect(arabicMap.locator('.gis-route-label')).toHaveCount(6);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'البحث في الخريطة', exact: true }).click();
  await page.getByRole('searchbox', { name: 'الاسم أو الرمز' }).fill('pipe_1');
  await expect(page.getByRole('button', { name: 'تصفية', exact: true })).toBeVisible();
  expect(await page.locator('.company-search-panel:visible').evaluate(element => {
    const box = element.getBoundingClientRect();
    return box.left >= 0 && box.right <= window.innerWidth;
  })).toBe(true);
});

test('requires exact protected pipeline identity and independently rereads the destination', async ({ page }) => {
  await classifiedMapFixture(page);
  let mismatch = true;
  let reads = 0;
  await page.route('**' + workspaceNetwork + '/pipelines/1/geometry*', route => {
    reads++;
    return route.fulfill({ json: resourceGeometry(alpha, mapPipeline(mismatch ? '2' : '1', 'Protected pipeline'), []) });
  });
  await signIn(page, '/login');
  await expect(sharedMapRegion(page).locator('.gis-route-label')).toHaveCount(6);
  const target = sharedMapRegion(page).locator('button.gis-route-label[data-pipeline-id="1"]');
  await target.focus();
  await target.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Asset access could not be verified.');
  await expectMapFeedback(page, 'Asset access could not be verified.');
  await expect(page).toHaveURL(/\/network\/map$/);
  mismatch = false;
  await target.press('Enter');
  await expect(page).toHaveURL(/\/network\/pipelines\/1$/);
  await expect(page.getByRole('heading', { name: 'Protected pipeline' })).toBeVisible();
  await expect(page.locator('.company-map-feedback, .company-map-notices')).toHaveCount(0);
  expect(reads).toBe(3);
});

test('opens an unlocated facility and validates both represented systems without scope discovery', async ({ page }) => {
  await companySession(page);
  await classifiedMapFixture(page);
  let reads = 0;
  await page.route('**' + workspaceNetwork + '/assets/*', route => {
    const url = new URL(route.request().url());
    expect(url.search).toBe('?language=en');
    expect(decodeURIComponent(url.pathname)).toBe(workspaceNetwork + '/assets/facility:35');
    reads++;
    return route.fulfill({ json: resourceAsset({
      assetId: 'facility:35', code: 'FAC_35', label: 'Protected terminal', facilityTypeCode: 'TERMINAL',
      location: null, systemScopeIds: [alpha, beta],
    }) });
  });
  await signIn(page, '/login');
  await expect(sharedMapRegion(page).locator('.gis-route-label')).toHaveCount(6);
  await expect(picker(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Find map assets', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Name or code' }).fill('FAC_35');
  await page.getByRole('button', { name: 'Open asset', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Protected terminal' })).toBeVisible();
  await expect(picker(page)).toHaveCount(0);
  expect(reads).toBe(2);
});

test('chooses overlapping rendered lines without duplicating segments or admitting a hidden route', async ({ page }) => {
  const reads: string[] = [];
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: {
    items: [
      { ...sharedPipeline('1'), pipelineTypeCode: 'GAS_TRANSMISSION', productCode: 'GN', operationalStatusCode: 'IN_SERVICE' },
      { ...sharedPipeline('2'), pipelineTypeCode: 'LIQUID_TRANSMISSION', productCode: 'PB', operationalStatusCode: 'MAINTENANCE' },
    ], nextAfterId: null,
  } }));
  await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: { items: [], nextAfterId: null } }));
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    const points = [{ latitudeDeg: 34, longitudeDeg: 1 }, { latitudeDeg: 34, longitudeDeg: 4 }];
    return route.fulfill({ json: { ...sharedGeometry(id), horizontalReference: id === '1' ? 'EPSG:4326' : null,
      segments: id === '1' ? [{ points }, { points }] : [{ points }] } });
  });
  await page.route('**' + workspaceNetwork + '/pipelines/*/geometry*', route => {
    reads.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 403 });
  });
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(2);
  await page.getByRole('button', { name: 'Fit network' }).click();
  const endpoints = map.locator('.gis-endpoint[data-pipeline-id="1"]');
  const a = await captureMapBox(endpoints.first()), b = await captureMapBox(endpoints.last());
  const x = (a.x + b.x + a.width / 2 + b.width / 2) / 2, y = a.y + a.height / 2;
  const label = map.locator('.company-map-hover-label');
  await page.mouse.move(x, y);
  await expect(label).toHaveText('PIPE_1 · PIPE_2');
  await page.mouse.move(x, y + 30);
  await expect(label).toHaveCount(0);
  await page.mouse.click(x, y + 30);
  await expect(page.getByRole('region', { name: 'Choose an overlapping asset' })).toHaveCount(0);
  await page.mouse.click(x, y);
  const chooser = page.getByRole('region', { name: 'Choose an overlapping asset' });
  await expect(chooser.getByRole('listitem')).toHaveCount(2);
  await expect(chooser.locator('li small bdi:first-child')).toHaveText(['PIPE_1', 'PIPE_2']);
  expect(reads).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(chooser).toBeHidden();
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true }).uncheck();
  await page.getByRole('button', { name: 'Filters', exact: true }).press('Escape');
  await expect(map.locator('.gis-route-label[data-pipeline-id="1"]')).toHaveCount(0);
  // Filtering updates DOM labels before MapLibre finishes replacing rendered tiles.
  // Reissue actual pointer movement while waiting for the current revision to be hittable.
  await expect.poll(async () => {
    await page.mouse.move(x, y + 30);
    await page.mouse.move(x, y);
    return label.allTextContents();
  }).toEqual(['PIPE_2']);
  await page.mouse.click(x, y);
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  expect(reads).toEqual([workspaceNetwork + '/pipelines/2/geometry']);
});

async function coincidentMap(page: Page, dense = false) {
  const reads: string[] = [];
  const codes = dense ? Array.from({ length: 32 }, (_, i) => 'FACILITY_LONG_CODE_' + i) : ['NODE', 'NODE', 'SITE'];
  const items = codes.map((code, i) => ({
    assetId: 'facility:' + (31 + i), code, label: 'Recorded site ' + i,
    ...(code === 'SITE' ? {
      facilityTypeCode: 'CS', facilityTypeLabel: 'Station', facilityCategory: { code: 'TRANSPORT', label: 'Transport' },
      station: true, markerKind: 'station',
    } : {
      facilityTypeCode: 'PROD', facilityTypeLabel: 'Production site', facilityCategory: { code: 'PRODUCTION', label: 'Production' },
      station: false, markerKind: 'other',
    }),
    terminal: false, productCodes: [],
    location: { latitudeDeg: 34, longitudeDeg: dense ? 1 : 2.5 },
  }));
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: responsePage([
    { ...sharedPipeline('1'), productCode: 'GN', operationalStatusCode: 'IN_SERVICE' },
  ]) }));
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => route.fulfill({ json: {
    ...sharedGeometry('1'), segments: [{ points: [{ latitudeDeg: 34, longitudeDeg: 1 }, { latitudeDeg: 34, longitudeDeg: 4 }] }],
  } }));
  await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: responsePage(items) }));
  for (const path of ['/assets/*', '/pipelines/*/geometry*']) {
    await page.route('**' + workspaceNetwork + path, route => {
      reads.push(decodeURIComponent(new URL(route.request().url()).pathname));
      return route.fulfill({ status: 403 });
    });
  }
  await signIn(page, '/login');
  await expect(sharedMapRegion(page).locator('.gis-facility')).toHaveCount(items.length);
  return { reads, codes };
}

test('CM-04 resolves mixed and coincident hits by identity as the pointer moves within a marker', async ({ page }) => {
  const { reads } = await coincidentMap(page);
  const map = sharedMapRegion(page);
  const marker = map.locator('.gis-facility').last();
  const label = map.locator('.company-map-hover-label');
  const chooser = page.getByRole('region', { name: 'Choose an overlapping asset' });
  const box = await captureMapBox(marker);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await expect(label).toHaveText('PIPE_1 · NODE · SITE');
  await page.mouse.move(x, box.y + 1);
  await expect(label).toHaveText('NODE · SITE');
  await page.mouse.click(x, box.y + 1);
  await expect(chooser.locator('li small bdi:last-child')).toHaveText(['facility:31', 'facility:32', 'facility:33']);
  await page.keyboard.press('Escape');
  await expect(marker).toBeFocused();
  await page.mouse.move(x, y);
  await expect(label).toHaveText('PIPE_1 · NODE · SITE');
  await page.mouse.click(x, y);
  await expect(label).toHaveCount(0);
  await expect(chooser.locator('li small bdi:last-child')).toHaveText(['1', 'facility:31', 'facility:32', 'facility:33']);
  expect(reads).toEqual([]);
  await chooser.getByRole('listitem').nth(2).getByRole('button').click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  expect(reads).toEqual([workspaceNetwork + '/assets/facility:32']);
});

test('CM-04 rejects detached and zoom-hidden markers while retaining keyboard admission', async ({ page }) => {
  const { reads } = await coincidentMap(page);
  const map = sharedMapRegion(page);
  const old = await map.locator('[data-asset-id="facility:33"]').elementHandle();
  await zoomLandingBelow(page, 6);
  await expect(map.locator('.gis-facility')).toHaveCount(2);
  await old!.evaluate(node => (node as HTMLElement).click());
  await old!.dispose();
  const current = map.locator('.gis-facility').last();
  await current.hover();
  await expect(map.locator('.company-map-hover-label')).toHaveText('PIPE_1 · NODE');
  await current.click();
  const chooser = page.getByRole('region', { name: 'Choose an overlapping asset' });
  await expect(chooser.locator('li small bdi:last-child')).toHaveText(['1', 'facility:31', 'facility:32']);
  expect(reads).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(current).toBeFocused();
  await expect(map.locator('.company-map-hover-label')).toHaveText('NODE');
  await page.keyboard.press('Enter');
  await expect(chooser).toBeHidden();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  expect(reads).toEqual([workspaceNetwork + '/assets/facility:32']);
});

test('CM-04 bounds dense RTL labels at the map edge and retains all chooser entries', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const { reads, codes } = await coincidentMap(page, true);
  await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const map = page.getByRole('region', { name: 'الشبكة الجغرافية للشركة' });
  await expect(map.locator('.gis-facility')).toHaveCount(codes.length);
  const marker = map.locator('.gis-facility').last();
  await marker.hover();
  const label = map.locator('.company-map-hover-label');
  await expect(label.locator('strong')).toContainText('جميع الأصول');
  await expect(label.locator('bdi')).toHaveText(['PIPE_1', ...codes]);
  const frame = await captureMapBox(map.locator('.maplibregl-canvas'));
  const bounds = await captureMapBox(label);
  expect(bounds.x).toBeGreaterThanOrEqual(frame.x);
  expect(bounds.y).toBeGreaterThanOrEqual(frame.y);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(frame.x + frame.width);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(frame.y + frame.height);
  await marker.click();
  const chooser = page.getByRole('region', { name: 'اختر أصلاً متداخلاً' });
  await expect(chooser.locator('li small bdi:first-child')).toHaveText(['PIPE_1', ...codes]);
  await chooser.getByRole('listitem').last().getByRole('button').focus();
  await expect(chooser.getByRole('listitem').last().getByRole('button')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(marker).toBeFocused();
  expect(reads).toEqual([]);
});

test('does not navigate when a pending protected asset is filtered out', async ({ page }) => {
  await classifiedMapFixture(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**' + workspaceNetwork + '/pipelines/1/geometry*', async route => {
    await gate;
    await route.fulfill({ json: resourceGeometry(alpha, mapPipeline('1', 'Stale protected record'), []) }).catch(() => {});
  });
  try {
    await signIn(page, '/login');
    await expect(sharedMapRegion(page).locator('.gis-route-label')).toHaveCount(6);
      const started = page.waitForRequest(request => new URL(request.url()).pathname === workspaceNetwork + '/pipelines/1/geometry');
    await sharedMapRegion(page).locator('button.gis-route-label[data-pipeline-id="1"]').press('Enter');
    await started;
    await expectMapFeedback(page, 'Checking asset access');
    const aborted = page.waitForEvent('requestfailed', request => new URL(request.url()).pathname === workspaceNetwork + '/pipelines/1/geometry');
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Natural gas (GN)', exact: true }).uncheck();
    await aborted;
    release();
    await expect(page).toHaveURL(/\/network\/map$/);
    await expect(page.getByText('Stale protected record', { exact: true })).toHaveCount(0);
    await expect(sharedMapRegion(page).locator('.gis-route-label')).toHaveCount(5);
  } finally { release(); }
});

test('rejects a malformed required business code and reports partial coverage', async ({ page }) => {
  await classifiedMapFixture(page);
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: {
    items: [{ ...sharedPipeline('1'), code: ' ' }], nextAfterId: null,
  } }));
  await signIn(page, '/login');
  await expect(page.getByRole('status')).toContainText('Some map data could not be loaded.');
  await expect(sharedMapRegion(page).locator('.gis-route-label')).toHaveCount(0);
  await zoomLandingAtLeast(page, 9);
  await expect(sharedMapRegion(page).locator('.gis-facility')).toHaveCount(4);
});

test('limits local search results without numeric coercion of persistent identities', async ({ page }) => {
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: { items: [], nextAfterId: null } }));
  const items = Array.from({ length: 51 }, (_, index) => ({
    assetId: 'facility:' + (9007199254740993n + BigInt(index)), code: 'DUPLICATE', label: 'Repeated asset',
    facilityTypeCode: null, facilityTypeLabel: 'Unclassified', facilityCategory: null, station: false, terminal: false, markerKind: 'other', productCodes: [], location: null,
  }));
  await page.route('**' + sharedMapApi + '/facilities*', route => {
    const after = new URL(route.request().url()).searchParams.get('afterId');
    return route.fulfill({ json: after ? { items: items.slice(50), nextAfterId: null } :
      { items: items.slice(0, 50), nextAfterId: items[49].assetId.split(':')[1] } });
  });
  await signIn(page, '/login');
  await page.getByRole('button', { name: 'Find map assets', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Name or code' }).fill('duplicate');
  const results = page.getByRole('region', { name: 'Find map assets' });
  await expect(results.getByRole('listitem')).toHaveCount(50);
  await expect(results.getByText('Showing the first 50 matches. Refine your search.')).toBeVisible();
  await expect(results.getByRole('listitem').first()).toHaveAttribute('data-candidate-key', 'facility:9007199254740993');
  await expect(results.getByRole('listitem').last()).toHaveAttribute('data-candidate-key', items[49].assetId);
});


test('P1-04A click-only exclusive toolbar and transient asset labels', async ({ page }) => {
  const fixture = await classifiedMapFixture(page);
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(6);
  const layers = page.getByRole('button', { name: 'Filters', exact: true });
  const basemap = page.getByRole('button', { name: 'Basemap', exact: true });
  const search = page.getByRole('button', { name: 'Find map assets', exact: true });
  const target = map.locator('.gis-route-label[data-pipeline-id="1"]');
  // The first six route markers can precede the initial-fit zoom-band update.
  // The fourth classified facility is admitted only at zoom >= 9.
  await expect(map.locator('.gis-facility')).toHaveCount(4);
  const beforeZoom = await landingZoom(page);
  expect(beforeZoom).toBeGreaterThanOrEqual(9);
  const beforeCamera = await captureMapBox(target);
  const beforeReads = [...fixture.requests];
  await expect(map.locator('.company-map-hover-label')).toHaveCount(0);
  await target.focus();
  await expect(map.locator('.company-map-hover-label')).toHaveText('PIPE_1');
  await target.blur();
  await expect(map.locator('.company-map-hover-label')).toHaveCount(0);
  const facility = map.locator('.gis-facility[data-asset-id="facility:31"]');
  await facility.hover();
  await expect(map.locator('.company-map-hover-label')).toHaveText('FAC_31');
  await expect(map.locator('.company-map-hover-label')).toHaveCSS('pointer-events', 'none');
  await expect(map.locator('.company-map-hover-label bdi')).toHaveText(['FAC_31']);
  expect(fixture.requests).toEqual(beforeReads);
  await layers.hover();
  await expect(map.locator('.company-map-hover-label')).toHaveCount(0);
  const legend = page.getByRole('button', { name: 'Legend', exact: true });
  for (const trigger of [layers, legend, basemap, search]) {
    await trigger.hover();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  }
  await layers.click();
  await expect(layers).toHaveAttribute('aria-expanded', 'true');
  await legend.click();
  await expect(layers).toHaveAttribute('aria-expanded', 'false');
  await expect(legend).toHaveAttribute('aria-expanded', 'true');
  await basemap.click();
  await expect(legend).toHaveAttribute('aria-expanded', 'false');
  await expect(layers).toHaveAttribute('aria-expanded', 'false');
  await expect(basemap).toHaveAttribute('aria-expanded', 'true');
  await search.click();
  await expect(basemap).toHaveAttribute('aria-expanded', 'false');
  await expect(search).toHaveAttribute('aria-expanded', 'true');
  await search.click();
  await expect(search).toHaveAttribute('aria-expanded', 'false');
  await expectMapPosition(target, beforeCamera);
  await expect.poll(() => landingZoom(page)).toBeCloseTo(beforeZoom, 4);
  expect(fixture.requests).toEqual(beforeReads);
  await layers.click();
  await page.keyboard.press('Escape');
  await expect(layers).toBeFocused();
  await expect(layers).toHaveAttribute('aria-expanded', 'false');
  for (const name of ['Zoom in', 'Zoom out', 'Fit network']) {
    const control = page.getByRole('button', { name, exact: true });
    await expect(control).toHaveText('');
    await expect(control).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await layers.click();
    await control.click();
    await expect(layers).toHaveAttribute('aria-expanded', 'false');
  }
  await layers.click();
  await map.locator('.maplibregl-canvas').click({ position: { x: 15, y: 15 } });
  await expect(layers).toHaveAttribute('aria-expanded', 'false');
  await expect(basemap).not.toHaveAttribute('title', /.+/);
  await target.focus();
  await expect(map.locator('.company-map-hover-label')).toHaveText('PIPE_1');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(map.locator('.company-map-hover-label')).toHaveCount(0);
});

test('P1-04A retains unknown and null status, rejects malformed status', async ({ page }) => {
  const fixture = await classifiedMapFixture(page);
  fixture.setPartial(true);
  let malformed = false;
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: {
    items: [
      { ...sharedPipeline('1'), operationalStatusCode: malformed ? 42 : 'NEW_STATUS' },
      { ...sharedPipeline('2'), operationalStatusCode: null },
      sharedPipeline('3'),
      sharedPipeline('7'),
    ], nextAfterId: null,
  } }));
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(3);
  for (const id of ['1', '2', '3']) await expect(map.locator('.gis-route-label[data-pipeline-id="' + id + '"]')).toHaveAttribute('data-status-pattern', 'fallback');
  await expect(map.locator('.gis-route-label[data-pipeline-id="1"]')).toHaveAccessibleName(/NEW_STATUS/);
  malformed = true;
  await retryCompanyMap(page);
  await expect(page.getByRole('status')).toContainText('Some map data could not be loaded.');
  await expect(map.locator('.gis-route-label')).toHaveCount(0);
  await expect(map.locator('.gis-facility')).toHaveCount(4);
});


test('P1-04A draws every recorded status pattern in the actual route renderer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const codes = ['IN_SERVICE', 'REDUCED', 'MAINTENANCE', 'TESTING', 'STOPPED', 'SHUTDOWN', 'OUT_OF_SERVICE', 'EMERGENCY', 'NEW_STATUS', 'IN_SERVICE'];
  // Isolate the route renderer from incidental geographical edges in this
  // pixel-only test. All strokes remain real MapLibre GL output; the separate
  // basemap/boundaries tests continue to exercise the actual geography.
  await page.route('**/countries.geojson', route => route.fulfill({ json: {
    type: 'FeatureCollection', features: [{ type: 'Feature', properties: { ADM0_A3: 'TST' },
      geometry: { type: 'Polygon', coordinates: [[[-10, 20], [15, 20], [15, 44], [-10, 44], [-10, 20]]] } }],
  } }));

  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: {
    items: codes.map((code, index) => ({ ...sharedPipeline(String(index + 1)), productCode: 'GN',
      pipelineTypeCode: 'LIQUID_TRANSMISSION', operationalStatusCode: code })), nextAfterId: null,
  } }));
  await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: { items: [], nextAfterId: null } }));
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    const latitudeDeg = 33 + Number(id) * .16;
    return route.fulfill({ json: { ...sharedGeometry(id), horizontalReference: id === '10' ? null : 'EPSG:4326',
      segments: [{ points: [{ latitudeDeg, longitudeDeg: 1 }, { latitudeDeg, longitudeDeg: 4 }] }] } });
  });
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  const canvas = map.locator('.maplibregl-canvas');
  await expect(map.locator('.gis-route-label')).toHaveCount(codes.length);
  await expect(page.locator('.company-map-feedback')).toHaveCount(0);
  await expect(map.locator('.gis-route-label[data-pipeline-id="1"]')).toHaveAttribute('data-approximate', 'false');
  await expect(map.locator('.gis-route-label[data-pipeline-id="10"]')).toHaveAttribute('data-approximate', 'true');
  await page.getByRole('button', { name: 'Fit network' }).click();
  const measure = async () => {
    // Re-sample geometry on every poll rather than retaining pre-fit positions.
    const frame = (await canvas.boundingBox())!;
    const bands: Array<{ left: number; right: number; y: number }> = [];
    for (let i = 1; i <= codes.length; i++) {
      const ends = map.locator('.gis-endpoint[data-pipeline-id="' + i + '"]');
      const a = await captureMapBox(ends.first()), b = await captureMapBox(ends.last());
      bands.push({ left: a.x + a.width / 2 - frame.x, right: b.x + b.width / 2 - frame.x, y: a.y + a.height / 2 - frame.y });
    }
    const png = await canvas.screenshot({ scale: 'css', style: '.company-map-frame .gis-controls, .company-map-feedback, .gis-place, .gis-route-label, .gis-endpoint, .company-map-hover-label, .maplibregl-control-container, .company-map-attribution { visibility: hidden !important; }' });
    return page.evaluate(async ({ data, bands }) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0); image.close();
      const bytes = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      return bands.map(({ left, right, y }) => {
        const start = Math.ceil(left + (right - left) * .15), end = Math.floor(right - (right - left) * .15);
        let covered = 0, run = 0, longest = 0, grayOuter = 0, widthSum = 0;
        const cy = Math.round(y);
        for (let x = start; x < end; x++) {
          // A 2 px antialiased stroke (especially a fractional dash or a
          // subpixel-aligned solid line) need not contain a saturated center
          // pixel. Integrate the red ink across its perpendicular pixel band.
          // Use the local background above/below the stroke and reject
          // off-color evidence rather than counting dark basemap borders.
          const above = ((cy - 7) * canvas.width + x) * 4;
          const below = ((cy + 7) * canvas.width + x) * 4;
          const bg = [0, 1, 2].map(c => (bytes[above + c] + bytes[below + c]) / 2);
          const delta = [255 - bg[0], -bg[1], -bg[2]];
          const norm = delta.reduce((n, v) => n + v * v, 0);
          let ink = 0;
          for (let dy = -6; dy <= 6; dy++) {
            const p = ((cy + dy) * canvas.width + x) * 4;
            if (Math.abs(dy) >= 2 && [57, 67, 75].every((v, c) => Math.abs(bytes[p + c] - v) < 12)) grayOuter++;
            if (norm <= 1000) continue;
            const alpha = Math.max(0, Math.min(1,
              delta.reduce((n, v, c) => n + v * (bytes[p + c] - bg[c]), 0) / norm));
            const residual = Math.max(...delta.map((v, c) => Math.abs(bytes[p + c] - (bg[c] + alpha * v))));
            if (residual <= 24) ink += alpha;
          }
          // A quarter pixel of equivalent fully opaque ink is measurable;
          // an empty dash gap has approximately zero ink. Width is integrated
          // for EVERY column, not only for center pixels classified as red.
          if (ink >= .25) { covered++; run++; longest = Math.max(longest, run); }
          else run = 0;
          widthSum += ink;
        }
        return { coverage: covered / (end - start), longest, outerCasing: grayOuter / (end - start), width: widthSum / (end - start) };
      });
    }, { data: png.toString('base64'), bands });
  };
  let measured: Awaited<ReturnType<typeof measure>> = [];
  try {
    await expect.poll(async () => {
      const rows = measured = await measure();
      return {
        solid: rows[0].coverage > .95,
        patterned: rows.slice(1, 9).every(row => row.coverage > .1 && row.coverage < .96),
        unverifiedSolid: rows[9].coverage > .95 && Math.abs(rows[0].coverage - rows[9].coverage) < .04,
        sameThinWidth: [rows[0], rows[9]].every(row => row.width >= 1.4 && row.width <= 2.6) && Math.abs(rows[0].width - rows[9].width) < .5,
        noApproximationCasing: [rows[0], rows[9]].every(row => row.outerCasing < .02),
        longBeforeShort: rows[1].longest > rows[2].longest,
        shortBeforeDot: rows[2].longest > rows[4].longest,
        sharedShort: Math.abs(rows[2].coverage - rows[3].coverage) < .08,
        sharedDot: [5, 6].every(i => Math.abs(rows[4].coverage - rows[i].coverage) < .08),
        dashDot: rows[7].longest > rows[4].longest,
        fallback: rows[8].longest < rows[1].longest,
      };
    }, { timeout: 15_000 }).toEqual({ solid: true, patterned: true, unverifiedSolid: true, sameThinWidth: true, noApproximationCasing: true, longBeforeShort: true, shortBeforeDot: true,
      sharedShort: true, sharedDot: true, dashDot: true, fallback: true });
  } finally {
    // Preserve raw run measurements for comparison against Build #441.
    console.log('P1-04C route pixel measurements ' + JSON.stringify(codes.map((code, index) =>
      ({ code, approximate: index === 9, ...measured[index] }))));
  }
});

test('P1-04A retains country boundaries above satellite and prioritizes capital symbols', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/login');
  const jpeg = await syntheticJpeg(page);
  await page.route('**/maps/satellite/manifest.json', route => route.fulfill({ json: localSatelliteManifest }));
  await page.route('**/maps/satellite/tiles/**', route => route.fulfill({ contentType: 'image/jpeg', body: jpeg }));
  await page.route('https://gibs.earthdata.nasa.gov/**', route => route.fulfill({ contentType: 'image/jpeg', body: jpeg }));
  await page.route('**/maps/natural-earth/countries.geojson', route => route.fulfill({ json: {
    type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: {
      type: 'Polygon', coordinates: [[[-20, 14], [2, 14], [2, 49], [-20, 49], [-20, 14]]],
    } }, { type: 'Feature', properties: { ADM0_A3: 'SAH' }, geometry: {
      type: 'Polygon', coordinates: [[[2, 14], [4, 14], [4, 49], [2, 49], [2, 14]]],
    } }, { type: 'Feature', properties: { ADM0_A3: 'MAR' }, geometry: {
      type: 'Polygon', coordinates: [[[4, 14], [8, 14], [8, 49], [4, 49], [4, 14]]],
    } }, { type: 'Feature', properties: { BOUNDARY_KIND: 'REGIONAL_OUTLINE' }, geometry: {
      type: 'MultiLineString', coordinates: [[[4, 49], [2, 49], [2, 14], [4, 14]], [[4, 14], [8, 14], [8, 49], [4, 49]]],
    } }, { type: 'Feature', properties: { BOUNDARY_KIND: 'DISPUTED_TERRITORIAL_LIMIT' }, geometry: {
      type: 'LineString', coordinates: [[4, 14], [4, 49]],
    } }],
  } }));
  const town = (NAME: string, SCALERANK: number, ADM0CAP: number, coordinates: number[]) => ({
    type: 'Feature', properties: { NAME, SCALERANK, ADM0CAP }, geometry: { type: 'Point', coordinates },
  });
  await page.route('**/maps/natural-earth/places.geojson', route => route.fulfill({ json: {
    type: 'FeatureCollection', features: [
      town('Colliding city', 1, 0, [1, 34]), town('Capital', 10, 1, [1, 34]),
      town('Major city', 2, 0, [6, 34]), town('Rank five', 5, 0, [-2, 34]), town('Rank ten', 10, 0, [2.25, 34]),
      town('Rank eight', 8, 0, [2.35, 34.55]),
    ],
  } }));
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: {
    items: [{ ...sharedPipeline('1'), productCode: 'GN', operationalStatusCode: 'IN_SERVICE' }], nextAfterId: null,
  } }));
  await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: { items: [], nextAfterId: null } }));
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => route.fulfill({ json: {
    ...sharedGeometry('1'), horizontalReference: 'EPSG:4326',
    segments: [{ points: [{ latitudeDeg: 34, longitudeDeg: -4 }, { latitudeDeg: 34, longitudeDeg: 8 }] }],
  } }));
  await page.route('**' + sharedMapApi + '/places?*', route => route.fulfill({ json: { items: [
    { pointId: '1', label: 'Zone', kind: 'INTEREST_ZONE', priority: 90, location: { latitudeDeg: 33.52, longitudeDeg: 2 } },
    { pointId: '2', label: 'Major city', kind: 'CITY', priority: 1, location: { latitudeDeg: 34, longitudeDeg: 6.01 } },
  ], nextAfterId: null } }));
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  const canvas = map.locator('.maplibregl-canvas');
  await expect(map.locator('.gis-route-label')).toHaveCount(1);
  await page.getByRole('button', { name: 'Fit network' }).click();
  const capital = map.locator('.gis-place[data-capital="true"]');
  await expect(capital).toHaveText('★Capital');
  await expect(capital).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(map.locator('.gis-place').filter({ hasText: 'Colliding city' })).toHaveCount(0);
  await expect(map.locator('.gis-place[data-capital="false"]').filter({ hasText: 'Major city' })).toContainText('●');
  const ends = map.locator('.gis-endpoint[data-pipeline-id="1"]');
  const a = await captureMapBox(ends.first()), b = await captureMapBox(ends.last());
  const frame = (await canvas.boundingBox())!;
  const x = (a.x + a.width / 2 + b.x + b.width / 2) / 2 - frame.x;
  const disputedX = a.x + a.width / 2 + (b.x + b.width / 2 - a.x - a.width / 2) * 2 / 3 - frame.x;
  const y = a.y + a.height / 2 - frame.y;
  const readBoundary = async () => {
    const png = await canvas.screenshot({ scale: 'css', style: '.company-map-frame .gis-controls, .company-map-feedback, .gis-place, .gis-route-label, .gis-endpoint, .maplibregl-control-container, .company-map-attribution { visibility: hidden !important; }' });
    return page.evaluate(async ({ data, x, disputedX, y }) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const buffer = document.createElement('canvas'); buffer.width = image.width; buffer.height = image.height;
      const ctx = buffer.getContext('2d')!; ctx.drawImage(image, 0, 0); image.close();
      const bytes = ctx.getImageData(0, 0, buffer.width, buffer.height).data;
      const pixel = (px: number, py: number) => Array.from(bytes.slice((py * buffer.width + px) * 4, (py * buffer.width + px) * 4 + 3));
      let border = 0, purple = 0, red = 0, disputedRows = 0;
      for (let dy = -100; dy < -20; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const [r, g, b] = pixel(Math.round(x) + dx, Math.round(y) + dy);
          // Country line is dark desaturated blue-grey, including antialiased pixels over imagery.
          if (Math.max(r, g, b) - Math.min(r, g, b) < 65 && r < 150 && g < 150 && b < 165) border++;
        }
        let disputed = false;
        for (let dx = -2; dx <= 2; dx++) {
          const [r, g, b] = pixel(Math.round(disputedX) + dx, Math.round(y) + dy);
          if (Math.max(r, g, b) - Math.min(r, g, b) < 65 && r < 160 && g < 160 && b < 175) disputed = true;
        }
        if (disputed) disputedRows++;
        const [r, g, b] = pixel(Math.round(x) + 15, Math.round(y) + dy);
        if (r > 130 && r < 185 && g < 85 && b > 165) purple++;
      }
      for (let dx = -2; dx <= 2; dx++) {
        const [r, g, b] = pixel(Math.round(x) + dx, Math.round(y));
        if (r > 220 && g < 50 && b < 50) red++;
      }
      return { border: border > 25, dashedDispute: disputedRows > 15 && disputedRows < 70, raster: purple > 50, route: red > 0 };
    }, { data: png.toString('base64'), x, disputedX, y });
  };
  await expect.poll(readBoundary).toEqual({ border: true, dashedDispute: true, raster: false, route: true });
  const layout = () => map.locator('.gis-place').evaluateAll(nodes => nodes.map(node => {
    const rect = node.getBoundingClientRect();
    return [node.textContent, Math.round(rect.x), Math.round(rect.y)];
  }));
  const standard = await layout();
  await page.getByRole('button', { name: 'Basemap', exact: true }).click();
  for (const choice of ['Satellite (Local)', 'Satellite (Online)']) {
    await page.getByRole('button', { name: choice, exact: true }).click();
    await expect.poll(readBoundary, { timeout: 15_000 }).toEqual({ border: true, dashedDispute: true, raster: true, route: true });
    expect(await layout()).toEqual(standard);
  }
  await page.getByRole('button', { name: 'Standard', exact: true }).click();
  await expect.poll(readBoundary).toEqual({ border: true, dashedDispute: true, raster: false, route: true });
  await page.getByRole('button', { name: 'Basemap', exact: true }).press('Escape');
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await expect(map.locator('.gis-place[data-capital="true"]')).toContainText('Capital');
  await expect(map.locator('.gis-place[data-scale-rank="10"][data-capital="false"]')).toHaveCount(0);
  // The two endpoints span 12 degrees on a 512 CSS pixel Mercator world at zoom zero.
  const band = async () => Math.floor(Math.log2(await ends.evaluateAll(nodes =>
    Math.abs(nodes[1].getBoundingClientRect().x - nodes[0].getBoundingClientRect().x)) * 360 / (12 * 512)));
  const rank = (n: number) => map.locator('.gis-place:not([data-supplement])[data-capital="false"][data-scale-rank="' + n + '"]');
  if (await band() < 4) await expect(map.locator('.gis-place[data-point-id="2"]')).toHaveCount(0);
  await expect(rank(5)).toHaveCount(0);
  // Refit the route before testing the threshold; viewport still governs final labels.
  await page.getByRole('button', { name: 'Fit network' }).click();
  const zone = map.locator('.gis-place[data-point-id="1"][data-place-kind="INTEREST_ZONE"]');
  await expect(map.locator('.gis-place[data-point-id="2"]')).toHaveText('●Major city');
  await expect(rank(5)).toHaveCount(0);
  await expect(zone).toHaveCount(0);
  await zoomLandingAtLeast(page, 6);
  await expect(zone).toHaveCount(1);
  await expect(rank(10)).toHaveCount(0);
  await zoomLandingAtLeast(page, 8);
  await expect(rank(10)).toHaveText('●Rank ten');
});

test('P1-04C preserves the checked geographic asset and separates the disputed limit', () => {
  const bytes = readFileSync(new URL('../public/maps/natural-earth/countries.geojson', import.meta.url));
  expect(createHash('sha256').update(bytes).digest('hex')).toBe('d84d6c7fb1f076bed491d3049daf3403b573fc3ec02ecd45fbd65db61ce8ea50');
  const collection = JSON.parse(bytes.toString('utf8'));
  expect(collection.type).toBe('FeatureCollection');
  expect(collection.features).toHaveLength(244);
  type Feature = { properties: { ADM0_A3?: string; BOUNDARY_KIND?: string }; geometry: { type: string; coordinates: number[][][] } };
  const features: Feature[] = collection.features;
  const polygons = features.filter(f => ['Polygon', 'MultiPolygon'].includes(f.geometry.type));
  expect(polygons).toHaveLength(242);
  const outline = features.filter(f => f.properties.BOUNDARY_KIND === 'REGIONAL_OUTLINE');
  const limit = features.filter(f => f.properties.BOUNDARY_KIND === 'DISPUTED_TERRITORIAL_LIMIT');
  expect(outline).toHaveLength(1);
  expect(limit).toHaveLength(1);
  expect(limit[0].geometry).toEqual({ type: 'LineString', coordinates: [[-13.176, 27.656], [-8.818, 27.656]] });
  expect(outline[0].geometry.type).toBe('MultiLineString');
  const [A, B] = [[-13.176, 27.656], [-8.818, 27.656]];
  const edge = (a: number[], b: number[]) => JSON.stringify([a, b]);
  for (const ring of outline[0].geometry.coordinates) {
    const edges = ring.slice(1).map((point, i) => edge(ring[i], point));
    expect(edges).not.toContain(edge(A, B));
    expect(edges).not.toContain(edge(B, A));
  }
  const west = polygons.find(f => f.properties.ADM0_A3 === 'SAH')!;
  const morocco = polygons.find(f => f.properties.ADM0_A3 === 'MAR')!;
  function contains(ring: number[][], [x, y]: number[]) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  for (const point of [[-13, 26], [-9, 26.5]]) {
    expect(contains(west.geometry.coordinates[0], point)).toBe(true);
    expect(contains(morocco.geometry.coordinates[0], point)).toBe(false);
  }
  expect(contains(morocco.geometry.coordinates[0], [-10, 28])).toBe(true);
  expect(contains(west.geometry.coordinates[0], [-10, 28])).toBe(false);
});

test('P1-04D displays curated geographic context without asset admission or duplicate public cities', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const point = (pointId: string, kind: 'CITY' | 'INTEREST_ZONE', label: string, latitudeDeg: number, longitudeDeg: number, priority = 50) =>
    ({ pointId, kind, label, location: { latitudeDeg, longitudeDeg }, priority });
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: { items: [sharedPipeline('1')], nextAfterId: null } }));
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => route.fulfill({ json: { ...sharedGeometry('1'),
    segments: [{ points: [{ latitudeDeg: 36.7, longitudeDeg: 2.7 }, { latitudeDeg: 36.8, longitudeDeg: 3.4 }] }] } }));
  await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: { items: [], nextAfterId: null } }));
  await page.route('**/maps/natural-earth/places.geojson', route => route.fulfill({ json: {
    type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { NAME: 'Algiers', SCALERANK: 1, ADM0CAP: 1 }, geometry: { type: 'Point', coordinates: [3.05,36.75] } },
      { type: 'Feature', properties: { NAME: 'Alger', SCALERANK: 1, ADM0CAP: 0 }, geometry: { type: 'Point', coordinates: [3.35,36.75] } },
    ],
  } }));
  await page.route('**' + sharedMapApi + '/places?*', route => route.fulfill({ json: { items: [
    point('1', 'CITY', 'Alger', 36.75, 3.05, 100),
    point('2', 'CITY', 'Synthetic locality', 36.75, 2.76),
    point('3', 'INTEREST_ZONE', 'Synthetic interest zone', 36.75, 3.2, 90),
  ], nextAfterId: null } }));
  const external: string[] = [], detail: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && !['localhost', '127.0.0.1'].includes(url.hostname)) external.push(url.href);
    if (url.pathname.startsWith(workspaceNetwork + '/assets/')) detail.push(url.pathname);
  });
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  const city = map.locator('.gis-place[data-point-id="1"]');
  const zone = map.locator('.gis-place[data-point-id="3"]');
  await expect(city).toHaveText('★Alger');
  await expect(map.locator('.gis-place').filter({ hasText: 'Algiers' })).toHaveCount(0);
  await expect(map.locator('.gis-place').filter({ hasText: 'Alger' })).toHaveCount(2);
  await expect(zone).toHaveText('◆Synthetic interest zone');
  await expect(map.locator('.gis-place[data-point-id="2"]')).toBeVisible();
  await expect(zone).toHaveCSS('pointer-events', 'none');
  const trigger = page.getByRole('button', { name: 'Filters', exact: true });
  await trigger.click();
  const panel = page.getByRole('region', { name: 'Filters', exact: true });
  await panel.getByRole('checkbox', { name: 'Cities/localities', exact: true }).uncheck();
  await expect(map.locator('.gis-place[data-place-kind="CITY"]')).toHaveCount(0);
  await expect(zone).toBeVisible();
  await panel.getByRole('checkbox', { name: 'Zones of interest', exact: true }).uncheck();
  await expect(map.locator('.gis-place')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Reset filters' }).click();
  await expect(city).toBeVisible();
  await expect(zone).toBeVisible();
  await trigger.press('Escape');
  for (let i = 0; i < 7; i++) await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await expect(zone).toHaveCount(0);
  await expect(city).toBeVisible();
  expect(detail).toEqual([]);
  expect(external).toEqual([]);
});

test('W2 fits dense multilingual place labels to the viewport without extra reads', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const base = 9007199254740992n;
  const row = (index: number, label: string, longitudeDeg: number, latitudeDeg: number, priority: number) => ({
    pointId: String(base + BigInt(index)), kind: 'CITY', label, priority, location: { latitudeDeg, longitudeDeg },
  });
  const items = [
    row(0, 'Lower priority', 2, 34, 10),
    row(1, 'مدينة تجريبية · Très longue appellation '.repeat(3), 2, 34, 100),
    row(2, 'Larger identifier', 2, 34, 100),
    row(3, 'Outside region', 72, 34, 100),
    row(4, 'Outside viewport', 20, 20, 100),
    ...Array.from({ length: 40 }, (_, i) => row(i + 5, 'C' + i, 1.65 + (i % 8) * 0.1, 33.86 + Math.floor(i / 8) * 0.07, 20)),
  ];
  const reads: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith(sharedMapApi) || !['localhost', '127.0.0.1'].includes(url.hostname)) reads.push(url.href);
  });
  await page.route('**/maps/natural-earth/places.geojson', route => route.fulfill({ json: { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { NAME: 'Outside', SCALERANK: 1, ADM0CAP: 1 }, geometry: { type: 'Point', coordinates: [72, 34] } },
  ] } }));
  await page.route('**' + sharedMapApi + '/places?*', route => route.fulfill({ json: { items, nextAfterId: null } }));
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: { items: [sharedPipeline('1')], nextAfterId: null } }));
  await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: { items: [], nextAfterId: null } }));
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => route.fulfill({ json: {
    ...sharedGeometry('1'), segments: [{ points: [{ latitudeDeg: 34, longitudeDeg: 1.5 }, { latitudeDeg: 34, longitudeDeg: 2.5 }] }],
  } }));
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  const labels = map.locator('.gis-place');
  const winner = labels.filter({ hasText: 'مدينة' });
  await expect(winner).toHaveAttribute('data-point-id', items[1].pointId);
  await expect(winner).toHaveCSS('pointer-events', 'none');
  await expect(winner).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(labels.filter({ hasText: /Lower priority|Larger identifier|Outside/ })).toHaveCount(0);
  const fits = () => map.evaluate(container => {
    const frame = container.getBoundingClientRect();
    const boxes = Array.from(container.querySelectorAll('.gis-place'), node => node.getBoundingClientRect());
    const cap = Math.max(12, Math.min(120, Math.floor(container.clientWidth * container.clientHeight / 6000)));
    return boxes.length > 0 && boxes.length <= cap && boxes.every((r, i) =>
      r.width > 0 && r.left >= frame.left && r.right <= frame.right && r.top >= frame.top && r.bottom <= frame.bottom &&
      boxes.slice(0, i).every(b => b.right <= r.left || r.right <= b.left || b.bottom <= r.top || r.bottom <= b.top));
  });
  await expect.poll(fits).toBe(true);
  const wide = await labels.count();
  expect(wide).toBeGreaterThan(18);
  const baseline = reads.slice();
  await page.setViewportSize({ width: 390, height: 740 });
  await expect.poll(() => labels.count()).toBeLessThan(wide);
  await expect.poll(fits).toBe(true);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(fits).toBe(true);
  const canvas = map.locator('canvas');
  await canvas.focus();
  await canvas.press('ArrowRight');
  await expect.poll(fits).toBe(true);
  expect(reads).toEqual(baseline);
});

test('P1-04D isolates geographic paging failures, discards superseded locales and clears on denial', async ({ page }) => {
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: { items: [sharedPipeline('1')], nextAfterId: null } }));
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => route.fulfill({ json: sharedGeometry('1') }));
  const staleFacilityRow = (id: string, label: string) => ({
    assetId: 'facility:' + id, code: 'FAC_' + id, label, facilityTypeCode: null,
    facilityTypeLabel: 'Unclassified', facilityCategory: null, station: false, terminal: false, markerKind: 'other', productCodes: [], location: { latitudeDeg: 34, longitudeDeg: 2 },
  });
  let facilityRelease = () => {};
  const facilityDelayed = new Promise<void>(resolve => { facilityRelease = resolve; });
  let facilityStarted = () => {};
  const facilityPending = new Promise<void>(resolve => { facilityStarted = resolve; });
  await page.route('**' + sharedMapApi + '/facilities?*', async route => {
    const query = new URL(route.request().url()).searchParams;
    if (mode !== 'locale') return route.fulfill({ json: { items: [], nextAfterId: null } });
    if (query.get('language') === 'fr') {
      if (!query.has('afterId')) return route.fulfill({ json: { items: [staleFacilityRow('31', 'Old locale facility')], nextAfterId: '31' } });
      facilityStarted();
      await facilityDelayed;
      return route.fulfill({ json: { items: [staleFacilityRow('32', 'Old continuation')], nextAfterId: null } }).catch(() => {});
    }
    return route.fulfill({ json: { items: [staleFacilityRow('33', 'Current facility')], nextAfterId: null } });
  });
  // Two complete 4,000-row traversals plus retries and locale changes.
  test.setTimeout(90_000);
  let mode: 'limited' | 'terminal' | 'stalled' | 'partial' | 'malformed' | 'unavailable' | 'empty' | 'locale' | 'denied' = 'limited';
  const cursors: (string | null)[] = [];
  let release = () => {};
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let started = () => {};
  const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route('**' + sharedMapApi + '/places?*', async route => {
    const query = new URL(route.request().url()).searchParams;
    const cursor = query.get('afterId');
    cursors.push(cursor);
    const id = String(Number(cursor) + 1);
    const row = { pointId: id, kind: 'CITY', label: 'Place ' + id, location: { latitudeDeg: 34, longitudeDeg: 2 }, priority: 50 };
    if (mode === 'limited' || mode === 'terminal') {
      const items = Array.from({ length: 50 }, (_, i) => {
        const pointId = String(Number(cursor) + i + 1);
        return { ...row, pointId, label: 'Place ' + pointId, priority: pointId === '4000' ? 100 : 50 };
      });
      const last = items[49].pointId;
      return route.fulfill({ json: { items, nextAfterId: mode === 'terminal' && last === '4000' ? null : last } });
    }
    if (mode === 'stalled' && cursor) return route.fulfill({ json: { items: [row], nextAfterId: cursor } });
    if (mode === 'denied') return route.fulfill({ status: 403 });
    if (mode === 'unavailable' || mode === 'partial' && cursor) return route.fulfill({ status: 503 });
    if (mode === 'malformed') return route.fulfill({ json: { items: [{ ...row, priority: 101 }], nextAfterId: null } });
    if (mode === 'empty') return route.fulfill({ json: { items: [], nextAfterId: null } });
    if (mode === 'locale') {
      const language = query.get('language');
      if (language === 'fr') { started(); await delayed; }
      return route.fulfill({ json: { items: [{ ...row, label: language === 'ar' ? 'مدينة حديثة' : 'Old locale city' }], nextAfterId: null } })
        .catch(error => { if (language !== 'fr') throw error; });
    }
    return route.fulfill({ json: { items: [row], nextAfterId: id } });
  });
  try {
    await signIn(page, '/login');
    const map = sharedMapRegion(page);
    const status = page.getByRole('status');
    await expect(status).toContainText('Geographic reference coverage is limited.', { timeout: 30_000 });
    const expected = [null, ...Array.from({ length: 79 }, (_, i) => String((i + 1) * 50))];
    await expect(map.locator('.gis-place[data-point-id="4000"]')).toContainText('Place 4000', { timeout: 30_000 });
    expect(cursors).toEqual(expected);
    const retry = () => retryCompanyMap(page);
    cursors.length = 0;
    mode = 'stalled'; await retry();
    await expect(status).toContainText('Some geographic reference data could not be loaded.');
    await expect(map.locator('.gis-place[data-point-id="1"]')).toContainText('Place 1');
    expect(cursors).toEqual([null, '1']);
    mode = 'partial'; await retry();
    await expect(status).toContainText('Some geographic reference data could not be loaded.');
    await expect(map.locator('.gis-route-label')).toHaveCount(1);
    mode = 'malformed'; await retry();
    await expect(status).toContainText('Geographic reference data is unavailable.');
    await expect(map.locator('.gis-route-label')).toHaveCount(1);
    mode = 'unavailable'; await retry();
    await expect(status).toContainText('Geographic reference data is unavailable.');
    await expect(map.locator('.gis-route-label')).toHaveCount(1);
    cursors.length = 0;
    mode = 'terminal'; await retry();
    await expect(map.locator('.gis-place[data-point-id="4000"]')).toContainText('Place 4000', { timeout: 30_000 });
    expect(cursors).toEqual(expected);
    await expect(status).toHaveCount(0);
    mode = 'empty';
    await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
    await expect(map.locator('.gis-place[data-point-id]')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'اللغة' }).selectOption('en');
    await expect(status).toHaveCount(0);
    await expect(map.locator('.gis-route-label')).toHaveCount(1);
    mode = 'locale';
    await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
    await Promise.all([pending, facilityPending]);
    await page.getByRole('combobox', { name: 'Langue' }).selectOption('ar');
    const current = page.locator('.gis-place[data-point-id="1"]');
    await expect(current).toContainText('مدينة حديثة');
    await expect(page.locator('.gis-facility[data-asset-id="facility:33"]')).toHaveCount(1);
    facilityRelease();
    release();
    await expect(current).toContainText('مدينة حديثة');
    await expect(page.locator('.gis-facility[data-asset-id="facility:31"], .gis-facility[data-asset-id="facility:32"]')).toHaveCount(0);
    mode = 'denied';
    await page.getByRole('combobox', { name: 'اللغة' }).selectOption('en');
    await expect(status).toContainText('Company map data is unavailable.');
    await expect(map.locator('.gis-route-label, .gis-facility, .gis-place[data-point-id]')).toHaveCount(0);

    // Cancel a continuation while the first page is already decoded.
    await page.route('**' + api + '/auth/logout', route => route.fulfill({ status: 204 }));
    let resume = () => {};
    const continuation = new Promise<void>(resolve => { resume = resolve; });
    const isNextPage = (url: URL) => url.pathname.endsWith('/map/places') && url.searchParams.has('afterId');
    const isFacilityNext = (url: URL) => url.pathname.endsWith('/map/facilities') && url.searchParams.has('afterId');
    const inventoryRequests: string[] = [];
    page.on('request', req => { if (new URL(req.url()).pathname.endsWith('/map/inventory')) inventoryRequests.push(req.url()); });
    await page.route('**' + sharedMapApi + '/facilities?*', async route => {
      const next = isFacilityNext(new URL(route.request().url()));
      if (next) await continuation;
      return route.fulfill({ json: { items: [staleFacilityRow(next ? '42' : '41', 'Previous session facility')], nextAfterId: next ? null : '41' } })
        .catch(error => { if (!next) throw error; });
    });
    await page.route('**' + sharedMapApi + '/places?*', async route => {
      const next = isNextPage(new URL(route.request().url()));
      if (next) await continuation;
      return route.fulfill({ json: { items: [{ pointId: next ? '2' : '1', label: 'Previous session',
        location: { latitudeDeg: 34, longitudeDeg: 2 }, kind: 'CITY', priority: 90 }], nextAfterId: next ? null : '1' } })
        .catch(error => { if (!next) throw error; });
    });
    try {
      const requested = page.waitForRequest(req => isNextPage(new URL(req.url())));
      const facilityRequested = page.waitForRequest(req => isFacilityNext(new URL(req.url())));
      await retry();
      await Promise.all([requested, facilityRequested]);
      const cancelled = page.waitForEvent('requestfailed', req => isNextPage(new URL(req.url())));
      const facilityCancelled = page.waitForEvent('requestfailed', req => isFacilityNext(new URL(req.url())));
      await page.getByRole('button', { name: 'Account', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click();
      await Promise.all([cancelled, facilityCancelled]);
      expect(inventoryRequests).toEqual([]);
      await expect(map).toHaveCount(0);
      await expect(page.locator('.company-map-inventory')).toHaveCount(0);
    } finally { resume(); }
  } finally { facilityRelease(); release(); }
});


// Legacy test identity retained; P1-04E.03 supersedes the nested Stations control assertion.
test('W1 retains disabled Stations for a nonstation Transport category and other admitted types', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**' + sharedMapApi + '/pipelines', route => {
    requests.push('pipelines');
    return route.fulfill({ json: { items: [], nextAfterId: null } });
  });
  await page.route('**' + sharedMapApi + '/facilities?*', route => {
    requests.push('facilities');
    return route.fulfill({ json: { items: [
      { assetId: 'facility:31', code: 'T31', label: 'Transport terminal', facilityTypeCode: 'TRM',
        facilityTypeLabel: 'Transport terminal', facilityCategory: { code: 'TRANSPORT', label: 'Transport' },
        station: false, terminal: true, markerKind: 'terminal', productCodes: ['GN'], location: { latitudeDeg: 34, longitudeDeg: 2 } },
      { assetId: 'facility:32', code: 'P32', label: 'Production facility', facilityTypeCode: 'PROD',
        facilityTypeLabel: 'Production facility', facilityCategory: { code: 'PRODUCTION', label: 'Production' },
        station: false, terminal: false, markerKind: 'other', productCodes: ['GN'], location: { latitudeDeg: 34.1, longitudeDeg: 2.3 } },
    ], nextAfterId: null } });
  });
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-facility[data-asset-id="facility:32"]')).toHaveCount(1);
  await zoomLandingAtLeast(page, 6);
  await expect(map.locator('.gis-facility')).toHaveCount(2);
  const before = [...requests];
  await ensureMapPanel(page, 'Filters');
  const panel = page.getByRole('region', { name: 'Filters', exact: true });
  const types = panel.getByRole('group', { name: 'Facility Types', exact: true });
  await expect(types.getByRole('checkbox', { name: 'Select all', exact: true })).toBeChecked();
  const emptyStations = panel.getByRole('checkbox', { name: 'Stations', exact: true });
  await expect(emptyStations).toBeDisabled();
  await expect(emptyStations).not.toBeChecked();
  await expect(emptyStations).toHaveJSProperty('indeterminate', false);
  const transport = types.getByRole('checkbox', { name: /Facility: Transport terminal/ });
  await expect(transport).toBeEnabled();
  await expect(transport).toBeChecked();
  await transport.uncheck();
  await expect(map.locator('.gis-facility[data-asset-id="facility:31"]')).toHaveCount(0);
  await expect(map.locator('.gis-facility[data-asset-id="facility:32"]')).toHaveCount(1);
  await expect(types.getByRole('checkbox', { name: 'Transport', exact: true })).not.toBeChecked();
  await expect(emptyStations).toBeDisabled();
  await transport.check();
  await expect(map.locator('.gis-facility')).toHaveCount(2);
  expect(requests).toEqual(before);
});

test('W1 exposes renderer recovery in the Basemap panel even without camera controls', async ({ page }) => {
  await classifiedMapFixture(page);
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value(this: HTMLCanvasElement, type: string, options?: unknown) {
        return type.startsWith('webgl') ? null : Reflect.apply(original, this, [type, options]);
      },
    });
  });
  await signIn(page, '/login');
  await expect(page.getByRole('status')).toContainText('Some assets have no displayable location or route.');
  await expect(page.getByRole('alert')).toContainText('Geographic rendering unavailable');
  const basemap = page.getByRole('button', { name: 'Basemap', exact: true });
  await expect(basemap).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Zoom in', exact: true })).toBeDisabled();
  await expect(basemap).toHaveAttribute('aria-expanded', 'false');
  await basemap.press('Enter');
  const panel = page.getByRole('group', { name: 'Basemap', exact: true });
  await expect(panel.getByRole('alert')).toContainText('Geographic rendering unavailable');
  await expect(panel.getByRole('button', { name: 'Standard', exact: true })).toBeDisabled();
  await panel.getByRole('button', { name: 'Retry map', exact: true }).click();
  // The unavailable WebGL fixture remains unavailable; retry must not remove the recovery entry.
  await expect(basemap).toBeEnabled();
  await ensureMapPanel(page, 'Basemap');
  await expect(panel.getByRole('alert')).toContainText('Geographic rendering unavailable');
  await expect(panel.getByRole('button', { name: 'Retry map', exact: true })).toBeEnabled();
  await expect(page.locator('.company-map-attribution')).toBeVisible();
  await basemap.press('Escape');
  await expect(basemap).toBeFocused();
});

test('P1-05 opens authorized asset tabs, restores map layers, and clears data on live denial', async ({ page }) => {
  await classifiedMapFixture(page);
  await page.goto('/login');
  const jpeg = await syntheticJpeg(page);
  await page.route('https://gibs.earthdata.nasa.gov/**', route => route.fulfill({ contentType: 'image/jpeg', body: jpeg }));
  const paths: string[] = [];
  let denied = false;
  await page.route('**' + workspaceNetwork + '/pipelines/1/geometry*', route => {
    paths.push('geometry');
    return route.fulfill({ json: resourceGeometry(alpha, mapPipeline('1', 'P1-05 pipeline'), []) });
  });
  await page.route('**' + workspaceNetwork + '/pipelines/1/schematic', route => {
    paths.push('schematic');
    return route.fulfill({ json: { ...graph(alpha), connections: graph(alpha).connections.map(row => ({ ...row, pipelineId: '1' })), pipeline: mapPipeline('1', 'P1-05 pipeline') } });
  });
  await page.route('**' + workspaceNetwork + '/pipelines/1/alarms*', route => {
    paths.push('pipeline-alarms');
    return route.fulfill({ status: 403 });
  });
  await page.route('**' + workspaceNetwork + '/assets/facility%3A31/alarms*', route => {
    const url = new URL(route.request().url());
    paths.push('alarms');
    expect(url.searchParams.get('language')).toBe('en');
    if (denied) return route.fulfill({ status: 403 });
    const after = url.searchParams.get('afterId');
    const items = Array.from({ length: after ? 1 : 50 }, (_, i) => ({
      alarmId: String(after ? 51 : i + 1), alarmNumber: 'P105-' + (after ? 51 : i + 1),
      title: 'Synthetic recorded alarm', raisedAt: '2026-12-10T20:00:01Z', firstDetectedAt: '2026-12-10T20:00:00Z',
      type: catalogLabel('PROCESS'), severity: catalogLabel('SERIOUS'), status: null,
      topologyRevisionId: '2', provenance: 'RECORDED_SUBJECT',
    }));
    return route.fulfill({ json: { subjectTypeCode: 'FACILITY', subjectId: '31', items, nextAfterId: after ? null : '50' } });
  });
  await page.route('**' + workspaceNetwork + '/assets/facility%3A31?*', route => route.fulfill({
    json: resourceAsset({ ...facility, assetId: 'facility:31', label: 'P1-05 station' }),
  }));
  await page.route('**' + workspaceNetwork + '/assets/facility%3A31/composition*', route => {
    const url = new URL(route.request().url());
    const next = url.searchParams.get('afterFacilityId');
    expect(url.searchParams.has('afterInstallationId')).toBe(false);
    return route.fulfill({ json: { assetId: 'facility:31', asOfDate: '2026-12-10',
      children: responsePage(Array.from({ length: next ? 1 : 50 }, (_, i) => ({
        assetId: 'facility:' + (next ? 151 : 101 + i), code: 'CHILD-' + (next ? 151 : 101 + i), label: 'Test child',
        facilityType: catalogLabel('STATION'), assetStatus: catalogLabel('CURRENT'),
      })), next ? null : '150'),
      equipment: responsePage([{ installationId: '1', equipmentId: '1', code: 'TEST-PUMP', label: 'Test pump',
        equipmentType: catalogLabel('PUMP'), assetStatus: catalogLabel('CURRENT'), modelCode: 'MODEL', modelLabel: 'Pump model',
        installationDate: '2026-12-09', commissioningDate: null }]),
    } });
  });
  await r09Admission(page, () => ['facility.read']);
  const ref = { id: '1', code: 'STATION', label: 'Station', active: true, countryId: null,
    categoryId: null, categoryCode: null, categoryLabel: null, station: null, markerKind: null, graphicalSymbolRef: null };
  const summary = (id: string) => ({ facilityId: id, code: 'CHILD-' + id, name: 'Child ' + id, version: '8',
    facilityType: ref, assetStatus: ref, locationId: null, decommissioningDate: null, retirementDate: null });
  let childReads = 0, equipmentReads = 0;
  await page.route('**' + api + '/facilities/31/equipment?*', route => { equipmentReads++; return route.fulfill({ status: 403 }); });
  await page.route('**' + api + '/facilities/31?*', route => route.fulfill({ json: {
    ...summary('31'), nominalCapacity: null, capacityUnitCode: null, installationDate: null, commissioningDate: null,
    ownerOrganizationUnitId: '1', ownerLabel: 'Owner', managerOrganizationUnitId: null, managerLabel: null,
    supplierPartyId: null, supplierLabel: null, parentFacilityId: null, parentLabel: null, location: null } }));
  await page.route('**' + api + '/facilities/31/children?*', route => {
    childReads++;
    const url = new URL(route.request().url());
    expect(url.searchParams.get('companyId')).toBe('1');
    const after = url.searchParams.get('afterId');
    expect(['0', '150']).toContain(after);
    return route.fulfill({ json: { items: after === '150' ? [summary('151')] :
      Array.from({ length: 50 }, (_, i) => summary(String(101 + i))), nextAfterId: after === '150' ? null : '150' } });
  });
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  const route = map.locator('button.gis-route-label[data-pipeline-id="1"]');
  await expect(route).toHaveCount(1);
  const layers = () => page.getByRole('button', { name: 'Filters', exact: true });
  await layers().click();
  const cities = page.getByRole('checkbox', { name: 'Cities/localities', exact: true });
  await cities.uncheck();
  await layers().click();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const basemap = page.getByRole('button', { name: 'Basemap', exact: true });
  const online = page.getByRole('button', { name: 'Satellite (Online)', exact: true });
  await basemap.click();
  await online.click();
  await expect(online).toHaveAttribute('aria-pressed', 'true');
  await basemap.press('Escape');
  const endpoint = map.locator('.gis-endpoint[data-pipeline-id="1"]').first();
  const cameraPosition = await captureMapBox(endpoint);
  const restored = async () => {
    await expect.poll(async () => {
      const position = await readMapBox(endpoint);
      return !!position && Math.abs(position.x - cameraPosition.x) <= 2
        && Math.abs(position.y - cameraPosition.y) <= 2;
    }).toBe(true);
    await basemap.click();
    await expect(online).toHaveAttribute('aria-pressed', 'true');
    await basemap.press('Escape');
  };
  // A non-asset sidebar exit must preserve the same session presentation.
  await page.locator('#desktop-nav').getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/network\/map$/);
  await restored();
  await layers().click();
  await expect(cities).not.toBeChecked();
  await layers().click();
  await route.focus();
  await route.press('Enter');
  await expect(page.getByText('65.000 m³/h')).toBeVisible();
  await expect(page.getByText('70.000 bar(a)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Telemetry' })).toBeDisabled();
  expect(paths.every(path => path === 'geometry')).toBe(true);
  await page.goBack();
  await restored();
  await route.focus();
  await route.press('Enter');
  // Map activation waits for an authorized geometry read before pushing the route.
  await expect(page).toHaveURL(/\/network\/pipelines\/1$/);
  await expect(page.getByRole('link', { name: 'Back to system map', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/network\/map$/);
  await restored();
  await expect(route).toHaveCount(1);
  await layers().click();
  await expect(cities).not.toBeChecked();
  await layers().click();
  await route.focus();
  await route.press('Enter');
  const tabs = page.getByRole('navigation', { name: 'Views', exact: true });
  await tabs.getByRole('link', { name: 'Physical Diagram' }).click();
  await expect(page.locator('.physical')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Inspect recorded topology', exact: true })).toHaveCount(0);
  await openPath(page, new URL(page.url()).pathname + '/evidence');
  await expect(page.getByRole('region', { name: 'Network schematic' })).toBeVisible();
  expect(paths.filter(path => path !== 'geometry')).toEqual(['schematic', 'schematic']);
  await expect(tabs.getByRole('button', { name: 'Alarms', exact: true })).toBeDisabled();
  await expect(tabs.getByRole('link', { name: 'Alarms', exact: true })).toHaveCount(0);
  await expect(tabs.locator(':scope > :last-child')).toHaveText('Alarms');
  await openPath(page, '/network/pipelines/1/alarms');
  await expect(page).toHaveURL(/\/network\/pipelines\/1$/);
  await expect(tabs.getByRole('link', { name: 'Information', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(paths).not.toContain('pipeline-alarms');
  await openPath(page, '/network/assets/facility%3A31');
  await expect(page.locator('.facility-information .org-detail')).toBeVisible();
  const informationGap = await page.locator('.facility-information .org-detail')
    .evaluate(panel => getComputedStyle(panel).rowGap);
  await openPath(page, '/network/assets/facility%3A31/composition');
  await expect(page.getByRole('heading', { level: 1, name: 'P1-05 station', exact: true })).toBeVisible();
  const compositionStack = page.locator('.facility-composition');
  await expect(compositionStack).toHaveCSS('row-gap', informationGap);
  await expect(compositionStack.locator('.asset-tab-content')).toHaveCSS('row-gap', informationGap);
  await expect(page.locator('#desktop-nav').getByRole('link', { name:'Facilities', exact:true })).toHaveAttribute('aria-current','page');
  await expect(tabs.getByRole('link', { name: 'Composition', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText(/TEST-PUMP/)).toBeVisible();
  expect(equipmentReads).toBe(0);
  await expect(page.getByRole('button', { name: 'Telemetry' })).toBeDisabled();
  const composition = page.locator('.fac-composition-associations');
  const toggle = composition.getByRole('button', { name: /Facilities/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(childReads).toBe(0);
  await toggle.click();
  await expect(composition.getByText('Child 101', { exact: true })).toBeVisible();
  await expect(composition.getByRole('button', { name: 'Link Facility' })).toHaveCount(0);
  await composition.getByRole('button', { name: 'Next page' }).click();
  await expect(composition.getByText('Child 151', { exact: true })).toBeVisible();
  await expect(page.getByText(/TEST-PUMP/)).toBeVisible();
  expect(equipmentReads).toBe(0);
  await expect(composition.getByText('Child 101', { exact: true })).toHaveCount(0);
  await tabs.getByRole('link', { name: 'Alarms', exact: true }).click();
  await expect(page.getByText('Status unknown').first()).toBeVisible();
  await page.getByRole('button', { name: 'Next alarms' }).click();
  await expect(page.getByRole('heading', { name: /P105-51/ })).toBeVisible();
  denied = true;
  await page.getByRole('button', { name: 'First page' }).click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(page.getByText('Synthetic recorded alarm')).toHaveCount(0);
  await expect(tabs).toHaveCount(0);
});

test('W3 groups facts and selects physical intervals locally across languages', async ({ page }) => {
  const interval = (id: string, start: number, end: number) => ({
    ...mapSegment(id, 'Section ' + id, []), startChainageKm: start, endChainageKm: end,
  });
  const data = resourceGeometry(alpha, eastPipeline, [
    interval('3', 7, 10), interval('9007199254740993', 0, 4), interval('2', 3, 5), interval('4', 10, 10),
  ]);
  const reads: string[] = [];
  await page.route('**' + workspaceNetwork + '/pipelines/*/geometry*', route => {
    reads.push('geometry');
    return route.fulfill({ json: { ...data, information: { ...data.information, installationDate: '2000-01-01',
      commissioningDate: '2000-02-01', decommissioningDate: '2099-01-01', retirementDate: '2099-12-31',
      designMinPressureBarAbsolute: 0, operatingMaxPressureBarAbsolute: 60, operatingCapacity: 45 },
      segmentDetails: data.segmentDetails.map((row, i) => i === 2 ? { ...row,
        arrivalFacility: { assetId: 'facility:52', code: 'OUTLET', label: 'Station B', localityLabel: null, graphicalSymbolRef: null }
      } : i !== 1 ? row : {
      ...row, lengthKm: '9999999999999.123456', endChainageKm: '4.000000', roughnessMm: '0.000000',
      departureFacility: { assetId: 'facility:51', code: 'INLET', label: 'Station A', localityLabel: 'Recorded locality', graphicalSymbolRef: null },
    }) } });
  });
  await page.route('**' + workspaceNetwork + '/assets/*', route => {
    reads.push(decodeURIComponent(new URL(route.request().url()).pathname));
    return route.fulfill({ status: 403 });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, '/network/pipelines/' + eastPipeline.pipelineId);
  for (const name of ['Summary', 'Physical properties', 'Design and operating limits']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  for (const fact of ['DN500', '70.000 bar(a)', '65.000 m³/h', '10.000 km']) {
    await expect(page.getByText(fact, { exact: fact !== 'Overlapping intervals' })).toBeVisible();
  }
  const summary = page.getByRole('region', { name: 'Summary', exact: true });
  await expect(page.getByRole('heading', { name: eastPipeline.label, exact: true })).toBeVisible();
  await expect(summary.getByRole('heading', { name: eastPipeline.code + ' · ' + eastPipeline.label, exact: true })).toHaveCount(0);
  await expect(summary).not.toContainText('Current topology');
  await expect(page.getByRole('heading', { name: 'Lifecycle', exact: true })).toHaveCount(0);
  for (const [label, value] of [['Installation date','2000-01-01'], ['Commissioning date','2000-02-01'],
    ['Decommissioning date','2099-01-01'], ['Retirement date','2099-12-31']]) {
    await expect(summary.locator('.record-fields > div').filter({has:page.getByText(label,{exact:true})}).locator('dd')).toHaveText(value);
  }
  const cards = page.locator('.pipeline-information > .panel');
  await expect(cards).toHaveCount(3);
  await expect(page.locator('.pipeline-information .network-map')).toHaveCount(0);
  const evidence = page.locator('.pipeline-information details');
  await expect(evidence).toHaveCount(0);
  // W13: removed evidence must not survive as hidden workspace text.
  await expect(page.locator('.pipeline-workspace')).not.toContainText('Source and dates');
  const workspaceTabs = page.locator('.pipeline-workspace .asset-tabs');
  await expect(workspaceTabs.locator(':scope > *')).toHaveText(['Information', 'Elevation profile', 'Physical Diagram', 'Telemetry', 'Alarms']);
  await expect(workspaceTabs.getByRole('button', { name: 'Alarms', exact: true })).toBeDisabled();
  await expect(workspaceTabs.locator('a[href$="/facilities"]')).toHaveCount(0);
  await expect(workspaceTabs.locator('a[href$="/coordinates"]')).toHaveCount(0);
  const activeTab = workspaceTabs.locator('a[aria-current="page"]');
  await expect(activeTab).toHaveCSS('text-decoration-line', 'none');
  await expect(activeTab).toHaveCSS('border-bottom-width', '2px');
  const inactiveTab = workspaceTabs.getByRole('link', { name: 'Elevation profile', exact: true });
  await inactiveTab.hover();
  await expect(inactiveTab).toHaveCSS('text-decoration-line', 'none');
  const width = (await page.locator('.pipeline-information').boundingBox())!.width;
  expect(await cards.evaluateAll((nodes, w) => nodes.every(node => Math.abs(node.getBoundingClientRect().width-w)<2),width)).toBe(true);
  const fields = summary.locator('.record-fields > div');
  const summaryPositions = [
    ['pipelineSystem','1','1','span 1'], ['code','1','2','span 1'], ['name','1','3','span 2'],
    ['ownerOrganizationUnitId','2','3','span 2'], ['pipelineTypeId','3','1','span 1'],
    ['operationalStatusId','3','2','span 1'], ['product','3','3','span 1'],
    ['installationDate','4','1','span 1'], ['commissioningDate','4','2','span 1'],
    ['decommissioningDate','4','3','span 1'], ['retirementDate','4','4','span 1'],
  ];
  await expect(fields.locator('dd')).toHaveCount(summaryPositions.length);
  for (const [key,row,column,end] of summaryPositions) {
    const cell = fields.filter({has:page.locator(`dd[data-value="${key}"]`)});
    await expect(cell).toHaveCSS('grid-row-start',row);
    await expect(cell).toHaveCSS('grid-column-start',column);
    await expect(cell).toHaveCSS('grid-column-end',end);
  }

  // Restored W4B/W4D grid: labels and values align within each cell,
  // with multiple cells per row on desktop and a single column on mobile.
  for (const index of [0, 1]) {
    const boxes = await cards.nth(index).locator('.record-fields > div').evaluateAll(nodes => nodes.map(node => ({
      label: node.querySelector('dt')!.getBoundingClientRect().x,
      value: node.querySelector('dd')!.getBoundingClientRect().x,
      y: node.getBoundingClientRect().y,
    })));
    expect(boxes.length).toBeGreaterThan(1);
    expect(boxes.every(box => Math.abs(box.label - box.value) < 2)).toBe(true);
    expect(Math.abs(boxes[0].y - boxes[1].y)).toBeLessThan(2);
    expect(boxes[1].label).toBeGreaterThan(boxes[0].label);
  }
  await expect(page.locator('.pipeline-workspace [data-action]')).toHaveCount(0);
  await expect(page.locator('.pipeline-workspace .pipeline-edit-actions button')).toHaveCount(0);
  await expect(page.locator('.pipeline-workspace .pipeline-inline-editor')).toHaveCount(0);
  // W13-B corrective layout must remain isolated from read-only Composition.
  await expect(page.locator('.pipeline-segment-workspace')).toHaveCount(0);
  await expect(page.locator('.segment-management-detail, .segment-coordinates, .coordinate-inline-register')).toHaveCount(0);
  // Section editing and header pagination belong exclusively to management.
  await expect(page.locator('.pipeline-workspace .pipeline-inline-section, .pipeline-workspace .coordinate-inline-heading')).toHaveCount(0);
  await expect(page.locator('.pipeline-workspace .coordinate-inline-register .segment-position')).toHaveCount(0);
  await expect(page.locator('.pipeline-workspace .segment-inspector').filter({ has: page.getByRole('heading', { name: 'Composition', exact: true }) })).toHaveCount(0);
  await page.setViewportSize({width:800,height:900});
  expect(Math.abs((await fields.nth(1).boundingBox())!.y - (await fields.nth(0).boundingBox())!.y)).toBeLessThan(2);
  expect((await fields.nth(1).boundingBox())!.x).toBeGreaterThan((await fields.nth(0).boundingBox())!.x);
  const limits = page.getByRole('table', {name:'Design and operating limits'});
  await expect(limits.getByRole('columnheader')).toHaveText(['Limit item','Design','Operating']);
  await expect(limits.getByRole('row').nth(1).getByRole('cell')).toHaveText(['70.000 bar(a)','60.000 bar(a)']);
  await expect(limits.getByRole('row').nth(2).getByRole('cell')).toHaveText(['0.000 bar(a)','Not recorded']);
  await expect(limits.getByRole('row').nth(3).getByRole('cell')).toHaveText(['65.000 m³/h','45.000 m³/h']);
  await expect(page.locator('.segment-inspector')).toHaveCount(0);
  expect(reads).toEqual(['geometry']);
  await page.setViewportSize({ width: 390, height: 820 });
  const narrow = page.locator('.pipeline-information .record-fields > div');
  expect((await narrow.nth(1).boundingBox())!.y).toBeGreaterThan((await narrow.nth(0).boundingBox())!.y);
  const localePicker = page.locator('select').filter({has:page.locator('option[value="ar"]')});
  await localePicker.selectOption('fr');
  await expect(page.getByRole('heading',{name:'Limites de conception et de service',exact:true})).toBeVisible();
  expect((await narrow.nth(1).boundingBox())!.y).toBeGreaterThan((await narrow.nth(0).boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await localePicker.selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const narrowFields = page.locator('.pipeline-information .record-fields > div');
  expect((await narrowFields.nth(0).boundingBox())!.x).toBe((await narrowFields.nth(1).boundingBox())!.x);
  expect((await narrowFields.nth(1).boundingBox())!.y).toBeGreaterThan((await narrowFields.nth(0).boundingBox())!.y);
  await expect(page.locator('.segment-inspector')).toHaveCount(0);
  expect(reads).toEqual(['geometry', 'geometry', 'geometry']);
});

test('W3 rejects inconsistent segment reads and clears evidence on denial', async ({ page }) => {
  const data = resourceGeometry(alpha, eastPipeline, [mapSegment('1', 'Private reach', []), mapSegment('2', 'Next', [])]);
  const [a, b] = data.segmentDetails;
  const invalid = [undefined, [a], [a, b, b], [b, a], [a, a], ...[
    { segmentId: '3' }, { lengthKm: '1e2' }, { wallThicknessMm: 1 }, { outsideDiameterMm: '1.0000001' },
    { endChainageKm: '2' }, { roughnessMm: undefined }, { installationDate: '2026-02-29' },
    { arrivalFacility: { assetId: 'pipeline:1', code: 'BAD', label: 'Wrong' } },
  ].map(change => [{ ...a, ...change }, b])];
  let reads = 0;
  await page.route('**' + workspaceNetwork + '/pipelines/*/geometry*', route => {
    const index = reads++;
    if (index < invalid.length) return route.fulfill({ json: { ...data, segmentDetails: invalid[index] } });
    if (index === invalid.length) return route.fulfill({ json: { ...data,
      segments: [{ ...data.segments[0], endChainageKm: 0 }], segmentDetails: [{ ...a, endChainageKm: '0' }] } });
    return route.fulfill({ status: 403 });
  });
  await signIn(page, '/network/pipelines/' + eastPipeline.pipelineId);
  for (let index = 0; index < invalid.length; index++) {
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('.segment-inspector')).toHaveCount(0);
    const next = page.waitForResponse(response => response.url().includes('/geometry?'));
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await next;
  }
  await expect(page.locator('.pipeline-information')).toBeVisible();
  await expect(page.locator('.segment-inspector')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText(/Private reach/)).toHaveCount(0);
  await expect(page.locator('.segment-inspector')).toHaveCount(0);
});

test('W4B rejects malformed additive pipeline fields and clears protected evidence', async ({ page }) => {
  const pipeline = mapPipeline('9', 'W4B admitted line');
  const points = Array.from({length:62}, (_,i) => ({
    ...mapSegment(String(i+1),'W4B reach '+(i+1),[]), startChainageKm:i,endChainageKm:i+1,
  })).reverse();
  const base = resourceGeometry(alpha,pipeline,points);
  const endpoint = {assetId:'facility:31',code:'STATION_31',label:'Alpha station',graphicalSymbolRef:null,localityLabel:'Actual locality'};
  const withEndpoint = (ref: unknown) => ({...base,segmentDetails:base.segmentDetails.map((row,i)=>i===61?{...row,departureFacility:ref}:row)});
  const withDates = (fields: object) => ({...base,information:{...base.information,...fields}});
  const malformed = [
    withDates({decommissioningDate:undefined}), withDates({retirementDate:undefined}),
    withDates({decommissioningDate:'2026-02-29'}), withDates({retirementDate:2099}),
    withDates({decommissioningDate:'2099-12-31',retirementDate:'2099-01-01'}),
    withDates({commissioningDate:'2020-01-01',retirementDate:'2019-01-01'}),
    withEndpoint({...endpoint,localityLabel:undefined}), withEndpoint({...endpoint,localityLabel:7}),
    withEndpoint({...endpoint,localityLabel:'   '}), withEndpoint({...endpoint,assetId:'pipeline:31'}),
  ];
  let index=0, mode:'cases'|'valid'|'stale'|'deny'='cases';
  let release!:()=>void;
  let started!:()=>void;
  const waiting = new Promise<void>(resolve=>{release=resolve;});
  const pending = new Promise<void>(resolve=>{started=resolve;});
  const data = {...withEndpoint(endpoint),information:{...base.information,decommissioningDate:'2099-01-01',retirementDate:null}};
  await page.route('**'+workspaceNetwork+'/pipelines/9/geometry*',async route=>{
    const locale=new URL(route.request().url()).searchParams.get('language');
    if(mode==='cases' && index<malformed.length)return route.fulfill({json:malformed[index++]});
    if(mode==='stale' && locale==='fr'){
      started();await waiting;
      return route.fulfill({json:{...data,pipeline:{...data.pipeline,label:'Stale protected W4B'}}}).catch(()=>{});
    }
    if(mode==='deny' || locale==='ar')return route.fulfill({status:403});
    return route.fulfill({json:data});
  });
  await signIn(page,'/network/pipelines/9');
  for(const _ of malformed){
    await expect(page.getByRole('alert')).toHaveText('Workspace data could not be loaded.');
    await expect(page.locator('.pipeline-information,.segment-inspector')).toHaveCount(0);
    const response=page.waitForResponse(r=>r.url().includes('/pipelines/9/geometry?'));
    await page.getByRole('button',{name:'Retry',exact:true}).click();
    await response;
  }
  mode='valid';
  await expect(page.getByRole('region',{name:'Summary'})).toContainText('2099-01-01');
  await expect(page.getByRole('region',{name:'Summary'})).toContainText('Not recorded');
  await expect(page.locator('.segment-inspector')).toHaveCount(0);
  mode='stale';
  await page.getByRole('combobox',{name:'Language'}).selectOption('fr');
  await pending;
  await page.getByRole('combobox').filter({has:page.locator('option[value="ar"]')}).selectOption('ar');
  release();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.locator('.pipeline-information,.segment-inspector')).toHaveCount(0);
  await expect(page.getByText('Stale protected W4B')).toHaveCount(0);
  mode='deny';
  await page.locator('select').filter({has:page.locator('option[value="en"]')}).selectOption('en');
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  mode='valid';
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(page.locator('.pipeline-information')).toBeVisible();
  await expect(page.locator('.segment-inspector')).toHaveCount(0);
  await page.route('**'+workspaceNetwork+'/pipelines/9/schematic', route => route.fulfill({json:{
    ...graph(alpha), pipeline, nodes: [], connections: [], facilities: [],
  }}));
  await page.getByRole('link', {name:'Physical Diagram'}).click();
  await expect(page.locator('.physical-span')).toHaveCount(62);
  await expect(page.locator('.physical svg text').last()).toHaveText('62.000');
  await expect(page.locator('.physical .engineering-evidence')).toHaveCount(0);
});

test('W4 joins only exact same-date segment references and keeps declarations independent', async ({ page }) => {
  const pipeline = mapPipeline('9', 'Selected line');
  const id = '9007199254740993';
  const data = resourceGeometry(alpha, pipeline, [
    mapSegment('1', 'First', []), { ...mapSegment(id, 'Middle', []), startChainageKm: 2, endChainageKm: 5 },
    { ...mapSegment('3', 'Last', []), startChainageKm: 7, endChainageKm: 8 },
  ]);
  const source = graph(alpha);
  const reads: string[] = [];
  let sameDate = true;
  await page.route('**' + workspaceNetwork + '/pipelines/9/geometry*', route => {
    reads.push('geometry');
    return route.fulfill({ json: data });
  });
  await page.route('**' + workspaceNetwork + '/pipelines/9/schematic', route => {
    reads.push('graph');
    return route.fulfill({ json: { ...source, pipeline, asOfDate: sameDate ? data.asOfDate : '2026-12-05',
      connections: [id, null, '9007199254740992', id].map((segmentId, i) => ({ ...source.connections[0],
        pipelineId: '9', segmentId, code: 'LINE-' + i, connectionId: String(i + 20) })),
      facilities: [...source.facilities, { ...facility, markerKind: 'terminal', label: 'Declared only', assetId: 'facility:42' }],
      endpointAttachments: [{ pipelineId: '9', pipelineCode: pipeline.code, pipelineLabel: pipeline.label,
        assetId: 'facility:42', role: 'DEPARTURE' }],
    } });
  });
  await page.route('**' + workspaceNetwork + '/assets/*', route => {
    reads.push(decodeURIComponent(new URL(route.request().url()).pathname));
    return route.fulfill({ status: 403 });
  });
  await signIn(page, '/network/pipelines/9/schematic');
  const detail = page.locator('[data-segment-id]');
  const list = page.locator('.network-connections');
  await expect(detail).toHaveCount(0);
  await expect(page.locator('.physical')).toContainText('Gap in chainage');
  await expect(page.locator('.physical')).toContainText('Overlapping intervals');
  await expect(page.locator('[data-span]')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Pipeline diagram', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Recorded graph', exact: true })).toHaveCount(0);
  await expect(page.locator('.network-connections')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Inspect recorded topology', exact: true })).toHaveCount(0);
  await openPath(page, new URL(page.url()).pathname + '/evidence');
  await expect(page).toHaveURL(/\/schematic\/evidence$/);
  await expect(page.locator('.physical')).toHaveCount(0);
  await expect(page.locator('[data-node]')).toHaveCount(2);
  await expect(page.locator('[data-edge]')).toHaveCount(4);
  await expect(list).toContainText('No segment attribution');
  await expect(list).toContainText('Segment detail unavailable');
  await expect(list).not.toContainText('9007199254740992');
  await page.locator('.graph-badge').first().click();
  await expect(detail).toHaveAttribute('data-segment-id', id);
  await expect(detail).toContainText('No recorded points');
  await expect(detail).toContainText('508.000 mm');
  await expect(detail.getByRole('link')).toHaveCount(0);
  await page.getByRole('link', { name: 'Return to physical schematic', exact: true }).click();
  await page.locator('.physical-span').first().click();
  await expect(page.getByRole('link', { name: 'Inspect recorded topology', exact: true })).toHaveCount(0);
  await openPath(page, new URL(page.url()).pathname + '/evidence');
  for (const code of ['LINE-1', 'LINE-2']) {
    await list.getByRole('button', { name: code }).click();
    await expect(detail).toHaveAttribute('data-segment-id', '1');
  }
  await list.getByRole('button', { name: 'LINE-3' }).press('Enter');
  await expect(page.locator('path.active')).toHaveAttribute('data-edge', '23');
  await expect(detail).toHaveAttribute('data-segment-id', id);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  expect(reads).toEqual(['geometry', 'graph', 'geometry', 'graph', 'geometry', 'graph', 'geometry', 'graph']);
  sameDate = false;
  await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
  await expect(list).toContainText('Détail du tronçon indisponible');
  await page.locator('.engineering-evidence summary').click();
  await expect(page.getByText(/Graphe au/)).toBeVisible();
  await expect(page.getByText(/Graphe au/)).toContainText('2026-12-05');
  await expect(page.getByText(/Données physiques au/)).toContainText(data.asOfDate);
  await list.getByRole('button', { name: 'LINE-0' }).click();
  await expect(detail).toHaveAttribute('data-segment-id', '1');
  await page.getByRole('link', { name: 'Declared only' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(reads).toEqual([...Array.from({length:5}, () => ['geometry','graph']).flat(), workspaceNetwork + '/assets/facility:42']);
  await expect(detail).toHaveCount(0);
});

test('W4 rejects malformed graph reads, retries and clears protected evidence on denial', async ({ page }) => {
  const pipeline = mapPipeline('9', 'Private line');
  const source = graph(alpha);
  const edge = { ...source.connections[0], pipelineId: '9' };
  const record = { ...source, pipeline, connections: [edge] };
  const invalid = [
    ...[{}, { segmentId: '0' }, { segmentId: 1 }, { segmentId: '1', pipelineId: null },
      { segmentId: null, toNodeId: '999' }].map(change => ({ connections: [{ ...edge, segmentId: undefined, ...change }] })),
    { facilities: [facility] }, { facilities: [{ ...facility, markerKind: 'unknown' }] },
    { facilities: [] }, { asOfDate: '2026-02-29' }, { pipeline: eastPipeline },
  ];
  let index = 0;
  await page.route('**' + workspaceNetwork + '/pipelines/9/geometry*', route =>
    route.fulfill({ json: resourceGeometry(alpha, pipeline, [mapSegment('1', 'Private section', [])]) }));
  await page.route('**' + workspaceNetwork + '/pipelines/9/schematic', route => {
    if (index > invalid.length) return route.fulfill({ status: 403 });
    return route.fulfill({ json: { ...record, ...invalid[index++] } });
  });
  await signIn(page, '/network/pipelines/9/schematic');
  for (const _ of invalid) {
    await expect(page.getByRole('alert')).toHaveText('Workspace data could not be loaded.');
    await expect(page.locator('.network-schematic, .physical, .physical-facts, .segment-inspector')).toHaveCount(0);
    const response = page.waitForResponse(res => res.url().endsWith('/pipelines/9/schematic') && res.request().resourceType() === 'fetch');
    await page.getByRole('button', { name: 'Retry' }).click();
    await response;
  }
  await expect(page.locator('.physical-span bdi')).toHaveText('SEG_1');
  // A fresh direct evidence read must not depend on previously admitted geometry/graph.
  await openPath(page, '/network/pipelines/9/schematic/evidence');
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(page.locator('.network-schematic, .physical, .physical-facts')).toHaveCount(0);
  // Re-admit on retry, then revoke on locale change as before.
  index = invalid.length;
  await page.getByRole('button', {name:'Retry', exact:true}).click();
  await page.locator('.graph-badge').click();
  await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
  await expect(page.getByRole('alert')).toHaveText('Ces données sont indisponibles pour votre compte.');
  await expect(page.locator('.network-schematic, .physical, .physical-facts, .segment-inspector, .schematic-evidence, .network-connections')).toHaveCount(0);
  await expect(page.getByText(/Private section/)).toHaveCount(0);
});

test('W4A draws eight physical spans with endpoint-only graph and filters unique assets', async ({ page }) => {
  const pipeline = mapPipeline('9', 'GR5');
  const pk = [0, 75, 195, 309, 418, 533, 649.559, 798, 808.5];
  const data = resourceGeometry(alpha, pipeline, pk.slice(1).map((end, i) => ({
    ...mapSegment(String(i + 1), 'Reach ' + (i + 1), []), startChainageKm: pk[i], endChainageKm: end,
  })));
  const terminal = { ...facility, assetId: 'facility:42', code: 'DEST', label: 'Terminal', markerKind: 'terminal' };
  const station = { ...facility, markerKind: 'station' };
  await page.route('**' + workspaceNetwork + '/pipelines/9/geometry*', route => route.fulfill({ json: {
    ...data, segmentDetails: data.segmentDetails.map((d, i) => ({ ...d,
      arrivalFacility: i === 0 ? { ...facility, localityLabel: null, graphicalSymbolRef: null } : null, departureFacility: i === 1 ? { ...facility, localityLabel: null, graphicalSymbolRef: null } : null })),
  } }));
  await page.route('**' + workspaceNetwork + '/pipelines/9/schematic', route => route.fulfill({ json: {
    ...graph(alpha), pipeline, connections: [], nodes: [], facilities: [station, terminal],
    endpointAttachments: [station, terminal].map((f, i) => ({ pipelineId: '9', pipelineCode: pipeline.code,
      pipelineLabel: pipeline.label, assetId: f.assetId, role: i ? 'ARRIVAL' : 'DEPARTURE' })),
  } }));
  await signIn(page, '/network/pipelines/9/schematic');
  const diagram = page.locator('.physical');
  const paths = diagram.locator('[data-span] path');
  await expect(paths).toHaveCount(8);
  expect(await paths.evaluateAll(rows => rows.every(el => el.getBoundingClientRect().width >= 80))).toBe(true);
  await expect(diagram.locator('svg text').last()).toHaveText('808.500');
  const pin = diagram.locator('.physical-pin');
  await expect(pin).toHaveCount(1);
  await expect(pin.locator('.physical-pin-circle')).toBeVisible();
  await expect(pin.locator('bdi')).toHaveText(facility.code);
  await expect(diagram.locator('.physical-span bdi')).toHaveText(pk.slice(1).map((_, i) => 'SEG_' + (i + 1)));
  await expect(diagram.getByRole('button', { name: 'Fit network', exact: true })).toHaveText('');
  await expect(diagram.locator('.physical-toolbar > .physical-layers')).toBeVisible();
  await expect(diagram.locator('.physical-toolbar > .graph-tools > button')).toHaveCount(4);
  await expect(diagram.locator('.physical-scroll svg path[stroke="#52817d"]')).toHaveCount(0);
  expect((await pin.locator('svg').boundingBox())!.height).toBeGreaterThan(16);
  await pin.click();
  await expect(diagram.locator('article')).toHaveCount(0);
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await diagram.getByRole('checkbox', { name: 'Facilities', exact: true }).uncheck();
  await expect(pin).toHaveCount(0);
  await expect(diagram.locator('article')).toHaveCount(0);
  await expect(diagram.getByRole('checkbox', { name: 'Chainage', exact: true })).toBeChecked();
  await expect(diagram.getByRole('checkbox', { name: 'Segment codes' })).toBeChecked();
  await diagram.getByRole('checkbox', { name: 'Segment codes' }).uncheck();
  await expect(diagram.locator('.physical-span bdi')).toHaveCount(0);
  await expect(paths).toHaveCount(8);
  await diagram.getByRole('checkbox', { name: 'Chainage', exact: true }).uncheck();
  await expect(diagram.locator('.physical-scroll svg text')).toHaveCount(0);
  const reset = diagram.getByRole('button', { name: 'Reset filters', exact: true });
  await expect(reset).toHaveText('');
  await reset.click();
  for (const name of ['Facilities', 'Segment codes', 'Chainage']) {
    await expect(diagram.getByRole('checkbox', { name, exact: true })).toBeChecked();
  }
  await expect(pin).toBeVisible();
  await diagram.locator('.physical-span').last().click();
  await expect(diagram.locator('.physical-span').last()).toHaveAttribute('aria-pressed', 'true');
  await expect(diagram.locator('[data-segment-id]')).toHaveCount(0);
  await expect(diagram.getByRole('list')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await diagram.locator('.physical-scroll').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await diagram.locator('.physical-span').last().dblclick();
  await expect(page).toHaveURL(/\/network\/pipelines\/9\/segments$/);
});

test('W4A shows a single 437 km span and rounded smooth profiles with bounded interpolation', async ({ page }) => {
  await page.addInitScript(() => {
    const arc = CanvasRenderingContext2D.prototype.arc;
    CanvasRenderingContext2D.prototype.arc = function (...args) {
      this.canvas.dataset.circle = 'true';
      return arc.apply(this, args);
    };
  });
  for (const [id, end] of [['9', 437], ['10', 808.021], ['11', 808.5]] as const) {
    const pipeline = mapPipeline(id, 'Line ' + id);
    const data = resourceGeometry(alpha, pipeline, [{ ...elevationSegment('1', 'Reach',
      [[0, 0], [100, 40], [210, null], [300, 80], [end, -5]]), endChainageKm: end }]);
    await page.route('**' + workspaceNetwork + '/pipelines/' + id + '/geometry*', route => route.fulfill({ json: data }));
    await page.route('**' + workspaceNetwork + '/pipelines/' + id + '/schematic', route => route.fulfill({ json: {
      ...graph(alpha), pipeline, nodes: [], connections: [], facilities: [],
    } }));
    const path = '/network/pipelines/' + id + '/schematic';
    if (id === '9') await signIn(page, path);
    else await openPath(page, path);
    await expect(page.locator('.physical-span')).toHaveCount(1);
    await expect(page.locator('.physical svg text').last()).toHaveText(end.toFixed(3));
    await page.getByRole('link', { name: 'Elevation profile' }).click();
    const profile = page.getByRole('region', { name: 'Longitudinal elevation profile' });
    await expect(profile.getByRole('heading', { name: 'Line ' + id, exact: true })).toBeVisible();
    await expect(elevationPlot(page)).toBeVisible();
    await expect(profile.locator('.engineering-evidence')).toHaveCount(0);
    await expect(profile.getByText(/Partial elevation coverage|Elevation datum missing/)).toHaveCount(0);
    await expect(page.locator('.elevation-x-ticks bdi').last()).toHaveText(end === 437 ? '440' : '810');
    for (const axis of ['x', 'y']) {
      for (const label of await profile.locator('.elevation-' + axis + '-ticks bdi').allTextContents()) {
        expect(label).toMatch(/^-?[\d,]+$/);
      }
    }
    await expect(profile.locator('.profile-key')).toHaveCount(0);
    await expect(page.locator('.profile-details')).toHaveCount(0);
    await expect(page.locator('.elevation-y-label')).toHaveText('Elevation (m)');
    await expect(page.locator('.elevation-x-label')).toHaveText('Chainage (km)');
    const plot = elevationPlot(page);
    await expect(plot).not.toHaveAttribute('aria-describedby');
    expect((await page.locator('.elevation-y-label').boundingBox())!.x).toBeLessThan((await plot.boundingBox())!.x);
    expect((await page.locator('.elevation-x-label').boundingBox())!.y).toBeGreaterThan((await plot.boundingBox())!.y);
    await plot.hover({ position: { x: (await plot.boundingBox())!.width * 200 / (end === 437 ? 440 : 810), y: 30 } });
    await expect(page.locator('.height-tip')).toContainText('Interpolated');
    await expect(page.locator('.height-tip')).toContainText(/(?:59|60|61)\.\d+ m/);
    await plot.press('Escape');
    await plot.press('ArrowRight');
    await expect(page.locator('.height-tip')).toHaveText('Recorded · 0.000 km · 0.000 m');
    await expect(plot).not.toHaveAttribute('data-circle', 'true');
  }
  await page.setViewportSize({width:390,height:844});
  const localePicker=page.locator('select').filter({has:page.locator('option[value="ar"]')});
  for(const [locale,y,x] of [['en','Elevation (m)','Chainage (km)'],['fr','Altitude (m)','Chaînage (km)'],['ar','الارتفاع (م)','المسافة الطولية (كم)']]){
    await localePicker.selectOption(locale);
    await expect(page.locator('.elevation-y-label')).toHaveText(y);
    await expect(page.locator('.elevation-x-label')).toHaveText(x);
    await expect(page.getByRole('img',{name:y+' · '+x})).toBeVisible();
    await expect(page.locator('.profile-details')).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  }
});

test('W4A northern corridor shows bundled cities and landmarks with empty published pages', async ({ page }) => {
  await page.setViewportSize({ width: 1480, height: 1100 });
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: responsePage([sharedPipeline('1')]) }));
  await page.route('**' + sharedMapApi + '/facilities?*', route => route.fulfill({ json: responsePage([]) }));
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => route.fulfill({ json: {
    ...sharedGeometry('1'), horizontalReference: 'EPSG:4326',
    // Center the synthetic corridor between the existing Sétif and Timgad anchors.
    // A narrower longitude span and taller viewport keep both anchors inside the
    // map after one integer zoom step, with room for the collision-layout checks.
    segments: [{ points: [{ latitudeDeg: 35.20, longitudeDeg: 2.95 }, { latitudeDeg: 36.47, longitudeDeg: 8.65 }] }],
  } }));
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(1);
  await page.getByRole('button', { name: 'Fit network', exact: true }).click();
  const setif = map.locator('[data-supplement=city]').filter({ hasText: 'Sétif' });
  const timgad = map.locator('[data-supplement=landmark]').filter({ hasText: 'Timgad' });
  // The approved P1-04E.03 policy no longer admits rank-4 bundled localities below 8.
  const initialZoom = await landingZoom(page);
  // This fixture must fit in [7,8), so crossing 8 needs only one zoom step.
  expect(initialZoom).toBeGreaterThanOrEqual(7);
  expect(initialZoom).toBeLessThan(8);
  await expect(setif).toHaveCount(0);
  await expect(timgad).toBeVisible();
  await zoomLandingAtLeast(page, 8);
  expect(await landingZoom(page)).toBeLessThan(9);
  await expect(setif).toBeVisible();
  await expect(timgad).toBeVisible();
  await expect.poll(() => map.evaluate(el => {
    const frame = el.getBoundingClientRect();
    const boxes = Array.from(el.querySelectorAll('.gis-place'), label => label.getBoundingClientRect());
    return boxes.length > 5 && boxes.every((b, i) => b.left >= frame.left && b.right <= frame.right &&
      b.top >= frame.top && b.bottom <= frame.bottom && boxes.slice(i + 1).every(c =>
        c.left >= b.right || c.right <= b.left || c.bottom <= b.top || c.top >= b.bottom));
  })).toBe(true);
  await page.route('**' + sharedMapApi + '/places?*', route => route.fulfill({ json: responsePage([
    { pointId: '12', kind: 'CITY', label: 'Sétif', location: { latitudeDeg: 36.19, longitudeDeg: 5.41 }, priority: 90 },
    { pointId: '13', kind: 'INTEREST_ZONE', label: 'Timgad', location: { latitudeDeg: 35.48417, longitudeDeg: 6.46861 }, priority: 90 },
  ]) }));
  await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
  await expect(page.locator('.gis-place[data-point-id="12"]')).toContainText('Sétif');
  await expect(page.locator('.gis-place[data-point-id="13"]')).toContainText('Timgad');
  await expect(page.locator('.gis-place[data-supplement]').filter({ hasText: /Sétif|Timgad/ })).toHaveCount(0);
});


const symbolSvg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="20" stroke="currentColor" fill="none"/></svg>';
const symbolDefinition=(symbolId:string,version='0',svgContent=symbolSvg)=>({
  symbolId,code:'SYNTH_'+symbolId,nameAr:null,nameFr:null,nameEn:'Synthetic '+symbolId,svgContent,active:true,version,
});
test('P1-04E.02 renders reusable validated facility symbols and fences catalog refresh',async({page})=>{
  const ref={symbolId:'51',version:'1'};
  const cursors:(string|null)[]=[];
  let defect:'none'|'cursor'|'hostile'|'denied'='cursor',generation=0;
  let attemptedRemote=false;
  page.on('request',request=>{if(request.url().includes('symbol.invalid'))attemptedRemote=true;});
  await page.route('**'+sharedMapApi+'/pipelines',route=>route.fulfill({json:responsePage([])}));
  await page.route('**'+sharedMapApi+'/facilities?*',route=>route.fulfill({json:responsePage([
    {assetId:'facility:31',code:'FAC_31',label:'First symbol site',facilityTypeCode:'CS',facilityTypeLabel:'Compression station',
      facilityCategory:{code:'TRANSPORT',label:'Transport'},station:true, terminal: false, markerKind:'compressor',productCodes:['GN'],location:{latitudeDeg:34.15,longitudeDeg:2.12},graphicalSymbolRef:ref},
    {assetId:'facility:32',code:'FAC_32',label:'Second symbol site',facilityTypeCode:'CS',facilityTypeLabel:'Compression station',
      facilityCategory:{code:'TRANSPORT',label:'Transport'},station:true, terminal: false, markerKind:'compressor',productCodes:['PB'],location:{latitudeDeg:34.22,longitudeDeg:2.25},graphicalSymbolRef:ref},
    {assetId:'facility:33',code:'FAC_33',label:'Unlocated symbol site',facilityTypeCode:'CS',facilityTypeLabel:'Compression station',
      facilityCategory:{code:'TRANSPORT',label:'Transport'},station:true, terminal: false, markerKind:'compressor',productCodes:[],location:null,graphicalSymbolRef:ref},
  ])}));
  await page.route('**'+api+'/graphical-symbols*',route=>{
    const after=new URL(route.request().url()).searchParams.get('afterId');
    cursors.push(after);
    if(after===null){
      generation++;
      if(defect==='denied')return route.fulfill({status:403});
      return route.fulfill({json:responsePage(Array.from({length:50},(_,i)=>symbolDefinition(String(i+1))),'50')});
    }
    expect(after).toBe('50');
    const svg=defect==='hostile'?'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><image href="https://symbol.invalid/a"/></svg>':symbolSvg;
    return route.fulfill({json:responsePage([symbolDefinition('51',generation===1?'0':'1',svg)],defect==='cursor'?'50':null)});
  });
  await signIn(page,'/login');
  const map=sharedMapRegion(page),markers=map.locator('.gis-facility svg[data-validated-symbol]');
  await expect(page.getByRole('button',{name:'Find map assets',exact:true})).toBeVisible();
  await zoomLandingAtLeast(page,6);
  const refresh=page.getByRole('button',{name:'Refresh symbols',exact:true});
  const notice=page.getByText('Some graphical symbols are unavailable; default representations are used.');
  await expect(notice).toBeVisible();
  expect(cursors).toEqual([null,'50']);
  for(const next of ['hostile','denied'] as const){
    defect=next;await refresh.click();
    await expect(notice).toBeVisible();
    await expect(markers).toHaveCount(0);
    await expect(map.locator('.gis-facility')).toHaveCount(2);
    await expect(map.locator('.gis-facility-symbol > span')).toHaveText(['C','C']);
    expect(attemptedRemote).toBe(false);
  }
  defect='none';await refresh.click();
  await expect(markers).toHaveCount(2);
  await expect(refresh).toHaveCount(0);
  await expect(notice).toHaveCount(0);
  expect(cursors).toEqual([null,'50',null,'50',null,null,'50']);
  await ensureMapPanel(page,'Legend');
  await expect(page.getByRole('region',{name:'Legend',exact:true}).locator('[data-validated-symbol]')).toHaveCount(1);
  await expect(markers.first().locator('circle')).toHaveAttribute('r','20');
  await expect(map.locator('.gis-facility')).toHaveCount(2);
  await page.getByRole('combobox',{name:'Language'}).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir','rtl');
  await expect(page.getByRole('button',{name:'البحث في الخريطة',exact:true})).toBeVisible();
  await zoomLandingAtLeast(page,6);
  await expect(page.locator('.gis-facility svg[data-validated-symbol]')).toHaveCount(2);
  expect(attemptedRemote).toBe(false);
});

test('P1-04E.02 preserves recorded schematic and elevation symbol attribution',async({page})=>{
  const reference={symbolId:'1',version:'0'};
  const pipeline=mapPipeline('9','Symbol line');
  const raw=resourceGeometry(alpha,pipeline,[elevationSegment('1','Recorded span',[[0,10],[15,20],[30,null]])]);
  const endpoint={assetId:facility.assetId,code:facility.code,label:facility.label,graphicalSymbolRef:reference,localityLabel:null};
  const geometry={...raw,elevationReference:'MSL',segmentDetails:raw.segmentDetails.map(detail=>({...detail,
    departureFacility:endpoint,arrivalFacility:{...endpoint,assetId:'facility:32',label:'No recorded height'}}))};
  await page.route('**'+workspaceNetwork+'/pipelines/9/geometry*',route=>route.fulfill({json:geometry}));
  await page.route('**'+workspaceNetwork+'/pipelines/9/schematic',route=>{
    const source=graph(alpha);
    return route.fulfill({json:{...source,pipeline,
      nodes:source.nodes.map(node=>({...node,graphicalSymbolRef:node.assetId?reference:null})),
      facilities:source.facilities.map(item=>({...item,graphicalSymbolRef:reference})),
      connections:source.connections.map(row=>({...row,pipelineId:'9',segmentId:'1'}))}});
  });
  await page.route('**'+workspaceNetwork+'/assets/facility%3A32?*', route => route.fulfill({json:resourceAsset({...facility,assetId:'facility:32',code:'END32',label:'No recorded height',facilityTypeCode:'TERMINAL'})}));
  let unavailable=true;
  await page.route('**'+api+'/graphical-symbols',route=>unavailable?route.fulfill({status:503}):route.fulfill({json:responsePage([symbolDefinition('1')])}));
  await signIn(page,'/network/pipelines/9/schematic');
  const retry=page.getByRole('button',{name:'Refresh symbols',exact:true});
  await expect(retry).toBeVisible();
  await expect(page.locator('.physical-pin [data-validated-symbol]')).toHaveCount(0);
  unavailable=false;await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(page.locator('.physical-pin[data-kind="station"] [data-validated-symbol]')).toHaveCount(1);
  await expect(page.locator('.physical-span')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Inspect recorded topology', exact: true })).toHaveCount(0);
  await openPath(page, new URL(page.url()).pathname + '/evidence');
  await expect(page.locator('.schematic-node [data-validated-symbol]')).toHaveCount(1);
  await expect(page.locator('.schematic-junction [data-validated-symbol]')).toHaveCount(0);
  await page.getByRole('link',{name:'Elevation profile',exact:true}).click();
  await expect(page.locator('.profile-facility-symbol')).toHaveCount(1);
  await expect(page.locator('.profile-facility-symbol')).toHaveAttribute('aria-label',/Alpha station.*0\.000 km.*10\.000 m/);
  await expect(page.locator('.profile-facility-symbol [data-validated-symbol]')).toHaveCount(1);
  await expect(elevationPlot(page)).toBeVisible();
  const filters = page.getByRole('group', { name: 'Facility types', exact: true });
  await expect(filters.getByRole('checkbox')).toHaveCount(2);
  await expect(filters.getByRole('checkbox', { name: 'TERMINAL', exact: true })).toBeChecked();
  const stationFilter = filters.getByRole('checkbox', { name: facility.facilityTypeCode, exact: true });
  await expect(stationFilter).toBeChecked();
  await stationFilter.uncheck();
  await expect(page.locator('.profile-facility-symbol')).toHaveCount(0);
  await expect(elevationPlot(page)).toBeVisible();
  await stationFilter.check();
  await expect(page.locator('.profile-facility-symbol [data-validated-symbol]')).toHaveCount(1);
  // A segment-only facility with a recorded endpoint height must also be
  // positioned and independently filterable, even when absent from the graph.
  await page.route('**'+workspaceNetwork+'/pipelines/9/geometry*', route=>route.fulfill({json:{...geometry,
    segments:geometry.segments.map(segment=>({...segment,points:segment.points.map(point=>point.chainageKm===30?{...point,elevationM:25}:point)}))}}));
  await page.getByRole('link',{name:'Physical Diagram',exact:true}).click();
  await page.getByRole('link',{name:'Elevation profile',exact:true}).click();
  await expect(page.locator('.profile-facility-symbol')).toHaveCount(2);
  const terminalFilter = page.getByRole('group',{name:'Facility types',exact:true}).getByRole('checkbox',{name:'TERMINAL',exact:true});
  await terminalFilter.uncheck();
  await expect(page.locator('.profile-facility-symbol')).toHaveCount(1);
  await expect(page.locator('.profile-facility-symbol')).toHaveAttribute('aria-label',/Alpha station/);
  await terminalFilter.check();
  await expect(page.locator('.profile-facility-symbol')).toHaveCount(2);
  // A single pipeline does not need a declared vertical datum to place its
  // endpoint symbols on its own recorded profile. No facility location is used.
  await page.route('**'+workspaceNetwork+'/pipelines/9/geometry*', route=>route.fulfill({json:{...geometry,
    elevationReference:null,
    segments:geometry.segments.map(segment=>({...segment,points:segment.points.map(point=>point.chainageKm===30?{...point,elevationM:25}:point)}))}}));
  await page.getByRole('link',{name:'Physical Diagram',exact:true}).click();
  await page.getByRole('link',{name:'Elevation profile',exact:true}).click();
  const markers = page.locator('.profile-facility-symbol');
  await expect(markers).toHaveCount(2);
  await expect(page.getByRole('img',{name:/Alpha station.*0\.000 km.*10\.000 m/})).toBeVisible();
  await expect(page.getByRole('img',{name:/No recorded height.*30\.000 km.*25\.000 m/})).toBeVisible();
});


test('P1-04E.03 applies exact industrial and geographic visibility boundaries', () => {
  expect([5.99, 6, 6.01, 8.99, 9, 9.01].map(industrialBand)).toEqual([1, 2, 2, 2, 3, 3]);
  const synthetic = new Map<string, 2 | 3>([['SECONDARY_A', 2], ['SECONDARY_B', 3]]);
  for (const zoom of [5.99, 6, 6.01, 8.99, 9, 9.01]) {
    const current = industrialBand(zoom);
    for (const code of ['GAS_TRANSMISSION', 'LIQUID_TRANSMISSION', null, 'UNKNOWN']) {
      expect(pipelineZoomVisible(code, current)).toBe(true);
    }
    expect(pipelineZoomVisible('SECONDARY_A', current, synthetic)).toBe(zoom >= 6);
    expect(pipelineZoomVisible('SECONDARY_B', current, synthetic)).toBe(zoom >= 9);
    expect(pipelineZoomVisible('SECONDARY_B_EXTRA', current, synthetic)).toBe(true);
  }
  const base: FacilityClassification = { facilityTypeCode: 'TEST', productCodes: [], facilityTypeLabel: 'Test',
    facilityCategory: { code: 'TRANSPORT', label: 'Transport' }, station: false, terminal: false, markerKind: 'terminal' };
  for (const category of ['PRODUCTION', 'TRANSFORMATION', 'TRANSPORT', 'OTHER', null]) {
    for (const station of [false, true]) for (const terminal of [false, true]) {
      const row = { ...base, facilityCategory: category ? { code: category, label: category } : null, station, terminal };
      const band = category === 'PRODUCTION' || category === 'TRANSFORMATION' ? 1 : station || terminal ? 2 : 3;
      expect(facilityMinimumBand(row)).toBe(band);
      expect([1, 2, 3].map(value => facilityZoomVisible(row, value as 1 | 2 | 3))).toEqual([1, 2, 3].map(value => value >= band));
    }
  }
  const row = { ...base, assetId: 'facility:31', code: 'T31', label: 'Terminal marker only', location: null, graphicalSymbolRef: null };
  expect(decodeMapFacilities(responsePage([row]), null).items[0].terminal).toBe(false);
  expect(decodeMapFacilities(responsePage([{ ...row, markerKind: 'other', terminal: true }]), null).items[0].terminal).toBe(true);
  for (const terminal of [null, undefined, 'true', 1]) expect(() => decodeMapFacilities(responsePage([{ ...row, terminal }]), null)).toThrow();
  expect(() => decodeMapFacilities(responsePage([{ ...row, facilityCategory: null, terminal: true }]), null)).toThrow();
  expect(() => decodeMapFacilities(responsePage([{ ...row, facilityCategory: { code: 'PRODUCTION', label: 'Production' }, station: true }]), null)).toThrow();
  const cases = [
    [{ capital: true, rank: 10 }, 0], [{ rank: 3 }, 4], [{ rank: 6, verifiedWilayaSeat: true }, 5],
    [{ landmark: true }, 6], [{ point: { kind: 'INTEREST_ZONE' as const, priority: 75 } }, 6],
    [{ rank: 5 }, 8], [{ point: { kind: 'CITY' as const, priority: 100 } }, 8],
    [{ point: { kind: 'INTEREST_ZONE' as const, priority: 74 } }, 10],
  ] as const;
  for (const [place, threshold] of cases) {
    expect(placeMinimumZoom(place)).toBe(threshold);
    for (const zoom of [threshold - .01, threshold, threshold + .01]) {
      expect(zoom >= placeMinimumZoom(place)).toBe(zoom >= threshold);
    }
  }
});

test('P1-04E.03 simplifies map controls and preserves zoom-hidden asset access', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await classifiedMapFixture(page);
  await page.route('**' + sharedMapApi + '/pipelines', route => route.fulfill({ json: responsePage([
    { ...sharedPipeline('1'), pipelineTypeCode: 'GAS_TRANSMISSION', productCode: 'GN' },
  ]) }));
  await page.route('**' + sharedMapApi + '/pipelines/*/geometry', route => route.fulfill({ json: {
    ...sharedGeometry('1'), segments: [{ points: [{ latitudeDeg: 34.2, longitudeDeg: -10 }, { latitudeDeg: 34.2, longitudeDeg: 14.4 }] }],
  } }));
  let focusReads = 0, protectedReads = 0;
  await page.route('**' + sharedMapApi + '/focus/*', route => {
    focusReads++;
    return route.fulfill({ json: { assetId: 'facility:31', facilityIds: ['facility:31'] } });
  });
  await page.route('**' + workspaceNetwork + '/assets/*', route => {
    protectedReads++;
    return route.fulfill({ status: 403 });
  });
  const ordinaryReads: string[] = [];
  page.on('request', request => { const url = new URL(request.url());
    if (url.pathname.startsWith(sharedMapApi + '/') && !url.pathname.includes('/focus/')) ordinaryReads.push(url.href);
  });
  await signIn(page, '/login');
  const map = sharedMapRegion(page);
  await expect(map.locator('.gis-route-label')).toHaveCount(1);
  await zoomLandingBelow(page, 6);
  await expect(map.locator('.gis-facility')).toHaveCount(1);
  await expect(map.locator('.gis-facility[data-asset-id="facility:33"]')).toHaveCount(1);
  await expect(page.locator('.company-map-inventory')).toHaveCount(0);
  const initial = [...ordinaryReads];
  const priorZoom = await landingZoom(page);
  const search = page.getByRole('button', { name: 'Find map assets', exact: true });
  await search.click();
  const panel = page.getByRole('region', { name: 'Find map assets', exact: true });
  await expect(map.locator('.gis-route-label[data-pipeline-id="1"]')).toHaveCount(1);
  await panel.getByRole('searchbox').fill('PIPE_1');
  await expect(panel.getByRole('button', { name: 'Center', exact: true })).toBeEnabled();
  await expect(panel.getByText('Hidden at this zoom. Use Filter to reveal.')).toHaveCount(0);
  await panel.getByRole('searchbox').fill('FAC_31');
  await expect(panel.getByText('Hidden at this zoom. Use Filter to reveal.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Center', exact: true })).toBeDisabled();
  await panel.getByRole('button', { name: 'Open asset', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  expect(protectedReads).toBe(1);
  await panel.getByRole('button', { name: 'Filter', exact: true }).click();
  await expectOnlyMapIdentity(map.locator('.gis-facility'), 'data-asset-id', 'facility:31');
  await expect(map.locator('.gis-route-label')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Clear filter', exact: true })).toBeVisible();
  await search.click();
  const clear = page.getByRole('button', { name: 'Clear filter', exact: true });
  await expect(clear).toHaveCount(1);
  await expect(clear).toHaveText('');
  await expect(clear).toHaveAttribute('title', 'Clear filter');
  await expect(clear.locator('svg')).toHaveCount(1);
  const searchBox = (await search.boundingBox())!, clearBox = (await clear.boundingBox())!;
  expect(clearBox.width).toBeCloseTo(searchBox.width, 0);
  expect(clearBox.height).toBeCloseTo(searchBox.height, 0);
  await clear.press('Enter');
  await expect(search).toBeFocused();
  await expect(clear).toHaveCount(0);
  await expect.poll(() => landingZoom(page)).toBeCloseTo(priorZoom, 4);
  await expect(map.locator('.gis-facility')).toHaveCount(1);
  await zoomLandingAtLeast(page, 6);
  await expect(map.locator('.gis-facility')).toHaveCount(3);
  await zoomLandingAtLeast(page, 9);
  await expect(map.locator('.gis-facility')).toHaveCount(4);
  await zoomLandingBelow(page, 9);
  await expect(map.locator('.gis-facility')).toHaveCount(3);
  await zoomLandingBelow(page, 6);
  await expect(map.locator('.gis-facility')).toHaveCount(1);
  const filters = await ensureMapPanel(page, 'Filters');
  const types = page.getByRole('group', { name: 'Facility Types', exact: true });
  await expect(types.getByRole('checkbox', { name: 'Stations', exact: true })).toBeChecked();
  await expect(map.locator('.gis-route-label[data-pipeline-id="1"]')).toHaveCount(1);
  await types.getByRole('checkbox', { name: 'Select all', exact: true }).uncheck();
  await expect(map.locator('.gis-facility')).toHaveCount(0);
  await types.getByRole('checkbox', { name: 'Select all', exact: true }).check();
  await expect(map.locator('.gis-facility')).toHaveCount(1);
  await filters.press('Escape');
  expect(ordinaryReads).toEqual(initial);
  expect(focusReads).toBe(1);
  expect(protectedReads).toBe(1);
  expect(initial.every(url => !url.endsWith('/inventory'))).toBe(true);
});

test('W4C preserves decimal ties, designations and nonzero indications', () => {
  const display = (value: number | string | null) => engineeringDisplay(value, 'en', translator('en'), 'mm');
  expect(display('9007199254740993.9995')).toBe('9007199254740994.000 mm');
  expect(display('-0.0005')).toBe('-0.001 mm');
  expect(display('1.2345')).toBe('1.235 mm');
  expect(display(1e-7)).toBe('0.000 mm (rounded from a nonzero value)');
  expect(display('0.000000')).toBe('0.000 mm');
  expect(display(null)).toBe('Not recorded');
  expect(display('DN500')).toBe('DN500');
  expect(engineeringDisplay('1.23449','fr',translator('fr'),'km')).toBe('1,234 km');
});

// W4D-B controlled fixtures. These are not survey or live database evidence.
test('W4D-B validates exact placement context and preserves arbitrary branch ancestry', () => {
  const make = (connectionId:string,overrides:Partial<ReachPlacement>={}):ReachPlacement=>({pipelineId:'9',connectionId,segmentId:connectionId,
    fromNodeId:'10',toNodeId:'11',startChainageKm:'0',endChainageKm:'10',root:true,parentConnectionId:null,junctionNodeId:null,parentTieKm:null,
    entryKm:'0',exitKm:'10',chainageBasis:'LOCAL',orientation:1,sourceVersion:'1',recordedAt:'2026-12-18T12:00:00.123456789Z',...overrides});
  const root=make('1',{pipelineId:'8',exitKm:'0.700002'});
  const split=make('2',{pipelineId:'8',root:false,parentConnectionId:'1',junctionNodeId:'11',fromNodeId:'11',toNodeId:'12',
    parentTieKm:'0.700002',entryKm:'0.700002',exitKm:'1',chainageBasis:'CUMULATIVE'});
  const child=make('3',{root:false,parentConnectionId:'2',junctionNodeId:'11',fromNodeId:'11',toNodeId:'13',
    parentTieKm:'0.700002',entryKm:'1',exitKm:'0',orientation:-1});
  const rows=[child,split,root];
  const expected={companyId:'1',systemScopeId:alpha,pipelineId:'9',asOfDate:'2026-12-18',publishedRevision:revision};
  const envelope={...expected,placements:rows};
  const accepted=decodePlacementEnvelope(envelope,expected);
  expect(accepted.placements).toEqual(rows);
  expect(decodePlacementCompany({username:'workspace',companyId:1},'workspace')).toBe('1');
  expect(()=>decodePlacementCompany({username:'workspace',companyId:9007199254740992},'workspace')).toThrow();
  for(const fields of [{companyId:'2'},{systemScopeId:beta},{pipelineId:'8'},{asOfDate:'2026-12-19'},
    {publishedRevision:null},{publishedRevision:undefined},{placements:[child,child]},{placements:[{...child,orientation:0}]},
    {placements:[{...child,entryKm:'1e-6'}]},{placements:[{...child,connectionId:3}]},{placements:[{...child,recordedAt:'2026-02-30T00:00:00Z'}]}]){
    expect(()=>decodePlacementEnvelope({...envelope,...fields},expected)).toThrow();
  }
  const project=(placements:ReachPlacement[],edges=placements.map(row=>({connectionId:row.connectionId,pipelineId:row.pipelineId,
    segmentId:row.segmentId,from:row.fromNodeId,to:row.toNodeId})),bounds=placements.map(row=>({pipelineId:row.pipelineId,
    segmentId:row.segmentId,startChainageKm:row.startChainageKm,endChainageKm:row.endChainageKm})))=>projectBranches(placements,edges,bounds,'9');
  const p=project(rows);
  expect(p.reaches.map(row=>[row.entry,row.exit])).toEqual([[700002n,-299998n]]);
  expect(p.ancestors).toHaveLength(2);
  expect(projectPk(p.reaches[0],'0.5')).toBe(200002n);
  expect(projectGeometryPk(p.reaches[0],.50000001)).toBeNull();
  expect(project(rows,[]).reaches).toEqual([]);
  expect(project(rows,undefined,[]).reaches).toEqual([]);
  expect(project([{...child,parentTieKm:'0.700003'},split,root]).reaches).toEqual([]);
  expect(project([{...child,fromNodeId:'12'},split,root]).reaches).toEqual([]);
  expect(project([{...child,segmentId:'99'},split,root],rows.map(row=>({connectionId:row.connectionId,pipelineId:row.pipelineId,
    segmentId:row.segmentId,from:row.fromNodeId,to:row.toNodeId}))).reaches).toEqual([]);
  expect(project([child,{...split,parentConnectionId:'3'},root]).reaches).toEqual([]);
  expect(projectBranches([],[],[{pipelineId:'9',segmentId:'9',startChainageKm:'0',endChainageKm:'10'}],'9').unplacedSegmentIds).toEqual(['9']);
});

test('W4D-B projects true measured junctions in both views and fences unavailable evidence',async({page})=>{
  const pipeline=mapPipeline('9','Measured network');
  const parentPipeline=mapPipeline('8','Admitted upstream');
  const segment=(id:string,label:string,pairs:[number,number][])=>({...elevationSegment(id,label,pairs),startChainageKm:pairs[0][0],endChainageKm:pairs.at(-1)![0]});
  const selected={...resourceGeometry(alpha,pipeline,[segment('1','Mainline',[[0,20],[4,40],[10,80]]),
    segment('2','Reversed branch',[[0,25],[3,40]]),segment('3','Nested branch',[[0,25],[2,35]]),
    segment('4','Second branch',[[0,80],[2,84]]),segment('5','Independent root',[[30,50],[32,55]]),
    segment('6','Unplaced reach',[[40,10],[42,12]])]),elevationReference:'MSL'};
  const upstream={...resourceGeometry(alpha,parentPipeline,[segment('8','Upstream',[[100,10],[110,20]])]),elevationReference:'MSL'};
  const make=(connectionId:string,segmentId:string,fromNodeId:string,toNodeId:string,entryKm:string,exitKm:string,
    fields:Partial<ReachPlacement>={}):ReachPlacement=>{
    const g=(fields.pipelineId==='8'?upstream:selected).segmentDetails.find(row=>row.segmentId===segmentId)!;
    return {pipelineId:'9',connectionId,segmentId,fromNodeId,toNodeId,startChainageKm:g.startChainageKm,endChainageKm:g.endChainageKm,
      root:true,parentConnectionId:null,junctionNodeId:null,parentTieKm:null,entryKm,exitKm,chainageBasis:'LOCAL',orientation:1,
      sourceVersion:'1',recordedAt:'2026-12-18T12:00:00Z',...fields};
  };
  const attach=(parentConnectionId:string,junctionNodeId:string,parentTieKm:string):Partial<ReachPlacement>=>({root:false,parentConnectionId,junctionNodeId,parentTieKm});
  const placements=[make('100','8','10','11','100','110',{pipelineId:'8',chainageBasis:'CUMULATIVE'}),
    make('101','1','11','12','0','4',attach('100','11','110')),make('102','1','12','13','4','10',attach('101','12','4')),
    make('103','2','12','14','3','0',{...attach('101','12','4'),orientation:-1}),
    make('104','3','14','15','0','2',{...attach('103','14','0'),orientation:-1}),
    make('105','4','13','16','0','2',attach('102','13','10')),
    make('106','2','12','14','3','0',{...attach('101','12','4'),orientation:-1}),
    make('107','5','20','21','30','32',{chainageBasis:'CUMULATIVE'})];
  const response={companyId:'1',systemScopeId:alpha,pipelineId:'9',asOfDate:selected.asOfDate,publishedRevision:revision,placements};
  const makeGraph=(selectedOnly:boolean)=>{
    const rows=selectedOnly?placements.filter(row=>row.pipelineId==='9'):placements;
    const ids=[...new Set(rows.flatMap(row=>[row.fromNodeId,row.toNodeId]))];
    return {...context(alpha),source:'CURRENT_RECORDS',pipeline:selectedOnly?pipeline:null,facilities:[],endpointAttachments:[],
      nodes:ids.map(nodeId=>({nodeId,code:'N'+nodeId,label:'Node '+nodeId,assetId:null})),
      connections:rows.map(row=>({connectionId:row.connectionId,code:'C'+row.connectionId,fromNodeId:row.fromNodeId,toNodeId:row.toNodeId,
        connectionTypeCode:'PIPE',flowDirectionCode:'FORWARD',pipelineId:row.pipelineId,segmentId:row.segmentId}))};
  };
  let mode:'ready'|'wrong'|'empty'|'ancestorMissing'|'deny'='ready';
  let reads=0,ancestorReads=0;
  await page.route('**'+workspaceNetwork+'/pipelines/9/geometry*',route=>route.fulfill({json:selected}));
  await page.route('**'+workspaceNetwork+'/pipelines/8/geometry*',route=>{ancestorReads++;return route.fulfill({json:upstream});});
  await page.route('**'+workspaceNetwork+'/pipelines/9/schematic',route=>route.fulfill({json:makeGraph(true)}));
  await page.route('**'+api+'/network/schematic?*',route=>{
    const g=makeGraph(false);
    return route.fulfill({json:mode==='ancestorMissing'?{...g,connections:g.connections.filter(row=>row.pipelineId!=='8')}:g});
  });
  await page.route('**'+workspaceNetwork+'/pipelines/9/placements',route=>{
    reads++;expect(route.request().headers().authorization).toBe('Bearer fixture-workspace-token');
    if(mode==='deny')return route.fulfill({status:403});
    return route.fulfill({json:{...response,...(mode==='wrong'?{companyId:'2'}:mode==='empty'?{placements:[]}:{} )}});
  });
  await signIn(page,'/network/pipelines/9');
  await expect(page.getByRole('heading',{name:'Measured network',exact:false}).first()).toBeVisible();
  expect(reads).toBe(0);
  await page.getByRole('link',{name:'Elevation profile',exact:true}).click();
  await expect(page.locator('.branch-profile')).toHaveCount(2);
  await expect(page.locator('[data-profile-reach="103"]')).toHaveAttribute('data-plot-entry','114.000000');
  await expect(page.locator('[data-profile-reach="103"]')).toHaveAttribute('data-plot-exit','111.000000');
  await expect(page.locator('[data-profile-reach="104"]')).toHaveAttribute('data-plot-entry','111.000000');
  await expect(page.locator('[data-profile-reach="105"]')).toHaveAttribute('data-plot-entry','120.000000');
  await expect(page.locator('[data-profile-reach="106"]')).toHaveCount(1);
  await expect(page.locator('[data-profile-reach="100"]')).toHaveCount(1);
  await expect(page.locator('.branch-feedback')).toHaveCount(0);
  expect(ancestorReads).toBe(1);
  await page.getByRole('link',{name:'Physical Diagram',exact:true}).click();
  await expect(page.locator('.branch-board')).toHaveCount(2);
  await expect(page.locator('[data-junction="103"]')).toHaveAttribute('data-parent-connection','101');
  await expect(page.locator('[data-junction="103"]')).toHaveAttribute('data-plot-km','114.000000');
  await expect(page.locator('[data-junction="105"]')).toHaveAttribute('data-plot-km','120.000000');
  await expect(page.locator('[data-measured-reach="106"]')).toHaveCount(1);
  await expect(page.locator('[data-connection-id="103"]')).toBeVisible();
  await page.locator('[data-connection-id="103"]').click();
  await expect(page.locator('[data-connection-id="103"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/\/network\/pipelines\/9\/schematic$/);
  await expect(page.locator('[data-segment-id]')).toHaveCount(0);
  await expect(page.locator('.physical [data-span="6"]')).toHaveCount(1);
  await expect(page.locator('.physical [data-segment-id]')).toHaveCount(0);
  const before=reads;
  await expect(page.getByRole('link', { name: 'Inspect recorded topology', exact: true })).toHaveCount(0);
  await openPath(page, new URL(page.url()).pathname + '/evidence');
  await expect(page.locator('.network-schematic')).toBeVisible();
  expect(reads).toBe(before);
  mode='wrong';
  await page.getByRole('link',{name:'Return to physical schematic',exact:true}).click();
  await expect(page.locator('.branch-feedback')).toContainText('Invalid measured placement');
  await expect(page.locator('.branch-board')).toHaveCount(0);
  mode='ancestorMissing';
  await page.getByRole('button',{name:'Retry measured placements'}).click();
  await expect(page.locator('[data-measured-reach="107"]')).toHaveCount(1);
  await expect(page.locator('[data-measured-reach="101"]')).toHaveCount(0);
  mode='empty';
  await page.getByRole('button',{name:'Retry measured placements'}).click();
  await expect(page.locator('.branch-board')).toHaveCount(0);
  await expect(page.locator('.branch-feedback')).toHaveCount(0);
  await expect(page.locator('.branch-board')).toHaveCount(0);
  mode='ready';
  await page.getByRole('link',{name:'Elevation profile',exact:true}).click();
  await page.getByRole('link',{name:'Physical Diagram',exact:true}).click();
  await expect(page.locator('.branch-board')).toHaveCount(2);
  await expect(page.locator('.branch-provenance').first()).toContainText('Source version');
  await page.getByRole('combobox',{name:'Language'}).selectOption('ar');
  await expect(page.locator('.branch-board')).toHaveCount(2);
  await expect(page.locator('.measured-branches')).toHaveAttribute('dir','ltr');
  await page.locator('select').filter({has:page.locator('option[value="en"]')}).selectOption('en');
  await expect(page.locator('.branch-board')).toHaveCount(2);
  mode='deny';
  await openPath(page,'/network/pipelines/9/elevation');
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(page.locator('.elevation-profile,.branch-board,.physical')).toHaveCount(0);
});


test('W4D-B discards a superseded placement read and admits a fresh retry', async ({page})=>{
  const pipeline=mapPipeline('9','Delayed branch'), other=mapPipeline('10','Current branch');
  const first=resourceGeometry(alpha,pipeline,[elevationSegment('1','Delayed reach',[[0,10],[30,20]])]);
  const second=resourceGeometry(alpha,other,[elevationSegment('2','Current reach',[[0,20],[30,30]])]);
  const make=(id:string,segmentId:string):ReachPlacement=>({pipelineId:id,connectionId:'33',segmentId,fromNodeId:'21',toNodeId:'22',startChainageKm:'0',endChainageKm:'30',
    root:true,parentConnectionId:null,junctionNodeId:null,parentTieKm:null,entryKm:'0',exitKm:'30',chainageBasis:'LOCAL',orientation:1,sourceVersion:'1',recordedAt:'2026-12-18T12:00:00Z'});
  const payload=(id:string,placements:ReachPlacement[])=>({companyId:'1',systemScopeId:alpha,pipelineId:id,asOfDate:first.asOfDate,publishedRevision:revision,placements});
  await page.route('**'+workspaceNetwork+'/pipelines/9/geometry*',route=>route.fulfill({json:first}));
  await page.route('**'+workspaceNetwork+'/pipelines/9/schematic',route=>{
    const g=graph(alpha);return route.fulfill({json:{...g,pipeline,connections:[{...g.connections[0],connectionId:'33',pipelineId:'9',segmentId:'1'}]}});
  });
  await page.route('**'+workspaceNetwork+'/pipelines/10/geometry*',route=>route.fulfill({json:second}));
  let release!:()=>void, started!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;}), startedRead=new Promise<void>(resolve=>{started=resolve;});
  await page.route('**'+workspaceNetwork+'/pipelines/9/placements',async route=>{
    started();await pending;await route.fulfill({json:payload('9',[make('9','1')])}).catch(()=>{});
  });
  let empty=true;
  await page.route('**'+workspaceNetwork+'/pipelines/10/placements',route=>route.fulfill({json:payload('10',empty?[]:[make('10','2')])}));
  await page.route('**'+workspaceNetwork+'/pipelines/10/schematic',route=>{
    const g=graph(alpha);return route.fulfill({json:{...g,pipeline:other,connections:[{...g.connections[0],connectionId:'33',pipelineId:'10',segmentId:'2'}]}});
  });
  await signIn(page,'/network/pipelines/9/elevation');
  await startedRead;
  const currentPlacement = () => page.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith(workspaceNetwork+'/pipelines/10/placements') &&
    response.request().method() === 'GET' && response.status() === 200);
  const initialRead = currentPlacement();
  await openPath(page,'/network/pipelines/10/elevation');
  expect((await (await initialRead).json()).placements).toEqual([]);
  await expect(page.locator('.elevation-profile').getByRole('heading',{name:'Current branch',exact:true})).toBeVisible();
  await expect(page.locator('.branch-feedback')).toHaveCount(0);
  release();
  await expect(page.locator('.branch-profile')).toHaveCount(0);
  await expect(page.getByText('Delayed reach',{exact:true})).toHaveCount(0);
  empty=false;
  await openPath(page,'/network/pipelines/10');
  await expect(page.getByRole('heading',{level:1,name:'Current branch',exact:true})).toBeVisible();
  await expect(page.locator('.elevation-profile')).toHaveCount(0);
  const freshRead = currentPlacement();
  await openPath(page,'/network/pipelines/10/elevation');
  expect((await (await freshRead).json()).placements).toEqual([make('10','2')]);
  await expect(page.locator('[data-profile-reach="33"]')).toContainText('Current reach');
  await expect(page.getByText('Delayed reach',{exact:true})).toHaveCount(0);
});

const r09Point = { pointId:'9007199254740993',bindingId:'9007199254740994',companyId:'1',pipelineSystemId:'10',code:'R09_PRESSURE',label:'Discharge pressure',active:true,
  effectiveFrom:'2026-01-01T00:00:00Z',effectiveTo:null,source:{id:'3',code:'MANUAL_STATION',label:'Manual station',active:true},
  metric:{id:'4',code:'PRESSURE_TEST',label:'Pressure',active:true},unit:{id:'5',code:'BAR',label:'bar',active:true},sourceKind:'MANUAL' };
const r09Time='2026-02-01T04:00:00.123456Z';
const r09Observation={id:'9007199254740995',companyId:'1',pipelineSystemId:'10',pointId:r09Point.pointId,bindingId:r09Point.bindingId,
  sourceId:'3',sourceKind:'MANUAL',sourceCode:'MANUAL_STATION',metricId:'4',unitId:'5',sourceTimestamp:r09Time,
  recordedAt:'2026-02-01T04:01:00Z',receivedAt:'2026-02-01T04:01:00Z',numericValue:'123456789012345.123456789',
  pressureBasis:'ABSOLUTE',volumeBasis:null,referenceTemperatureK:null,referencePressureBarAbsolute:null,notes:null,
  recordedByActorId:'2',assessment:null,trustedReadingId:null,qualificationState:'PENDING'};
async function r09Admission(page:Page,permissions:()=>string[]){
  await page.route('**'+api+'/me/profile',route=>route.fulfill({json:{userId:2,companyId:1,username:'workspace',email:null,userTypeCode:'HUMAN',userStatusCode:'ACTIVE'}}));
  await page.route('**'+api+'/me/permissions?*',route=>route.fulfill({json:{companyId:1,permissionCodes:permissions()}}));
  await page.route('**'+api+'/me/operating-scopes*',route=>{
    const cursor=BigInt(new URL(route.request().url()).searchParams.get('afterId')??'0');
    return route.fulfill({json:responsePage([{scopeId:alpha,label:'Alpha'},{scopeId:beta,label:'Beta'}].filter(s=>BigInt(s.scopeId.split(':')[1])>cursor))});
  });
}
async function r09Fill(page:Page,value=r09Observation.numericValue){
  await page.getByLabel('Measurement point',{exact:true}).selectOption(r09Point.pointId);
  await page.getByLabel('Observation time (UTC, ISO 8601)').fill(r09Time);
  await page.getByLabel('Value',{exact:true}).fill(value);
  await page.getByLabel('Physical quantity basis').selectOption('pressure');
  await page.getByLabel('Pressure basis',{exact:true}).selectOption('ABSOLUTE');
}
test('R09 captures exact manual observations and verifies recorded readback',async({page})=>{
  await r09Admission(page,()=>['telemetry.read','telemetry.capture']);
  const attempts:object[]=[];let saved=false;let responseStatus=200;let paged=false;
  await page.route('**'+api+'/telemetry/systems/**',async route=>{
    const u=new URL(route.request().url());expect(u.searchParams.get('companyId')).toBe('1');
    if(u.pathname.endsWith('/points'))return route.fulfill({json:responsePage([r09Point])});
    if(route.request().method()==='POST'){
      attempts.push(route.request().postDataJSON());
      if(attempts.length===1){saved=true;return route.abort('failed');}
      if(responseStatus!==200&&responseStatus!==201)return route.fulfill({status:responseStatus});
      saved=true;return route.fulfill({status:responseStatus,json:r09Observation});
    }
    if(u.pathname.endsWith('/observations')){
      if(paged){
        const after=u.searchParams.get('afterId');
        const rows=Array.from({length:50},(_,i)=>({...r09Observation,id:String(BigInt(r09Observation.id)+BigInt(i))}));
        if(after)return route.fulfill({json:responsePage([{...r09Observation,id:String(BigInt(r09Observation.id)+50n)}])});
        return route.fulfill({json:responsePage(rows,rows[49].id)});
      }
      return route.fulfill({json:responsePage(saved?[r09Observation]:[])});
    }
    return route.fulfill({json:r09Observation});
  });
  await signIn(page,'/operations');
  await expect(page.getByRole('heading',{name:'Operations',exact:true})).toBeVisible();
  await expect(page.getByRole('combobox',{name:'Pipeline system',exact:true})).toHaveValue(alpha);
  await expect(page.getByRole('combobox',{name:'Measurement point',exact:true})).toBeVisible();
  await expect(page.getByText('No recorded observations.',{exact:true})).toBeVisible();
  await r09Fill(page);
  await page.getByRole('button',{name:'Record observation'}).click();
  await expect(page.getByRole('button',{name:'Retry same submission'})).toBeVisible();
  await expect(page.getByLabel('Pipeline system',{exact:true})).toBeDisabled();
  expect(attempts).toHaveLength(1);
  expect(attempts[0]).toMatchObject({pointId:r09Point.pointId,bindingId:r09Point.bindingId,numericValue:r09Observation.numericValue,sourceTimestamp:r09Time,
    unitId:'5',pressureBasis:'ABSOLUTE',volumeBasis:null,referenceTemperatureK:null,referencePressureBarAbsolute:null,notes:null,submissionId:expect.stringMatching(/^[0-9a-f-]{36}$/)});
  await page.getByRole('button',{name:'Retry same submission'}).click();
  await expect(page.getByText('Measurement recorded by the API.',{exact:true})).toBeVisible();
  expect(attempts[1]).toEqual(attempts[0]);
  await expect(page.locator('.tel-history tbody')).toContainText(r09Observation.numericValue+' bar');
  await expect(page.locator('.tel-detail')).toContainText(r09Time);
  await r09Fill(page,'1e2');
  await page.getByRole('button',{name:'Record observation'}).click();
  await expect(page.getByRole('alert')).toContainText('Invalid measurement');
  expect(attempts).toHaveLength(2);
  await page.getByLabel('Value',{exact:true}).fill('12.5');
  await page.getByLabel('Physical quantity basis').selectOption('volume');
  await page.getByLabel('Volume / volumetric flow basis').selectOption('STANDARD');
  await expect(page.getByLabel('Reference temperature (K)')).toHaveValue('');
  await expect(page.getByLabel('Absolute reference pressure (bar)')).toHaveValue('');
  await page.getByLabel('Reference temperature (K)').fill('288.15');
  await page.getByLabel('Absolute reference pressure (bar)').fill('1.01325');
  responseStatus=400;
  await page.getByRole('button',{name:'Record observation'}).click();
  await expect.poll(()=>attempts.length).toBe(3);
  await expect(page.getByRole('alert')).toContainText('Invalid measurement');
  expect(attempts[2]).toMatchObject({pressureBasis:null,volumeBasis:'STANDARD',referenceTemperatureK:'288.15',referencePressureBarAbsolute:'1.01325'});
  responseStatus=409;await page.getByRole('button',{name:'Record observation'}).click();
  await expect(page.getByRole('alert')).toContainText('Submission conflict');
  expect(attempts[3]).not.toEqual(attempts[2]);
  await expect(page.getByRole('button',{name:'Record observation'})).toBeDisabled();
  const refresh=page.getByRole('button',{name:'Refresh access and records',exact:true});
  await expect(refresh).toHaveCount(1);
  await expect(refresh).toBeEnabled();
  paged=true;
  await refresh.click();
  await expect(page.locator('.tel-history tbody tr')).toHaveCount(50);
  expect(attempts).toHaveLength(4);
  await page.locator('.tel-history').getByRole('button',{name:'Next page',exact:true}).click();
  await expect(page.locator('.tel-history tbody tr')).toHaveCount(1);
  await expect(page.locator('.tel-history tbody')).toContainText(String(BigInt(r09Observation.id)+50n));
  await page.locator('.language-picker select').selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir','rtl');
  await expect(page.locator('.tel-history tbody')).toContainText(r09Observation.numericValue);
});
test('R09 fences telemetry admission and clears protected observations on denial',async({page})=>{
  let permissions=['telemetry.read'];let calls=0,observationReads=0;let mode='valid';let release:()=>void=()=>{};
  await r09Admission(page,()=>permissions);
  await page.route('**'+api+'/telemetry/systems/**',async route=>{
    calls++;const u=new URL(route.request().url());
    if(mode==='denied')return route.fulfill({status:403});
    if(u.pathname.endsWith('/points')){
      if(u.pathname.includes('/20/'))return route.fulfill({json:responsePage([])});
      return route.fulfill({json:responsePage(mode==='empty'?[]:[mode==='binding'?{...r09Point,bindingId:12}:r09Point])});
    }
    if(u.pathname.endsWith('/observations')&&route.request().method()==='GET'){
      observationReads++;
      if(mode==='slow'&&u.pathname.includes('/10/')){
        await new Promise<void>(resolve=>{release=resolve;});
        return route.fulfill({json:responsePage([r09Observation])}).catch(()=>{});
      }
      if(u.pathname.includes('/20/'))return route.fulfill({json:responsePage([])});
      if(mode==='cursor')return route.fulfill({json:responsePage([r09Observation],r09Observation.id)});
      return route.fulfill({json:responsePage(mode==='empty'?[]:[mode==='bad'?{...r09Observation,companyId:'2'}:mode==='contradictory'?{...r09Observation,qualificationState:'ACCEPTED'}:r09Observation])});
    }
    return route.fulfill({json:r09Observation});
  });
  await signIn(page,'/operations');
  await expect(page.locator('.tel-history tbody')).toContainText(r09Observation.numericValue);
  await expect(page.getByRole('button',{name:'Record observation'})).toHaveCount(0);
  mode='bad';await page.getByRole('button',{name:'Refresh access and records',exact:true}).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.locator('.tel-history tbody')).toHaveCount(0);
  for(const malformed of ['contradictory','cursor','binding']){
    mode=malformed;await page.getByRole('button',{name:'Refresh access and records',exact:true}).click();
    await expect(page.getByRole('alert')).toBeVisible();
    if(malformed!=='binding')await expect(page.locator('.tel-history tbody')).toHaveCount(0);
    else await expect(page.getByLabel('Filter by measurement point')).toHaveCount(0);
  }
  mode='slow';
  const slow=page.waitForRequest(req=>req.url().includes('/systems/10/observations')&&req.method()==='GET');
  await page.getByRole('button',{name:'Refresh access and records',exact:true}).click();
  await slow;
  await page.getByLabel('Pipeline system',{exact:true}).selectOption(beta);
  await expect(page.getByText('No recorded observations.',{exact:true})).toBeVisible();
  release();
  await expect(page.locator('.tel-history tbody')).toHaveCount(0);
  mode='empty';await page.getByRole('button',{name:'Refresh access and records',exact:true}).click();
  await expect(page.getByText('No recorded observations.',{exact:true})).toBeVisible();
  mode='valid';await page.getByRole('button',{name:'Refresh access and records',exact:true}).click();
  await expect(page.locator('.tel-history tbody')).toContainText(r09Observation.numericValue);
  mode='denied';await page.getByRole('button',{name:'Observation details #'+r09Observation.id}).click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(page.locator('.tel-history tbody')).toHaveCount(0);
  permissions=[];const before=calls;
  await page.getByRole('button',{name:'Refresh access and records',exact:true}).click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  expect(calls).toBe(before);
  permissions=['telemetry.capture'];mode='valid';const readsBefore=observationReads;
  await page.getByRole('button',{name:'Refresh access and records',exact:true}).click();
  await expect(page.getByLabel('Measurement point',{exact:true})).toBeVisible();
  await expect(page.locator('.tel-history')).toHaveCount(0);
  expect(observationReads).toBe(readsBefore);
  await r09Fill(page,'63');
  mode='denied';await page.getByRole('button',{name:'Record observation'}).click();
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(page.getByLabel('Measurement point',{exact:true})).toHaveCount(0);
});


test('W14 admits system identity before reading paginated pipeline membership', async ({ page }) => {
  const reads: Array<{ scope: string | null; cursor: string | null }> = [];
  await page.route('**' + api + '/network/pipelines?*', route => {
    const url = new URL(route.request().url());
    const scope = url.searchParams.get('scopeId'), cursor = url.searchParams.get('afterId');
    reads.push({ scope, cursor });
    expect(scope).toBe(alpha);
    return route.fulfill({ json: { ...context(alpha),
      items: [cursor === null ? westPipeline : eastPipeline], nextAfterId: cursor === null ? westPipeline.pipelineId : null } });
  });
  await signIn(page, '/network?context=pipeline-system%3A10');
  const tabs = page.locator('.pipeline-system-workspace .asset-tabs');
  await expect(page.getByRole('heading', { level: 1, name: 'Alpha', exact: true })).toBeVisible();
  await expect(tabs.getByRole('link', { name: 'Information', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(reads).toEqual([]);
  await tabs.getByRole('link', { name: 'Pipelines', exact: true }).click();
  await expect(page.getByRole('link', { name: westPipeline.label, exact: true })).toHaveAttribute('href', '/network/pipelines/' + westPipeline.pipelineId);
  await page.getByRole('button', { name: 'Load more pipelines', exact: true }).click();
  await expect(page.getByRole('link', { name: eastPipeline.label, exact: true })).toHaveAttribute('href', '/network/pipelines/' + eastPipeline.pipelineId);
  await expect(page.getByRole('link', { name: westPipeline.label, exact: true })).toBeVisible();
  expect(reads).toEqual([{ scope: alpha, cursor: null }, { scope: alpha, cursor: westPipeline.pipelineId }]);
  await openPath(page, '/network?context=pipeline-system%3A999&view=pipelines');
  await expect(page.getByRole('alert')).toHaveText('This data is unavailable to your account.');
  await expect(page.getByRole('link', { name: westPipeline.label, exact: true })).toHaveCount(0);
  expect(reads).toHaveLength(2);
});

test('W17-C canonical system map selection and return preserve the admitted workspace route', async ({ page }) => {
  await r09Admission(page, () => ['topology.read']);
  const ref = { id: '1', code: 'SYNTHETIC', label: 'Synthetic reference', active: true };
  const system = { systemId:'10', version:'1', revisionBlocked:false, code:'ALPHA',
    nameEn:'Canonical Alpha', nameFr:null, nameAr:null, commissioningDate:null, retirementDate:null,
    productId:null, product:null, ownerOrganizationUnitId:'1', ownerOrganizationUnit:ref,
    pipelineSystemTypeId:'1', pipelineSystemType:ref, operationalStatusId:'1', operationalStatus:ref };
  await page.route('**' + api + '/topology/systems/**', route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('companyId')).toBe('1');
    return url.pathname === api + '/topology/systems/10' ? route.fulfill({json:system}) : route.fulfill({status:403});
  });
  let operationalReads = 0;
  await page.route('**' + api + '/network/pipelines?*', route => {
    operationalReads++;
    expect(new URL(route.request().url()).searchParams.get('scopeId')).toBe(alpha);
    return route.fulfill({json:{...context(alpha),items:[westPipeline,eastPipeline],nextAfterId:null}});
  });
  await page.route('**' + api + '/network/pipelines/*/geometry?*', route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('scopeId')).toBe(alpha);
    const selected = url.pathname.includes('/'+westPipeline.pipelineId+'/') ? westPipeline : eastPipeline;
    return route.fulfill({json:routeGeometry(alpha,selected,[mapSegment('1','Synthetic reach',[2,2.01])])});
  });
  await page.route('**' + workspaceNetwork + '/pipelines/' + eastPipeline.pipelineId + '/geometry*',
    route => route.fulfill({json:resourceGeometry(alpha,eastPipeline,[])}));
  const base='/network/pipeline-systems/pipeline-system%3A10';
  await signIn(page,base+'?view=map');
  await expect(page.getByRole('heading',{name:'Canonical Alpha',level:1,exact:true})).toBeVisible();
  await choosePipeline(page).selectOption(eastPipeline.pipelineId);
  await expect(page).toHaveURL(new RegExp(base+'\\?view=map$'));
  await page.getByRole('link',{name:'Pipeline information',exact:true}).click();
  await expect(page.getByRole('heading',{name:eastPipeline.label,level:1,exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Back to system map',exact:true})).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(base+'\\?view=map$'));
  await expect(choosePipeline(page)).toHaveValue(eastPipeline.pipelineId);
  // Browser history restores the canonical membership view.
  await page.locator('.asset-tabs').getByRole('link',{name:'Pipelines',exact:true}).click();
  await page.getByRole('link',{name:eastPipeline.label,exact:true}).click();
  await expect(page.getByRole('link',{name:'Back to records',exact:true})).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(base+'\\?view=pipelines$'));
  await expect(page.getByRole('link',{name:eastPipeline.label,exact:true})).toBeVisible();
  const before=operationalReads;
  await openPath(page,'/network/pipeline-systems/pipeline-system%3A999?view=map');
  await expect(page.getByRole('alert')).toContainText('This data is unavailable to your account.');
  await expect(choosePipeline(page)).toHaveCount(0);
  expect(operationalReads).toBe(before);
});

// W15-A: contract tests use synthetic identities above Number.MAX_SAFE_INTEGER.
test('W15-A connection contracts preserve identity, scope and independent revisions', async () => {
  const api = await import('../src/modules/assets/facility/facilityManagementApi');
  const originId = '9007199254740993', peerId = '9007199254740995', connectionId = '9007199254740997';
  const ref = { id: '1', code: 'STATION', label: 'Station', active: true, countryId: null,
    categoryId: null, categoryCode: null, categoryLabel: null, station: null, markerKind: null, graphicalSymbolRef: null };
  const summary = (facilityId: string) => ({ facilityId, code: 'S' + facilityId, name: 'Synthetic ' + facilityId,
    version: '8', facilityType: ref, assetStatus: ref, locationId: null, decommissioningDate: null, retirementDate: null });
  const origin = api.detail({ ...summary(originId), nominalCapacity: null, capacityUnitCode: null,
    installationDate: null, commissioningDate: null, ownerOrganizationUnitId: '1', ownerLabel: 'Owner',
    managerOrganizationUnitId: null, managerLabel: null, supplierPartyId: null, supplierLabel: null,
    parentFacilityId: null, parentLabel: null, location: null }, originId);
  const entry = { connectionId, version: '2', peer: summary(peerId) };
  const selected = api.connectionPage({ items: [entry], nextAfterId: connectionId }, originId, '0').items[0];
  expect(selected.connectionId).toBe(connectionId);
  expect(api.connection(peerId)({ ...entry, peer: summary(originId) }).connectionId).toBe(connectionId);
  expect(() => api.connection(originId)({ ...entry, peer: summary(originId) })).toThrow();
  expect(() => api.connectionPage({ items: [entry, entry], nextAfterId: null }, originId, '0')).toThrow();
  expect(() => api.connectionPage({ items: [entry], nextAfterId: '1' }, originId, '0')).toThrow();
  expect(() => api.connection(originId)({ ...entry, connectionId: Number(connectionId) })).toThrow();
  const data = new FormData(); data.set('peerFacilityId', peerId); data.set('reason', 'Synthetic link');
  const link = api.connectionCommand('connect', data, '1', origin);
  expect(link.body).toEqual({ peerFacilityId: peerId, expectedVersion: '8', reason: 'Synthetic link' });
  expect(link.expectedStatus).toBe(201);
  const url = new URL(link.path, 'https://example.invalid');
  expect(url.pathname).toBe(`/facilities/${originId}/connections`);
  expect(url.searchParams.get('companyId')).toBe('1');
  const unlink = api.connectionCommand('unlink-connection', data, '1', origin, selected);
  expect(unlink.body).toEqual({ expectedVersion: '2', reason: 'Synthetic link' });
  expect(unlink.expectedStatus).toBe(200);
  expect(new URL(unlink.path, 'https://example.invalid').pathname).toBe(`/facilities/${originId}/connections/${connectionId}/unlink`);
  const ack = { facilityId: originId, facilityVersion: '9', connectionId, connectionVersion: '0' };
  expect(api.acknowledgeConnection(ack, 'connect', origin)).toEqual(ack);
  expect(() => api.acknowledgeConnection({ ...ack, facilityVersion: '8' }, 'connect', origin)).toThrow();
  expect(() => api.acknowledgeConnection({ ...ack, facilityId: peerId }, 'connect', origin)).toThrow();
  expect(() => api.acknowledgeConnection({ ...ack, connectionVersion: null }, 'connect', origin)).toThrow();
  expect(api.acknowledgeConnection({ ...ack, connectionVersion: null }, 'unlink-connection', origin, selected).connectionId).toBe(connectionId);
  expect(() => api.acknowledgeConnection(ack, 'unlink-connection', origin, selected)).toThrow();
  data.set('peerFacilityId', originId);
  expect(() => api.connectionCommand('connect', data, '1', origin)).toThrow();
  data.set('reason', ' ');
  expect(() => api.connectionCommand('unlink-connection', data, '1', origin, selected)).toThrow();
});


// W15-A controlled browser acceptance: admission, lazy reads, cancel and denial.
test('W15-A connected facilities require independent admission and lazy reads', async ({ page }) => {
  const permissions = ['facility.read', 'facility.manage'];
  await r09Admission(page, () => permissions);
  const origin = '31', peer = '32';
  const ref = { id: '1', code: 'STATION', label: 'Station', active: true, countryId: null,
    categoryId: null, categoryCode: null, categoryLabel: null, station: null, markerKind: null, graphicalSymbolRef: null };
  const summary = (facilityId: string, name: string) => ({ facilityId, code: 'F' + facilityId, name, version: '8',
    facilityType: ref, assetStatus: ref, locationId: null, decommissioningDate: null, retirementDate: null });
  let record = { ...summary(origin, 'Alpha station'), nominalCapacity: null, capacityUnitCode: null,
    installationDate: null, commissioningDate: null, ownerOrganizationUnitId: '1', ownerLabel: 'Owner one',
    managerOrganizationUnitId: null, managerLabel: null, supplierPartyId: null, supplierLabel: null,
    parentFacilityId: null, parentLabel: null, location: null };
  let reads = 0, writes = 0, denied = false, stale = true, linked = true;
  await page.route('**' + workspaceNetwork + '/assets/*', route => route.fulfill({ json: {
    asOfDate: '2026-12-06', asset: { ...facility, location: null, systemScopeIds: [alpha] },
    information: { facilityTypeLabel: 'Station', facilityCategory: null, station: true, markerKind: 'STATION',
      assetStatus: { code: 'CURRENT', label: 'Operating' }, productCodes: [], nominalCapacity: null,
      capacityUnitCode: 'CUBIC_METRE_PER_HOUR', installationDate: null, commissioningDate: null },
    systemContexts: [{ scopeId: alpha, label: 'Alpha', latestPublishedRevision: null }],
  } }));
  await page.route('**' + api + '/facilities**', route => {
    const request = route.request(), url = new URL(request.url());
    expect(url.searchParams.get('companyId')).toBe('1');
    if (request.method() !== 'GET') {
      writes++;
      expect(url.pathname).toBe(api + '/facilities/31/connections/41/unlink');
      expect(request.postDataJSON()).toEqual({ expectedVersion: '2', reason: stale ? 'Stale removal' : 'Confirmed removal' });
      if (stale) return route.fulfill({ status: 409 });
      linked = false; record = { ...record, version: '9' };
      return route.fulfill({ json: { facilityId: origin, facilityVersion: '9', connectionId: '41', connectionVersion: null } });
    }
    if (url.pathname.endsWith('/connections')) {
      reads++;
      return denied ? route.fulfill({ status: 403 }) : route.fulfill({ json: {
        items: linked ? [{ connectionId: '41', version: '2', peer: summary(peer, 'Peer station') }] : [], nextAfterId: null } });
    }
    if (url.pathname.endsWith('/facilities')) return route.fulfill({ json: { items: [summary(origin, 'Alpha station'), summary(peer, 'Peer station')], nextAfterId: null } });
    expect(url.pathname.endsWith('/facilities/' + origin)).toBe(true);
    return route.fulfill({ json: record });
  });
  const path = '/network/assets/' + encodeURIComponent(facility.assetId);
  await signIn(page, path);
  const section = page.locator('[data-fac-section="connections"]');
  const toggle = section.getByRole('button', { name: /Connected Facilities/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(reads).toBe(0);
  await toggle.click();
  await expect(section.getByText('Peer station', { exact: true })).toBeVisible();
  await section.getByRole('button', { name: 'Unlink', exact: true }).click();
  await section.getByRole('textbox', { name: 'Reason', exact: true }).fill('Canceled removal');
  await section.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(section.getByRole('textbox', { name: 'Reason', exact: true })).toHaveCount(0);
  expect(writes).toBe(0);
  await section.getByRole('button', { name: 'Unlink', exact: true }).click();
  await section.getByRole('textbox', { name: 'Reason', exact: true }).fill('Stale removal');
  await section.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(section.getByRole('alert')).toContainText('conflicts with current data');
  await expect(section.getByText('Peer station', { exact: true })).toBeVisible();
  expect(writes).toBe(1);
  stale = false;
  await section.getByRole('button', { name: 'Unlink', exact: true }).click();
  await section.getByRole('textbox', { name: 'Reason', exact: true }).fill('Confirmed removal');
  await section.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(section.getByText('Server confirmed the action.', { exact: true })).toBeVisible();
  await expect(section.getByText('Peer station', { exact: true })).toHaveCount(0);
  expect(writes).toBe(2);
  await toggle.click();
  denied = true;
  await toggle.click();
  await expect(page.locator('.facility-management-embedded').getByRole('alert')).toBeVisible();
  await expect(section.getByText('Peer station', { exact: true })).toHaveCount(0);
});

// W15-B: hierarchy commands are child-scoped and never silently transfer a child.
test('W15-B composition contracts preserve child identity and explicit parent intent', async () => {
  const client = await import('../src/modules/assets/facility/facilityManagementApi');
  const parent = '9007199254740993', childId = '9007199254740995', previous = '9007199254740997';
  const ref = { id: '1', code: 'STATION', label: 'Station', active: true, countryId: null,
    categoryId: null, categoryCode: null, categoryLabel: null, station: null, markerKind: null, graphicalSymbolRef: null };
  const summary = { facilityId: childId, code: 'CHILD', name: 'Synthetic child', version: '8', facilityType: ref,
    assetStatus: ref, locationId: null, decommissioningDate: null, retirementDate: null };
  const raw = { ...summary, nominalCapacity: null, capacityUnitCode: null, installationDate: null,
    commissioningDate: null, ownerOrganizationUnitId: '1', ownerLabel: 'Owner', managerOrganizationUnitId: null,
    managerLabel: null, supplierPartyId: null, supplierLabel: null, parentFacilityId: null, parentLabel: null, location: null };
  const child = client.detail(raw, childId);
  const url = new URL(client.childrenPath(parent, '1', '0', 1), 'https://example.invalid');
  expect(url.pathname).toBe(`/facilities/${parent}/children`);
  expect(url.searchParams.get('companyId')).toBe('1');
  expect(url.searchParams.get('limit')).toBe('1');
  expect(client.childrenPage({ items: [summary], nextAfterId: childId }, parent, '0', 1).items[0].facilityId).toBe(childId);
  expect(() => client.childrenPage({ items: [summary, summary], nextAfterId: null }, parent, '0')).toThrow();
  expect(() => client.childrenPage({ items: [{ ...summary, facilityId: parent }], nextAfterId: null }, parent, '0')).toThrow();
  expect(() => client.childrenPage({ items: [summary], nextAfterId: previous }, parent, '0')).toThrow();
  expect(() => client.childrenPath(parent, '1', '0', 101)).toThrow();
  const link = client.compositionCommand('link', '1', parent, child, ' Link ');
  expect(link.method).toBe('PUT');
  expect(new URL(link.path, 'https://example.invalid').pathname).toBe(`/facilities/${childId}/parent`);
  expect(link.body).toEqual({ parentFacilityId: parent, expectedCurrentParentId: '0', expectedVersion: '8', reason: 'Link' });
  const assigned = client.detail({ ...raw, parentFacilityId: previous }, childId);
  expect(() => client.compositionCommand('link', '1', parent, assigned, 'Link')).toThrow();
  expect(client.compositionCommand('reassign', '1', parent, assigned, 'Transfer').body).toEqual({ parentFacilityId: parent, expectedCurrentParentId: previous, expectedVersion: '8', reason: 'Transfer' });
  expect(() => client.compositionCommand('unlink', '1', parent, assigned, 'Remove')).toThrow();
  const linked = client.detail({ ...raw, parentFacilityId: parent }, childId);
  expect(client.compositionCommand('unlink', '1', parent, linked, 'Remove').body).toEqual({ parentFacilityId: null, expectedCurrentParentId: parent, expectedVersion: '8', reason: 'Remove' });
  expect(() => client.compositionCommand('link', '1', childId, child, 'Link')).toThrow();
  expect(() => client.compositionCommand('link', '1', parent, child, ' ')).toThrow();
  const receipt = client.acknowledgeComposition({ facilityId: childId, version: '9', associationId: null }, child);
  expect(client.compositionReadback({ ...raw, version: '9', parentFacilityId: parent }, child, receipt, parent).facilityId).toBe(childId);
  expect(() => client.compositionReadback({ ...raw, version: '9' }, child, receipt, parent)).toThrow();
  expect(() => client.acknowledgeComposition({ facilityId: childId, version: '8', associationId: null }, child)).toThrow();
  expect(() => client.acknowledgeComposition({ facilityId: parent, version: '9', associationId: null }, child)).toThrow();
});

// W15-C: exact identifiers, effective-date membership and independent command permissions.
test('W15-C equipment composition contracts reject stale or malformed records', async () => {
  const fac = await import('../src/modules/assets/facility/facilityManagementApi');
  const eq = await import('../src/modules/assets/equipment/equipmentManagementApi');
  const facilityId = '9007199254740993', equipmentId = '9007199254740995', installationId = '9007199254740997';
  const date = '2026-12-26';
  const type = { id: '1', code: 'PUMP', label: 'Pump', active: true, countryId: null,
    categoryId: null, categoryCode: null, categoryLabel: null, station: null, markerKind: null, graphicalSymbolRef: null };
  const row = { installationId, equipmentId, equipmentVersion: '8', code: 'PUMP-1', name: 'Synthetic pump',
    equipmentType: type, installationDate: date, commissioningDate: null, removalDate: null };
  const url = new URL(fac.equipmentCompositionPath(facilityId, '1', date, '0', 1), 'https://example.invalid');
  expect(url.pathname).toBe(`/facilities/${facilityId}/equipment`);
  expect(url.searchParams.get('companyId')).toBe('1');
  expect(url.searchParams.get('asOfDate')).toBe(date);
  expect(url.searchParams.get('limit')).toBe('1');
  expect(fac.equipmentCompositionPage({ items: [row], nextAfterId: installationId }, date, '0', 1).items[0]).toEqual(row);
  expect(() => fac.equipmentCompositionPage({ items: [row, row], nextAfterId: null }, date, '0')).toThrow();
  expect(() => fac.equipmentCompositionPage({ items: [row], nextAfterId: null }, date, installationId)).toThrow();
  expect(() => fac.equipmentCompositionPage({ items: [{ ...row, installationDate: '2026-12-27' }], nextAfterId: null }, date, '0')).toThrow();
  expect(() => fac.equipmentCompositionPage({ items: [{ ...row, removalDate: date }], nextAfterId: null }, date, '0')).toThrow();
  expect(() => fac.equipmentCompositionPath(facilityId, '1', date, '0', 101)).toThrow();
  for (const action of ['install', 'commission', 'remove'] as const) expect(eq.writePermission(action)).toBe('equipment-installation.manage');
  for (const action of ['create', 'profile', 'ownership', 'status', 'lifecycle', 'attribute', 'supersede', 'end'] as const) expect(eq.writePermission(action)).toBe('equipment.manage');
  const equipment = eq.detail({ equipmentId, version: '8', code: row.code, name: row.name, serialNumber: null,
    batchNumber: null, manufacturingDate: null, decommissioningDate: null, retirementDate: null,
    ownerOrganizationUnitId: '1', equipmentModelId: '1', equipmentTypeId: '1', manufacturerPartyId: '1',
    modelNumber: 'MODEL', assetStatusId: '1', ownerOrganizationUnit: null, equipmentModel: null,
    equipmentType: null, manufacturer: null, assetStatus: null }, equipmentId);
  const command = eq.facilityInstallationCommand('1', facilityId, equipment, date, ' Explicit association ');
  expect(command.method).toBe('POST');
  expect(command.expectedStatus).toBe(201);
  expect(new URL(command.path, 'https://example.invalid').pathname).toBe(`/equipment/${equipmentId}/installations`);
  expect(command.body).toEqual({ expectedVersion: '8', reason: 'Explicit association', facilityId, installationDate: date,
    commissioningDate: null, removalDate: null, systemId: null, pipelineId: null, pipelineSegmentId: null, installerPartyId: null });
  expect(() => eq.facilityInstallationCommand('1', facilityId, equipment, date, ' ')).toThrow();
  const removal = eq.facilityRemovalCommand('1', equipment, row, date, ' Explicit removal ');
  expect(removal.method).toBe('PUT');
  expect(removal.expectedStatus).toBe(200);
  expect(new URL(removal.path, 'https://example.invalid').pathname).toBe(`/equipment/${equipmentId}/installations/${installationId}/remove`);
  expect(removal.body).toEqual({ expectedVersion: '8', reason: 'Explicit removal', removalDate: date });
  expect(() => eq.facilityRemovalCommand('1', equipment, { ...row, equipmentVersion: '7' }, date, 'Removal')).toThrow();
  expect(() => eq.facilityRemovalCommand('1', equipment, { ...row, removalDate: date }, date, 'Removal')).toThrow();
  expect(() => eq.facilityRemovalCommand('1', equipment, row, '2026-12-25', 'Removal')).toThrow();
  expect(() => eq.facilityRemovalCommand('1', equipment, row, date, ' ')).toThrow();
  expect(eq.acknowledge({ equipmentId, version: '9', resourceId: installationId }, { action: 'install' }, equipment).resourceId).toBe(installationId);
  expect(() => eq.acknowledge({ equipmentId, version: '8', resourceId: installationId }, { action: 'install' }, equipment)).toThrow();
});

// W15-C controlled browser: lazy composition, explicit mutation and draft exclusion.
test('W15-C facility equipment association and removal require explicit save', async ({ page }) => {
  await r09Admission(page, () => ['facility.read', 'facility.manage', 'equipment.read', 'equipment-installation.manage']);
  const ref = { id: '1', code: 'PUMP', label: 'Pump', active: true, countryId: null,
    categoryId: null, categoryCode: null, categoryLabel: null, station: null, markerKind: null, graphicalSymbolRef: null };
  const equipmentId = '9007199254740995', installationId = '9007199254740997';
  let version = '8', linked = false, reads = 0, writes = 0, conflict = true;
  let effective = '';
  const equipment = () => ({ equipmentId, version, code: 'PUMP-1', name: 'Synthetic pump', serialNumber: 'SN-001',
    batchNumber: null, manufacturingDate: null, decommissioningDate: null, retirementDate: null,
    ownerOrganizationUnitId: '1', equipmentModelId: '1', equipmentTypeId: '1', manufacturerPartyId: '1',
    modelNumber: 'MODEL', assetStatusId: '1', ownerOrganizationUnit: null, equipmentModel: null,
    equipmentType: null, manufacturer: null, assetStatus: null });
  await page.route('**' + workspaceNetwork + '/assets/*', route => route.fulfill({ json: resourceAsset(facility) }));
  await page.route('**' + api + '/facilities/31?*', route => route.fulfill({ json: {
    facilityId: '31', code: 'STATION_31', name: 'Alpha station', version: '8', facilityType: ref, assetStatus: ref,
    locationId: null, decommissioningDate: null, retirementDate: null, nominalCapacity: null, capacityUnitCode: null,
    installationDate: null, commissioningDate: null, ownerOrganizationUnitId: '1', ownerLabel: 'Owner',
    managerOrganizationUnitId: null, managerLabel: null, supplierPartyId: null, supplierLabel: null,
    parentFacilityId: null, parentLabel: null, location: null } }));
  await page.route('**' + api + '/facilities/31/children?*', route => route.fulfill({ json: responsePage([]) }));
  await page.route('**' + api + '/facilities/31/equipment?*', route => {
    reads++;
    const url = new URL(route.request().url());
    expect(url.searchParams.get('companyId')).toBe('1');
    const date = url.searchParams.get('asOfDate')!;
    return route.fulfill({ json: responsePage(linked && date >= effective ? [{ installationId, equipmentId,
      equipmentVersion: version, code: 'PUMP-1', name: 'Synthetic pump', equipmentType: ref,
      installationDate: effective, commissioningDate: null, removalDate: null }] : []) });
  });
  await page.route('**' + api + '/equipment?*', route => {
    const url = new URL(route.request().url());
    if (!url.searchParams.has('candidateFacilityId')) return route.fulfill({ json: responsePage([equipment()]) });
    expect(url.searchParams.get('candidateFacilityId')).toBe('31');
    expect(url.searchParams.get('companyId')).toBe('1');
    const asOf = url.searchParams.get('availableFrom');
    const content = linked ? [] : [{ id: equipmentId, code:'PUMP-1', name:'Synthetic pump', serialNumber:'SN-001', equipmentType:{id:'1',code:'PUMP',label:'Pump',active:true}, model:{id:'1',code:'MODEL',label:'Model',active:true}, modelNumber:'MODEL', manufacturer:null,assetStatus:null,ownerOrganizationUnit:null,installationFacility:null,asOf }];
    return route.fulfill({json:{content,page:0,size:25,totalElements:content.length,totalPages:content.length?1:0,first:true,last:true}});
  });
  await page.route('**' + api + '/equipment/' + equipmentId + '**', route => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ json: equipment() });
    writes++;
    const body = req.postDataJSON();
    expect(body.expectedVersion).toBe(version);
    if (req.method() === 'POST') {
      expect(body.facilityId).toBe('31'); expect(body.reason).toBe('Explicit association');
      if (conflict) { conflict=false; version='9'; return route.fulfill({status:409,json:{message:'Conflict'}}); }
      effective = body.installationDate; linked = true; version = '10';
      return route.fulfill({ status: 201, json: { equipmentId, version, resourceId: installationId } });
    }
    expect(req.method()).toBe('PUT'); expect(body.reason).toBe('Explicit removal');
    expect(new URL(req.url()).pathname).toBe(api + '/equipment/' + equipmentId + '/installations/' + installationId + '/remove');
    linked = false; version = '11';
    return route.fulfill({ json: { equipmentId, version, resourceId: installationId } });
  });
  await signIn(page, '/network/assets/facility%3A31/composition');
  const section = page.locator('.fac-composition-associations').filter({ has: page.getByRole('button', { name: /^[▾▸] Equipment$/ }) });
  const toggle = section.getByRole('button', { name: /^[▾▸] Equipment$/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false'); expect(reads).toBe(0);
  await toggle.click();
  const link = section.getByRole('button', { name: 'Link Equipment', exact: true });
  await expect(link).toBeEnabled();
  await expect(section.getByRole('button', { name: 'Create Equipment', exact: true })).toHaveCount(0);
  await link.click();
  await section.getByRole('button', { name: 'Cancel', exact: true }).click(); expect(writes).toBe(0);
  await link.click();
  await section.getByRole('combobox', { name: 'Equipment', exact: true }).fill('Synthetic pump');
  const candidate=page.getByRole('option').filter({hasText:'Synthetic pump'});
  await expect(candidate).toContainText('SN-001'); await expect(candidate).toContainText('Pump'); await expect(candidate).toContainText('Model');
  await candidate.click();
  await section.getByRole('textbox', { name: 'Reason', exact: true }).fill('Explicit association');
  await section.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(section.getByRole('alert')).toBeVisible();
  await expect(section.getByRole('textbox',{name:'Reason',exact:true})).toHaveValue('Explicit association');
  await expect(section.getByRole('combobox',{name:'Equipment',exact:true})).toHaveValue('Synthetic pump');
  await section.getByRole('button',{name:'Submit',exact:true}).click();
  await expect(section.getByRole('button', { name: 'Synthetic pump', exact: true })).toBeVisible(); expect(writes).toBe(2);
  await section.getByRole('button', { name: 'Record removal', exact: true }).click();
  await section.getByRole('button', { name: 'Cancel', exact: true }).click(); expect(writes).toBe(2);
  await section.getByRole('button', { name: 'Record removal', exact: true }).click();
  await section.getByRole('textbox', { name: 'Reason', exact: true }).fill('Explicit removal');
  await section.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(section.getByRole('button', { name: 'Synthetic pump', exact: true })).toHaveCount(0); expect(writes).toBe(3);
});

test('W15-C creation returns exact equipment without implicit association', async ({ page }) => {
  await r09Admission(page, () => ['facility.read', 'facility.manage', 'equipment.read', 'equipment-installation.manage', 'equipment.manage']);
  const ref = { id: '1', code: 'PUMP', label: 'Pump', active: true, countryId: null,
    categoryId: null, categoryCode: null, categoryLabel: null, station: null, markerKind: null, graphicalSymbolRef: null };
  const equipmentId = '9007199254740995', installationId = '9007199254740997';
  const serialNumber = 'SN-001';
  let version = '0', linked = false, reads = 0, writes = 0;
  let creates = 0, creationReadbacks = 0;
  let effective = '';
  const equipment = () => ({ equipmentId, version, code: 'PUMP-1', name: 'Synthetic pump', serialNumber,
    batchNumber: null, manufacturingDate: null, decommissioningDate: null, retirementDate: null,
    ownerOrganizationUnitId: '1', equipmentModelId: '1', equipmentTypeId: '1', manufacturerPartyId: '1',
    modelNumber: 'MODEL', assetStatusId: '1', ownerOrganizationUnit: null, equipmentModel: null,
    equipmentType: null, manufacturer: null, assetStatus: null });
  await page.route('**' + workspaceNetwork + '/assets/*', route => route.fulfill({ json: resourceAsset(facility) }));
  await page.route('**' + api + '/facilities/31?*', route => route.fulfill({ json: {
    facilityId: '31', code: 'STATION_31', name: 'Alpha station', version: '8', facilityType: ref, assetStatus: ref,
    locationId: null, decommissioningDate: null, retirementDate: null, nominalCapacity: null, capacityUnitCode: null,
    installationDate: null, commissioningDate: null, ownerOrganizationUnitId: '1', ownerLabel: 'Owner',
    managerOrganizationUnitId: null, managerLabel: null, supplierPartyId: null, supplierLabel: null,
    parentFacilityId: null, parentLabel: null, location: null } }));
  await page.route('**' + api + '/facilities/31/children?*', route => route.fulfill({ json: responsePage([]) }));
  await page.route('**' + api + '/facilities?*', route => route.fulfill({ json: responsePage([]) }));
  await page.route('**' + api + '/facilities/31/equipment?*', route => {
    reads++;
    const url = new URL(route.request().url());
    expect(url.searchParams.get('companyId')).toBe('1');
    const date = url.searchParams.get('asOfDate')!;
    return route.fulfill({ json: responsePage(linked && date >= effective ? [{ installationId, equipmentId,
      equipmentVersion: version, code: 'PUMP-1', name: 'Synthetic pump', equipmentType: ref,
      installationDate: effective, commissioningDate: null, removalDate: null }] : []) });
  });
  await page.route('**' + api + '/equipment?*', route => route.fulfill({ json: responsePage([equipment()]) }));
  await page.route('**' + api + '/equipment/' + equipmentId + '**', route => {
    const req = route.request();
    if (req.method() === 'GET') {
      expect(creates).toBe(1);
      expect(new URL(req.url()).searchParams.get('companyId')).toBe('1');
      creationReadbacks++;
      return route.fulfill({ json: equipment() });
    }
    writes++;
    const body = req.postDataJSON();
    expect(body.expectedVersion).toBe(version);
    if (req.method() === 'POST') {
      expect(body.facilityId).toBe('31'); expect(body.reason).toBe('Explicit association');
      effective = body.installationDate; linked = true; version = '9';
      return route.fulfill({ status: 201, json: { equipmentId, version, resourceId: installationId } });
    }
    expect(req.method()).toBe('PUT'); expect(body.reason).toBe('Explicit removal');
    expect(new URL(req.url()).pathname).toBe(api + '/equipment/' + equipmentId + '/installations/' + installationId + '/remove');
    linked = false; version = '10';
    return route.fulfill({ json: { equipmentId, version, resourceId: installationId } });
  });
  const lookup = { id: '1', code: 'REF', label: 'Reference', active: true, equipmentTypeId: null,
    manufacturerPartyId: null, modelNumber: null, valueType: null, required: null, measurementDomainId: null,
    measurementUnitSymbol: null, systemId: null, pipelineId: null, departureFacilityId: null, arrivalFacilityId: null, revisionBlocked: null };
  await page.route('**' + api + '/equipment/lookups/*?*', route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('companyId')).toBe('1');
    if (url.pathname.endsWith('/models')) expect(url.searchParams.get('equipmentTypeId')).toBe('1');
    return route.fulfill({ json: responsePage([
      url.pathname.endsWith('/models') ? { ...lookup, equipmentTypeId: '1', manufacturerPartyId: '1', modelNumber: 'MODEL' } : lookup
    ]) });
  });
  await page.route('**' + api + '/equipment?*', route => {
    if (route.request().method() === 'GET') {
      const url = new URL(route.request().url());
      if (!url.searchParams.has('candidateFacilityId')) return route.fulfill({json:responsePage(creates?[equipment()]:[])});
      expect(url.searchParams.get('candidateFacilityId')).toBe('31');
      const content=creates&&!linked?[{id:equipmentId,code:'PUMP-1',name:'Synthetic pump',serialNumber,equipmentType:null,model:null,modelNumber:'MODEL',manufacturer:null,assetStatus:null,ownerOrganizationUnit:null,installationFacility:null,asOf:url.searchParams.get('availableFrom')}]:[];
      return route.fulfill({json:{content,page:0,size:25,totalElements:content.length,totalPages:content.length?1:0,first:true,last:true}});
    }
    creates++;
    expect(route.request().postDataJSON()).toMatchObject({ code: 'PUMP-1', name: 'Synthetic pump', serialNumber, equipmentModelId: '1', ownerOrganizationUnitId: '1', assetStatusId: '1', reason: 'Create synthetic equipment' });
    expect(new URL(route.request().url()).searchParams.get('companyId')).toBe('1');
    return route.fulfill({ status: 201, json: { equipmentId, version, resourceId: equipmentId } });
  });
  await signIn(page, '/network/assets/facility%3A31/composition');
  const section = page.locator('.fac-composition-associations').filter({ has: page.getByRole('button', { name: /^[▾▸] Equipment$/ }) });
  const children = page.locator('.fac-composition-associations').filter({ has: page.locator('h2 button').filter({ hasText: 'Facilities' }) });
  await section.getByRole('button', { name: /^[▾▸] Equipment$/ }).click();
  await children.getByRole('button', { name: /^[▾▸] Facilities$/ }).click();
  await children.getByRole('button', { name: 'Link Facility', exact: true }).click();
  await expect(section.getByRole('button', { name: 'Create Equipment', exact: true })).toBeDisabled();
  await children.locator('.fac-association-section-heading .fac-command-actions button[aria-label="Cancel"]').click();
  await section.getByRole('button', { name: 'Create Equipment', exact: true }).click();
  await expect(page).toHaveURL(/\/network\/equipment\/new$/);
  const editor = page.locator('.asset-creation-workspace form.org-command');
  await expect(editor).toBeVisible();
  await expect(page.locator('.management-header')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page).toHaveURL(/\/network\/assets\/facility%3A31\/composition$/i);
  expect(creates).toBe(0); expect(creationReadbacks).toBe(0); expect(writes).toBe(0);
  await section.getByRole('button', { name: /^[▾▸] Equipment$/ }).click();
  await section.getByRole('button', { name: 'Create Equipment', exact: true }).click();
  await expect(page).toHaveURL(/\/network\/equipment\/new$/);
  await expect(editor).toBeVisible();
  const chooseReference = async (label: string, field: string) => {
    const choice = editor.locator('.workspace-reference-choice').filter({ has: page.getByRole('combobox', { name: label, exact: true }) });
    await expect(choice).toHaveAttribute('aria-busy', 'false');
    await choice.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('listbox').getByRole('option', { name: 'Reference', exact: true }).click();
    await expect(editor.locator('input[type="hidden"][name="' + field + '"]')).toHaveValue('1');
  };
  await editor.locator('input[name="code"]').fill('PUMP-1');
  await chooseReference('Equipment type', 'equipmentTypeId');
  await chooseReference('Equipment model', 'equipmentModelId');
  await editor.locator('input[name="name"]').fill('Synthetic pump');
  await editor.locator('input[name="serialNumber"]').fill(serialNumber);
  await chooseReference('Owner organization unit', 'ownerOrganizationUnitId');
  await chooseReference('Status', 'assetStatusId');
  await editor.locator('textarea[name="reason"]').fill('Create synthetic equipment');
  await expect(editor.getByRole('checkbox', { name: 'Confirm this change' })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page).toHaveURL(/\/network\/assets\/facility%3A31\/composition$/i);
  await expect(section.getByRole('combobox', { name: 'Equipment', exact: true })).toHaveValue('Synthetic pump');
  expect(creates).toBe(1); expect(creationReadbacks).toBeGreaterThan(0); expect(writes).toBe(0);
  await section.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(writes).toBe(0);
});

// W15-D: controlled physical configuration acceptance; no live backend claim.
for (const mode of ['series', 'parallel', 'mixed', 'cancel', 'stale', 'readonly', 'incompatible', 'denied-history'] as const) {
  test(`W15-D physical configuration ${mode}`, async ({ page }) => {
    await r09Admission(page, () => ['facility.read', 'equipment.read', ...(mode === 'readonly' ? [] : ['facility.manage'])]);
    const ref = { id: '1', code: 'PUMP', label: 'Pump', active: true, countryId: null,
      categoryId: null, categoryCode: null, categoryLabel: null, station: null, markerKind: null, graphicalSymbolRef: null };
    const members = ['101','102','103'].map((installationId, i) => ({ installationId, equipmentId: String(201+i), ports: [
      {portId: String(301+i*2), code:'IN', direction:'INLET', compatibilityKey:mode==='incompatible' && i===1?'LIQUID':'GAS', required:false},
      {portId: String(302+i*2), code:'OUT', direction:'OUTLET', compatibilityKey:'GAS', required:false} ] }));
    const endpoint = (i: number, p: number) => ({installationId:members[i].installationId,portId:members[i].ports[p].portId});
    const edge = (a: number,b: number) => ({source:endpoint(a,1),target:endpoint(b,0)});
    const empty = {facilityId:'31',version:'0',revisionId:null,revisionNumber:'0',completeness:'EMPTY',reason:null,createdAt:null,effectiveDate:null,actorId:null,graph:{members:[],hydraulic:[],mechanical:[]}};
    let current: object = empty, writes = 0, reads = 0;
    await page.route('**'+workspaceNetwork+'/assets/*', route=>route.fulfill({json:resourceAsset(facility)}));
    await page.route('**'+api+'/facilities/31?*', route=>route.fulfill({json:{facilityId:'31',code:'STATION_31',name:'Alpha station',version:'8',facilityType:ref,assetStatus:ref,locationId:null,decommissioningDate:null,retirementDate:null,nominalCapacity:null,capacityUnitCode:null,installationDate:null,commissioningDate:null,ownerOrganizationUnitId:'1',ownerLabel:'Owner',managerOrganizationUnitId:null,managerLabel:null,supplierPartyId:null,supplierLabel:null,parentFacilityId:null,parentLabel:null,location:null}}));
    await page.route('**'+api+'/facilities/31/children?*', route=>route.fulfill({json:responsePage([])}));
    await page.route('**'+api+'/facilities/31/equipment?*', route=>route.fulfill({json:responsePage(members.map((m,i)=>({installationId:m.installationId,equipmentId:m.equipmentId,equipmentVersion:'0',code:`P${i}`,name:`Pump ${i}`,equipmentType:ref,installationDate:'2020-01-01',commissioningDate:null,removalDate:null})))}));
    await page.route('**'+api+'/equipment/*?*', route=>{
      const m=members.find(x=>new URL(route.request().url()).pathname.endsWith('/'+x.equipmentId));
      if(!m)return route.fallback();
      const i=members.indexOf(m);
      return route.fulfill({json:{equipmentId:m.equipmentId,version:'0',code:`P${i}`,name:`Pump ${i}`,serialNumber:null,batchNumber:null,manufacturingDate:null,decommissioningDate:null,retirementDate:null,ownerOrganizationUnitId:'1',equipmentModelId:'1',equipmentTypeId:'1',manufacturerPartyId:'1',modelNumber:'MODEL',assetStatusId:'1',ownerOrganizationUnit:null,equipmentModel:null,equipmentType:null,manufacturer:null,assetStatus:null}});
    });
    await page.route('**'+api+'/equipment/*/ports?*', route=>{
      const m=members.find(x=>new URL(route.request().url()).pathname.endsWith(`/${x.equipmentId}/ports`))!;
      return route.fulfill({json:{equipmentId:m.equipmentId,version:'0',items:m.ports.map(p=>({...p,equipmentId:m.equipmentId})),nextAfterId:null}});
    });
    await page.route('**'+api+'/facilities/31/configuration?*', route=>{
      expect(new URL(route.request().url()).searchParams.get('companyId')).toBe('1');
      if(route.request().method()==='GET'){reads++;return route.fulfill({json:current});}
      writes++; const body=route.request().postDataJSON();
      expect(body.expectedVersion).toBe('0'); expect(body.reason).toBe('Synthetic configuration');
      if(mode==='stale') return route.fulfill({status:409,json:{message:'Conflict'}});
      const hydraulic=mode==='series'?[edge(0,1),edge(1,2)]:mode==='parallel'?[edge(0,1),edge(0,2)]:[edge(0,1),edge(0,2),edge(1,2)];
      expect(body.installationIds).toEqual(members.map(m=>m.installationId));
      expect(body.hydraulic).toEqual(hydraulic); expect(body.mechanical).toEqual([{driverInstallationId:'101',drivenInstallationId:'102'}]);
      current={...empty,version:'1',revisionId:'401',revisionNumber:'1',completeness:'COMPLETE',reason:body.reason,createdAt:'2026-12-26T10:00:00Z',effectiveDate:'2026-12-26',actorId:'1',graph:{members,hydraulic,mechanical:body.mechanical}};
      return route.fulfill({json:current});
    });
    await page.route('**'+api+'/facilities/31/configuration/revisions?*', route=>mode==='denied-history'?route.fulfill({status:403,json:{message:'Denied'}}):route.fulfill({json:{items:[current],nextAfterId:null}}));
    await page.route('**'+api+'/facilities/31/configuration/revisions/401?*', route=>route.fulfill({json:current}));
    await signIn(page,'/network/assets/facility%3A31/composition');
    const panel=page.locator('.fac-physical-configuration');
    await panel.getByRole('button',{name:/Physical configuration/}).click();
    await expect(panel.getByText(/Revision: 0/)).toBeVisible();
    const edit=panel.getByRole('button',{name:'Edit physical configuration'});
    if(mode==='readonly'){await expect(edit).toHaveCount(0);expect(writes).toBe(0);return;}
    await edit.click();
    const member=panel.getByRole('combobox',{name:'Equipment members'});
    for(const m of members){await member.selectOption(m.installationId);await member.locator('..').getByRole('button',{name:'+',exact:true}).click();await expect(member.locator(`option[value="${m.installationId}"]`)).toHaveCount(0);}
    const source=panel.getByRole('combobox',{name:'Source',exact:true}),target=panel.getByRole('combobox',{name:'Target',exact:true});
    const addEdge=async(a:number,b:number)=>{const s=endpoint(a,1),t=endpoint(b,0);await source.selectOption(`${s.installationId}:${s.portId}`);await target.selectOption(`${t.installationId}:${t.portId}`);await source.locator('..').getByRole('button',{name:'+',exact:true}).click();};
    await addEdge(0,0);await expect(panel.getByRole('alert')).toContainText('Invalid configuration');
    await addEdge(0,1);
    if(mode==='incompatible'){await expect(panel.getByRole('alert')).toContainText('Invalid configuration');expect(writes).toBe(0);return;}
    await panel.getByRole('button',{name:'Unlink Pump 0',exact:true}).click();await expect(panel.getByRole('alert')).toContainText('before removing this member');
    await addEdge(0,1);await expect(panel.getByRole('alert')).toContainText('Invalid configuration');
    if(mode!=='series') await addEdge(0,2);
    if(mode==='series'||mode==='mixed'||mode==='denied-history') await addEdge(1,2);
    const driver=panel.getByRole('combobox',{name:'Driver equipment'});await driver.selectOption('101');await panel.getByRole('combobox',{name:'Driven equipment'}).selectOption('102');await driver.locator('..').getByRole('button',{name:'+',exact:true}).click();
    await panel.getByRole('textbox',{name:'Reason',exact:true}).fill('Synthetic configuration');
    if(mode==='cancel'){await panel.getByRole('button',{name:'Cancel',exact:true}).click();await expect(edit).toBeVisible();expect(writes).toBe(0);return;}
    await panel.getByRole('button',{name:'Submit',exact:true}).click();
    if(mode==='stale'){const refresh=panel.getByRole('button',{name:'Refresh access and records',exact:true});await expect(refresh).toBeVisible();expect(writes).toBe(1);await refresh.click();await expect(panel.getByText(/Revision: 0/)).toBeVisible();await expect(edit).toBeEnabled();expect(writes).toBe(1);expect(reads).toBeGreaterThanOrEqual(2);return;}
    await expect(panel.getByText(/Revision: 1/)).toBeVisible();expect(writes).toBe(1);expect(reads).toBeGreaterThanOrEqual(2);
    await panel.getByRole('button',{name:'Revision history'}).click();if(mode==='denied-history'){await expect(panel.getByRole('alert')).toBeVisible();await expect(panel.getByText(/Revision: 1/)).toHaveCount(0);return;}await panel.getByRole('button',{name:/1 · 2026-12-26/}).click();await expect(panel.getByText(/Synthetic configuration/)).toBeVisible();await expect(edit).toHaveCount(0);
    await page.getByRole('link',{name:'Physical Diagram',exact:true}).click();
    const diagram=page.locator('.fac-physical-diagram');
    await expect(diagram).toContainText('Revision: 1');
    await expect(diagram.locator('[data-equipment-node]')).toHaveCount(3);
    await expect(diagram.locator('[data-edge-kind=hydraulic]')).toHaveCount(mode==='mixed'?3:2);
    await expect(diagram.locator('[data-edge-kind=mechanical]')).toHaveCount(1);
    await diagram.getByRole('button',{name:'Fit diagram'}).click();
  });
}


test('R2 inventory product count contract rejects duplicates and mismatched totals', async () => {
  const {decodeInventory}=await import('../src/processes/workspace/workspaceApi');
  const valid=counts(alpha,true);
  expect(decodeInventory(valid,alpha).productCounts).toEqual(valid.productCounts);
  expect(()=>decodeInventory({...valid,productCounts:[]},alpha)).toThrow();
  expect(()=>decodeInventory({...valid,productCounts:[...valid.productCounts,...valid.productCounts]},alpha)).toThrow();
  expect(()=>decodeInventory({...valid,productCounts:[{...valid.productCounts[0],pipelines:-1}]},alpha)).toThrow();
});

// R2: one admitted system, two member pipelines, one chart and one physical diagram.
for (const unequal of [false,true]) test('R2 combines member profiles and recorded facility connections without inferring continuity '+(unequal?'with unequal parallel lengths':'with a single tie'),async({page})=>{
  await r09Admission(page,()=>['topology.read','facility.read']);
  const ref={id:'1',code:'GAS',label:'Gas',active:true};
  const system={systemId:'10',version:'1',revisionBlocked:false,code:'ALPHA',
    nameEn:'Canonical Alpha',nameFr:'Alpha FR',nameAr:'ألفا',commissioningDate:null,retirementDate:null,
    productId:'1',product:ref,ownerOrganizationUnitId:'1',ownerOrganizationUnit:ref,
    pipelineSystemTypeId:'1',pipelineSystemType:ref,operationalStatusId:'1',operationalStatus:ref};
  await page.route('**'+api+'/topology/systems/10?*',route=>route.fulfill({json:system}));
  const second={assetId:'facility:32',code:'END32',label:'Second station',facilityTypeCode:'STATION',markerKind:'station'};
  const endpoint=(site:{assetId:string;code:string;label:string})=>({assetId:site.assetId,code:site.code,label:site.label,graphicalSymbolRef:null,localityLabel:null});
  const westRaw = resourceGeometry(alpha, westPipeline, [elevationSegment('1', 'Main reach', [[0, 10], [30, 40]])]);
  const west = { ...westRaw, elevationReference: 'MSL', segmentDetails: westRaw.segmentDetails.map(detail => ({
    ...detail, departureFacility: endpoint(second), arrivalFacility: endpoint(facility),
  })) };
  const eastRaw = resourceGeometry(alpha, eastPipeline, [
    { ...elevationSegment('2', 'Before station', [[0, 18], [5, 20]]), endChainageKm: 5 },
    { ...elevationSegment('3', 'After station', [[5, 20], [35, 30]]), startChainageKm: 5, endChainageKm: 35 },
  ]);
  const east = { ...eastRaw, elevationReference: 'MSL', segmentDetails: eastRaw.segmentDetails.map(detail => ({
    ...detail, departureFacility: unequal ? (detail.segmentId === '2' ? endpoint(second) : null) : (detail.segmentId === '3' ? endpoint(facility) : null),
    arrivalFacility: unequal && detail.segmentId === '3' ? endpoint(facility) : null,
  })) };
  let denied=false;
  const reads:string[]=[];
  await page.route('**'+api+'/network/pipelines?*',route=>{
    const params=new URL(route.request().url()).searchParams;
    expect(params.get('scopeId')).toBe(alpha);
    return route.fulfill({json:{...context(alpha),items:params.has('afterId')?[eastPipeline]:[westPipeline],nextAfterId:params.has('afterId')?null:westPipeline.pipelineId}});
  });
  await page.route('**'+workspaceNetwork+'/pipelines/*/geometry*',route=>{
    const id=new URL(route.request().url()).pathname.split('/').at(-2)!;reads.push(id);
    return denied&&id===eastPipeline.pipelineId?route.fulfill({status:403}):route.fulfill({json:id===westPipeline.pipelineId?west:east});
  });
  await page.route('**'+api+'/network/schematic?*',route=>{
    const source=graph(alpha);
    return route.fulfill({json:{...source,facilities:[...source.facilities,second],nodes:source.nodes.map(node=>node.nodeId==='22'?{...node,assetId:second.assetId}:node)}});
  });
  const peer=(id:string,code:string)=>({facilityId:id,code,name:code,version:'1',
    facilityType:{...ref,countryId:null,categoryId:null,categoryCode:null,categoryLabel:null,station:true,markerKind:'station',graphicalSymbolRef:null},
    assetStatus:{...ref,countryId:null,categoryId:null,categoryCode:null,categoryLabel:null,station:null,markerKind:null,graphicalSymbolRef:null},
    locationId:null,decommissioningDate:null,retirementDate:null});
  await page.route('**'+api+'/facilities/*/connections?*',route=>{
    const params=new URL(route.request().url()).searchParams;
    expect(params.get('companyId')).toBe('1');
    const id=new URL(route.request().url()).pathname.split('/').at(-2);
    return route.fulfill({json:responsePage([{connectionId:'51',version:'1',peer:id==='31'?peer('32','END32'):peer('31','STATION_31')}])});
  });
  const base='/network/pipeline-systems/pipeline-system%3A10';
  await signIn(page,base+'?view=elevation');
  const series=page.locator('.system-profile-series');
  await expect(series).toHaveCount(2);
  await expect(page.locator('.system-profiles.elevation-profile .pipeline-elevation-chart canvas')).toHaveCount(1);
  await expect(page.locator('.system-profiles .profile-counts')).toHaveCount(0);
  await expect(series.getByRole('button')).toHaveCount(0);
  await expect(series).toContainText([westPipeline.code,eastPipeline.code]);
  const station = page.locator('[data-system-profile-facility="facility:31"]');
  await expect(station.locator('.system-profile-facility-label')).toHaveText(facility.code);
  await expect(station.locator('.profile-facility-symbol')).toHaveCount(1);
  const stationMarkers = station.locator('[data-system-profile-attachment]');
  await expect(stationMarkers).toHaveCount(2);
  await expect(stationMarkers.first()).toHaveAttribute('data-chainage', unequal?'35':'30');
  await expect(stationMarkers.last()).toHaveAttribute('data-chainage', unequal?'35':'30');
  await expect(stationMarkers.first()).toHaveAttribute('data-recorded-pk', '30');
  await expect(stationMarkers.last()).toHaveAttribute('data-recorded-pk', unequal?'35':'5');
  await expect(page.locator('[data-pipeline-axis]')).toHaveCount(2);
  if(unequal){
    await expect(page.locator('[data-pipeline-axis="'+westPipeline.code+'"] [data-recorded-pk="30"]')).toHaveCount(1);
    await expect(page.locator('[data-pipeline-axis="'+eastPipeline.code+'"] [data-recorded-pk="35"]')).toHaveCount(1);
    await page.getByRole('checkbox',{name:'Measured distance'}).check();
    await expect(page.locator('[data-pipeline-axis]')).toHaveCount(0);
    await expect(stationMarkers.first()).toHaveAttribute('data-chainage','30');
    await expect(stationMarkers.last()).toHaveAttribute('data-chainage','35');
    await page.getByRole('checkbox',{name:'Measured distance'}).uncheck();
    await expect(stationMarkers.first()).toHaveAttribute('data-chainage','35');
  }
  await expect(stationMarkers.first()).toHaveAttribute('aria-label', new RegExp(westPipeline.code));
  await expect(stationMarkers.last()).toHaveAttribute('aria-label', new RegExp(eastPipeline.code));
  await expect(station.locator('.system-profile-attachment-label')).toContainText('km');
  await series.first().getByRole('checkbox').uncheck();
  await expect(stationMarkers).toHaveCount(1);
  await expect(page.locator('.system-profiles canvas')).toHaveCount(1);
  expect(new Set(reads)).toEqual(new Set([westPipeline.pipelineId,eastPipeline.pipelineId]));
  await page.locator('.asset-tabs').getByRole('link',{name:'Physical Diagram',exact:true}).click();
  const diagram=page.locator('.system-physical');
  await expect(diagram.locator('.physical-toolbar')).toHaveCount(1);
  await expect(diagram.locator('.physical-scroll > div > svg')).toHaveCount(1);
  await expect(diagram.locator('.physical-span')).toHaveCount(3);
  await expect(diagram.locator('[data-span="2"]')).toHaveAttribute('data-system-segment-start', unequal?'0.000000':'25.000000');
  await expect(diagram.locator('[data-system-facility="facility:31"]')).toHaveCount(1);
  await expect(diagram.locator('[data-system-facility-attachment="facility:31"][data-chainage="'+(unequal?'35.000000':'30.000000')+'"]')).toHaveCount(2);
  if(unequal){
    await expect(diagram.locator('[data-system-facility="facility:32"]')).toHaveCount(1);
    await expect(diagram.locator('[data-system-facility-attachment="facility:31"][data-recorded-pk="30"]')).toHaveCount(1);
    await expect(diagram.locator('[data-system-facility-attachment="facility:31"][data-recorded-pk="35"]')).toHaveCount(1);
    await expect(diagram.locator('[data-span="1"]')).toHaveAttribute('data-recorded-end','30');
    await expect(diagram.locator('[data-span="3"]')).toHaveAttribute('data-recorded-end','35');
  }
  await expect(diagram.getByRole('button',{name:'SEG_1',exact:true})).toBeVisible();
  await expect(diagram.getByRole('button',{name:'SEG_2',exact:true})).toBeVisible();
  await expect(diagram.locator('[data-facility-connection="51"]')).toHaveCount(1);
  await expect(diagram.locator('[data-shared-facility="facility:31"]')).toHaveCount(2);
  for (const link of await diagram.locator('[data-shared-facility="facility:31"]').all()) {
    await expect(link).toHaveAttribute('d', /^M[^LVH]+V[^LVH]+$/);
  }
  await expect(diagram.locator('[data-span="2"] > path')).toHaveAttribute('d', /^M[^LVH]+H[^LVH]+$/);
  await expect(diagram.locator('[data-span="2"] > path')).toHaveAttribute('fill', 'none');
  await diagram.getByRole('checkbox',{name:'Facilities',exact:true}).uncheck();
  await expect(diagram.locator('[data-facility-connection="51"]')).toHaveCount(0);
  await expect(diagram.locator('[data-system-facility="facility:31"]')).toHaveCount(0);
  await expect(diagram.locator('[data-system-facility-attachment="facility:31"]')).toHaveCount(0);
  await diagram.getByRole('checkbox',{name:'Facilities',exact:true}).check();
  await expect(diagram.locator('[data-facility-connection="51"]')).toHaveCount(1);
  denied=true;
  await page.locator('.asset-tabs').getByRole('link',{name:'Elevation profile',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('This data is unavailable to your account.');
  await expect(page.locator('.system-profiles canvas')).toHaveCount(0);
});

test('R2 system chainage resolves recorded shared departure ties without ordering or guessing',()=>{
  const endpoint={assetId:'facility:31',code:'STATION_31',label:'Shared station',graphicalSymbolRef:null,localityLabel:null};
  const mainRaw=resourceGeometry(alpha,westPipeline,[{...elevationSegment('1','Main',[[10,10],[40,20]]),startChainageKm:10,endChainageKm:40}]);
  const childRaw=resourceGeometry(alpha,eastPipeline,[elevationSegment('2','Branch',[[0,20],[30,30]])]);
  const main=decodeWorkspaceGeometry({...mainRaw,segmentDetails:mainRaw.segmentDetails.map(d=>({...d,arrivalFacility:endpoint}))},westPipeline.pipelineId);
  const child=decodeWorkspaceGeometry({...childRaw,segmentDetails:childRaw.segmentDetails.map(d=>({...d,departureFacility:endpoint}))},eastPipeline.pipelineId);
  expect(systemFacilityOffsets([child,main]).get(child.pipeline.pipelineId)).toBe(40000000n);
  expect(systemFacilityOffsets([main,child]).get(main.pipeline.pipelineId)).toBe(0n);
  // An unrelated route must not be placed at the end of the first route.
  const independent=decodeWorkspaceGeometry(childRaw,eastPipeline.pipelineId);
  expect(systemFacilityOffsets([main,independent]).get(independent.pipeline.pipelineId)).toBe(0n);
  expect(systemFacilityChainage([main, independent]).aligned.has(independent.pipeline.pipelineId)).toBe(false);

  const siblingRaw = resourceGeometry(alpha, westPipeline, [
    { ...elevationSegment('1', 'Parallel line', [[10, 25], [50, 35]]), startChainageKm: 10, endChainageKm: 50 },
  ]);
  const sibling = decodeWorkspaceGeometry({ ...siblingRaw, segmentDetails: siblingRaw.segmentDetails.map(detail => ({
    ...detail, departureFacility: endpoint,
  })) }, westPipeline.pipelineId);
  const siblingFrame = systemFacilityChainage([sibling, child]).aligned;
  expect(siblingFrame.get(sibling.pipeline.pipelineId)).toBe(-10000000n);
  expect(siblingFrame.get(child.pipeline.pipelineId)).toBe(0n);

  // Two shared endpoints are a cycle, not a reason to reset both routes to zero.
  const otherEnd = { ...endpoint, assetId: 'facility:99' };
  const parallelMain = decodeWorkspaceGeometry({ ...mainRaw, segmentDetails: mainRaw.segmentDetails.map(detail=>({
    ...detail, departureFacility: endpoint, arrivalFacility: otherEnd,
  })) }, westPipeline.pipelineId);
  const parallelChild = decodeWorkspaceGeometry({ ...childRaw, segmentDetails: childRaw.segmentDetails.map(detail=>({
    ...detail, departureFacility: endpoint, arrivalFacility: otherEnd,
  })) }, eastPipeline.pipelineId);
  const parallel = systemFacilityChainage([parallelMain, parallelChild]);
  expect(parallel.aligned.get(westPipeline.pipelineId)).toBe(-10000000n);
  expect(parallel.aligned.get(eastPipeline.pipelineId)).toBe(0n);
  expect(parallel.conflicts.size).toBe(0);
  const longer = { ...parallelChild, segmentDetails: parallelChild.segmentDetails.map(detail=>({...detail,endChainageKm:'35'})) };
  expect(systemFacilityChainage([parallelMain,longer]).conflicts.has(otherEnd.assetId)).toBe(true);
  const layout=systemFacilityLayout([parallelMain,longer]);
  const mainId=parallelMain.pipeline.pipelineId, childId=longer.pipeline.pipelineId;
  expect(layout.warped).toBe(true);
  expect(layout.conflicts.size).toBe(0);
  expect(layout.project(mainId,10000000n)).toBe(layout.project(childId,0n));
  expect(layout.project(mainId,40000000n)).toBe(layout.project(childId,35000000n));
  expect(layout.project(mainId,25000000n)).toBe(17500000n);
  expect(systemFacilityLayout([longer,parallelMain]).project(mainId,40000000n)).toBe(layout.project(mainId,40000000n));
  expect(longer.segmentDetails[0].endChainageKm).toBe('35');
  const reversed={...longer,segmentDetails:longer.segmentDetails.map(detail=>({...detail,departureFacility:otherEnd,arrivalFacility:endpoint}))};
  expect(systemFacilityLayout([parallelMain,reversed]).warped).toBe(false);
  expect(systemFacilityLayout([parallelMain,reversed]).conflicts.size).toBeGreaterThan(0);
  const repeated={...longer,segmentDetails:[...longer.segmentDetails,{...longer.segmentDetails[0],startChainageKm:'5',departureFacility:endpoint,arrivalFacility:null}]};
  expect(systemFacilityLayout([parallelMain,repeated]).warped).toBe(false);
  expect(systemFacilityLayout([parallelMain,repeated]).conflicts.size).toBeGreaterThan(0);



  const sameCode = { ...endpoint, assetId: 'facility:32' };
  const distinct = groupByFacility([endpoint, sameCode, endpoint], row => row.assetId);
  expect([...distinct.keys()]).toEqual(['facility:31', 'facility:32']);
  expect(distinct.get(endpoint.assetId)).toHaveLength(2);
});


test('W15-D rejects a foreign hydraulic endpoint and W15 candidate pagination rejects stale dates',async()=>{
  const cfg=await import('../src/modules/assets/facility/facilityPhysicalConfigurationApi');
  const c=await import('../src/modules/assets/facility/FacilityEquipmentCandidates');
  const members=[{installationId:'101',equipmentId:'201',ports:[{portId:'301',code:'OUT',direction:'OUTLET' as const,compatibilityKey:'GAS',required:true}]},{installationId:'102',equipmentId:'202',ports:[{portId:'302',code:'IN',direction:'INLET' as const,compatibilityKey:'GAS',required:true}]}];
  expect(()=>cfg.validateGraph({members,hydraulic:[{source:{installationId:'101',portId:'301'},target:{installationId:'999',portId:'302'}}],mechanical:[]})).toThrow();
  const path=new URL(c.candidatePath('1','31','2026-12-26','SN-001',1),'https://example.invalid');
  expect(path.searchParams.get('candidateFacilityId')).toBe('31');
  expect(path.searchParams.get('availableFrom')).toBe('2026-12-26');
  expect(path.searchParams.get('search')).toBe('SN-001');
  expect(path.searchParams.get('page')).toBe('1');
  const row={id:'201',code:'P1',name:'Pump',serialNumber:'SN-001',equipmentType:null,model:null,modelNumber:null,manufacturer:null,assetStatus:null,ownerOrganizationUnit:null,installationFacility:null,asOf:'2026-12-25'};
  const page={content:[row],page:0,size:25,totalElements:1,totalPages:1,first:true,last:true};
  expect(()=>c.candidatePage(page,'2026-12-26',0)).toThrow();
  expect(c.candidatePage(page,'2026-12-25',0).content[0].id).toBe('201');
});


// The system facility association register shares the actual coordinate layout.
for (const writable of [false, true]) test('system Facilities uses canonical coordinate register '+(writable?'with inline commands':'read only'), async ({page}) => {
  await page.setViewportSize({width:1520,height:900});
  await r09Admission(page,()=>['topology.read', ...(writable?['topology.manage']:[])]);
  const ref={id:'1',code:'GAS',label:'Gas',active:true};
  const system={systemId:'10',version:'1',revisionBlocked:false,code:'ALPHA',
    nameEn:'Canonical Alpha',nameFr:null,nameAr:null,commissioningDate:null,retirementDate:null,
    productId:'1',product:ref,ownerOrganizationUnitId:'1',ownerOrganizationUnit:ref,
    pipelineSystemTypeId:'1',pipelineSystemType:ref,operationalStatusId:'1',operationalStatus:ref};
  const stamp={systemId:'10',version:'1',revisionBlocked:false};
  const first={...stamp,associationId:'51',facilityId:'31',facility:{id:'31',code:'STATION_31',label:'Alpha station',active:true}};
  const second={...stamp,associationId:'52',facilityId:'32',facility:{id:'32',code:'STATION_32',label:'Beta station',active:true}};
  let writes=0;
  const cursors:string[]=[];
  await page.route('**'+api+'/topology/systems/10?*',route=>route.fulfill({json:system}));
  await page.route('**'+api+'/topology/systems/10/facilities**',route=>{
    const url=new URL(route.request().url());
    expect(url.searchParams.get('companyId')).toBe('1');
    if(route.request().method()!=='GET'){writes++;return route.fulfill({status:400});}
    const cursor=url.searchParams.get('afterId')??'0'; cursors.push(cursor);
    return route.fulfill({json:{...stamp,items:cursor==='0'?[first]:[second],nextAfterId:cursor==='0'?'51':null}});
  });
  await page.route('**'+api+'/topology/lookups/facilities?*',route=>route.fulfill({json:responsePage([second.facility])}));
  await signIn(page,'/network/pipeline-systems/pipeline-system%3A10?view=facilities');
  const panel=page.locator('.system-facility-workspace.segment-coordinates');
  const register=panel.locator('.coordinate-inline-register');
  const header=register.locator('.coordinate-inline-heading');
  const pager=register.locator('.segment-position');
  const prev=pager.locator('button').first(), next=pager.locator('button').last();
  const row=register.locator('[data-record="51"] > .coordinate-inline-row');
  await expect(header).toBeVisible();
  await expect(header.locator('span').nth(0)).toHaveText('Code');
  await expect(header.locator('span').nth(1)).toHaveText('Name');
  await expect(row.getByRole('link',{name:'STATION_31'})).toHaveAttribute('href','/network/assets/facility%3A31');
  await expect(row.locator('[data-value="facilityId"]')).toHaveText('Alpha station');
  await expect(panel).toHaveCSS('border-style','solid');
  expect(await panel.evaluate(el=>parseFloat(getComputedStyle(el).paddingInlineStart))).toBeGreaterThan(0);
  await expect(row).toHaveCSS('display','grid');
  await expect(row).toHaveCSS('grid-template-columns',await header.evaluate(el=>getComputedStyle(el).gridTemplateColumns));
  await expect(prev).toBeDisabled();
  await expect(next).toBeEnabled();
  await next.click();
  await expect(register.locator('[data-record="52"]')).toBeVisible();
  await expect(pager.locator('bdi')).toHaveText('2');
  await expect(next).toBeDisabled();
  await prev.click();
  await expect(row).toBeVisible();
  expect(cursors).toEqual(['0','51','0']);
  if(writable){
    await register.locator('button[data-action="create"]').click();
    const form=register.locator('.pipeline-inline-editor');
    const fieldset=form.locator('.coordinate-inline-edit-fields');
    await expect(form.getByRole('combobox')).toBeVisible();
    await expect(fieldset).toHaveCSS('display','grid');
    // A fieldset's anonymous grid content box serializes grid tracks differently
    // from a normal div. Measure the actual column boxes instead.
    const bounds = async (selector:string) => panel.locator(selector).evaluate(el=>{
      const {left,right}=el.getBoundingClientRect();
      return {left,right};
    });
    const editorColumns = [
      '.coordinate-inline-edit-fields [data-value="code"]',
      '.coordinate-inline-edit-fields [data-value="facilityId"]',
      '.coordinate-inline-edit-fields > .coordinate-inline-reason',
      '.coordinate-inline-edit-fields > .pipeline-inline-actions',
    ];
    for (const [i,selector] of editorColumns.entries()) {
      const expected=await bounds('.coordinate-inline-heading > span:nth-child('+(i+1)+')');
      const actual=await bounds(selector);
      expect(Math.abs(actual.left-expected.left), 'column '+(i+1)+' left').toBeLessThan(2);
      expect(Math.abs(actual.right-expected.right), 'column '+(i+1)+' right').toBeLessThan(2);
    }
    await expect(form.getByRole('combobox')).toHaveCSS('border-top-width','0px');
    await expect(form.locator('input[name="reason"]')).toBeVisible();
    await expect(next).toBeDisabled();
    await form.getByRole('button',{name:'Cancel',exact:true}).click();
    await expect(form).toHaveCount(0);
    await row.locator('button[data-action="unlink"]').click();
    await expect(form.locator('input[name="reason"]')).toBeVisible();
    await expect(form.getByRole('combobox')).toHaveCount(0);
    await form.getByRole('button',{name:'Cancel',exact:true}).click();
    await expect(row).toBeVisible();
  } else {
    await expect(register.locator('button[data-action]')).toHaveCount(0);
  }
  await page.setViewportSize({width:480,height:850});
  expect(await register.evaluate(el=>el.scrollWidth>el.clientWidth && getComputedStyle(el).overflowX==='auto')).toBe(true);
  expect(writes).toBe(0);
});
