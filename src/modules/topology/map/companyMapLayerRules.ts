import type { Message, Translate } from '../../../shared/i18n/i18n';
import { referenceKey, type SymbolReference } from '../../../features/facility-symbols/facilitySymbols';

export type LayerNamespace = 'product' | 'pipeline' | 'facility';
export type LayerChoice = { namespace: LayerNamespace; code: string | null; key: string; facility?: FacilityClassification };
export type PipelineClassification = { pipelineTypeCode: string | null; productCode: string | null };
export type FacilityClassification = { facilityTypeCode: string | null; productCodes: string[];
  facilityTypeLabel: string; facilityCategory: { code: string; label: string } | null; station: boolean; terminal: boolean; markerKind: string; graphicalSymbolRef?: SymbolReference };
export type GeographicPoint = { pointId: string; kind: 'CITY' | 'INTEREST_ZONE'; label: string;
  location: { latitudeDeg: number; longitudeDeg: number }; priority: number };
export type GeographicLayers = { cities: boolean; zones: boolean };
export const defaultGeographicLayers: GeographicLayers = { cities: true, zones: true };

const products = new Map<string, { color: string; label: Message }>([
  ['GN', { color: '#FF0000', label: 'naturalGas' }],
  ['PB', { color: '#008000', label: 'mapCrudeOil' }],
  ['COND', { color: '#FFA500', label: 'mapCondensate' }],
  ['GPL', { color: '#0000FF', label: 'mapLpg' }],
]);
const neutral = '#808080';

export function productColor(code: string | null): string {
  return code === null ? neutral : products.get(code)?.color ?? neutral;
}
export function pipelineWidth(_code: string | null): number {
  return 2;
}
export function facilitySymbol(kind: string | null) {
  switch (kind) {
    case 'compressor': return { kind, glyph: 'C' };
    case 'pump': return { kind, glyph: 'P' };
    case 'station': return { kind, glyph: 'S' };
    case 'terminal': return { kind, glyph: 'T' };
    default: return { kind: 'other', glyph: '◆' };
  }
}
export function productLabel(code: string | null, t: Translate): string {
  if (code === null) return t('mapUnclassified');
  const known = products.get(code);
  return known ? t(known.label) + ' (' + code + ')' : code;
}
export function typeLabel(namespace: 'pipeline' | 'facility', code: string | null, t: Translate): string {
  if (code === null) return t('mapUnclassified');
  if (namespace === 'pipeline') {
    if (code === 'GAS_TRANSMISSION') return t('mapGasTransmission') + ' (' + code + ')';
    if (code === 'LIQUID_TRANSMISSION') return t('mapLiquidTransmission') + ' (' + code + ')';
  }
  return code;
}
export function layerKey(namespace: LayerNamespace, code: string | null): string {
  return JSON.stringify([namespace, code]);
}
function facilityKey(row: FacilityClassification) {
  return JSON.stringify(['facility', row.facilityCategory?.code ?? null, row.facilityTypeCode]);
}

export function facilityGroups(choices: readonly LayerChoice[]) {
  const groups = new Map<string | null, { code: string | null; label: string; children: LayerChoice[] }>();
  for (const choice of choices) {
    if (!choice.facility) continue;
    const category = choice.facility.facilityCategory;
    const code = category?.code ?? null;
    let group = groups.get(code);
    if (!group) {
      group = { code, label: category?.label ?? '', children: [] };
      groups.set(code, group);
    }
    group.children.push(choice);
  }
  return [...groups.values()].sort((a, b) =>
    a.code === b.code ? 0 : a.code === null ? 1 : b.code === null ? -1 : a.code.localeCompare(b.code));
}

function facilityProducts(codes: readonly string[]): readonly (string | null)[] {
  return codes.length ? codes : [null];
}
export function layerChoices(pipelines: readonly PipelineClassification[], facilities: readonly FacilityClassification[]) {
  const choices = new Map<string, LayerChoice>();
  function add(namespace: LayerNamespace, code: string | null, facility?: FacilityClassification) {
    const key = facility ? facilityKey(facility) : layerKey(namespace, code);
    const previous = choices.get(key)?.facility;
    if (facility && previous && referenceKey(previous.graphicalSymbolRef) !== referenceKey(facility.graphicalSymbolRef)) {
      facility = { ...facility, graphicalSymbolRef: undefined };
    }
    choices.set(key, { namespace, code, key, facility });
  }
  for (const row of pipelines) {
    add('product', row.productCode);
    add('pipeline', row.pipelineTypeCode);
  }
  for (const row of facilities) {
    for (const code of facilityProducts(row.productCodes)) add('product', code);
    add('facility', row.facilityTypeCode, row);
  }
  const order: LayerNamespace[] = ['product', 'pipeline', 'facility'];
  return [...choices.values()].sort((a, b) =>
    order.indexOf(a.namespace) - order.indexOf(b.namespace) ||
    (a.code === b.code ? 0 : a.code === null ? 1 : b.code === null ? -1 : a.code < b.code ? -1 : 1));
}
export function facilityTypeLabel(row: FacilityClassification) {
  return row.facilityTypeLabel + (row.facilityTypeCode ? ' (' + row.facilityTypeCode + ')' : '');
}
export function pipelineVisible(row: PipelineClassification, excluded: ReadonlySet<string>): boolean {
  return !excluded.has(layerKey('product', row.productCode)) && !excluded.has(layerKey('pipeline', row.pipelineTypeCode));
}
export function facilityVisible(row: FacilityClassification, excluded: ReadonlySet<string>): boolean {
  return !excluded.has(facilityKey(row)) &&
    facilityProducts(row.productCodes).some(code => !excluded.has(layerKey('product', code)));
}
// Band 1 takes precedence over independent station and terminal roles.
export type IndustrialBand = 1 | 2 | 3;
export function industrialBand(zoom: number): IndustrialBand {
  return zoom < 6 ? 1 : zoom < 9 ? 2 : 3;
}
// Only exact catalog codes can opt into a higher minimum. Unknown lines stay visible.
const pipelineBands: ReadonlyMap<string, IndustrialBand> = new Map([
  ['GAS_TRANSMISSION', 1], ['LIQUID_TRANSMISSION', 1],
]);
export function pipelineZoomVisible(code: string | null, band: IndustrialBand, policy = pipelineBands): boolean {
  return code === null || (policy.get(code) ?? 1) <= band;
}
export function facilityMinimumBand(row: FacilityClassification): IndustrialBand {
  if (row.facilityCategory?.code === 'PRODUCTION' || row.facilityCategory?.code === 'TRANSFORMATION') return 1;
  return row.station || row.terminal ? 2 : 3;
}
export function facilityZoomVisible(row: FacilityClassification, band: IndustrialBand): boolean {
  return facilityMinimumBand(row) <= band;
}
export type PlaceVisibility = { capital?: boolean; rank?: number; verifiedWilayaSeat?: boolean; landmark?: boolean;
  point?: Pick<GeographicPoint, 'kind' | 'priority'> };
export function placeMinimumZoom(place: PlaceVisibility): number {
  if (place.capital) return 0;
  if (place.point?.kind === 'INTEREST_ZONE') return place.landmark || place.point.priority >= 75 ? 6 : 10;
  if (place.landmark) return 6;
  if (place.rank !== undefined && place.rank <= 3) return 4;
  if (place.verifiedWilayaSeat === true) return 5;
  return 8;
}
export function facilityProductLabels(row: FacilityClassification, t: Translate): string {
  return facilityProducts(row.productCodes).map(code => productLabel(code, t)).join(' · ');
}
export function facilityProductBorder(codes: readonly string[]): string {
  const colors = facilityProducts(codes).map(productColor);
  if (colors.length === 1) return colors[0];
  return 'conic-gradient(' + colors.map((color, index) =>
    color + ' ' + (100 * index / colors.length) + '% ' + (100 * (index + 1) / colors.length) + '%').join(', ') + ')';
}

// The recorded status is a presentation input, not live telemetry or authorization.
export type MapToolbarPanel = 'filters' | 'legend' | 'basemap' | 'search';

// Existing geographic presentation, shared by the renderer and the read-only key.
export function geographicSymbol(capital: boolean, kind?: GeographicPoint['kind']) {
  return capital ? '★' : kind === 'INTEREST_ZONE' ? '◆' : '●';
}
export const statusPatterns = [
  { key: 'solid', dash: undefined, codes: ['IN_SERVICE'] },
  { key: 'long', dash: [6, 2], codes: ['REDUCED'] },
  // Leave a positive transparent gap after round caps and antialiasing.
  { key: 'short', dash: [2, 3], codes: ['MAINTENANCE', 'TESTING'] },
  { key: 'dot', dash: [0.25, 3.25], codes: ['STOPPED', 'SHUTDOWN', 'OUT_OF_SERVICE'] },
  { key: 'dashdot', dash: [4, 3, 0.25, 3], codes: ['EMERGENCY'] },
  { key: 'fallback', dash: [1, 3], codes: [] },
] as const;
const statusNames = new Map<string, Message>([
  ['IN_SERVICE', 'mapStatusInService'], ['REDUCED', 'mapStatusReduced'],
  ['MAINTENANCE', 'mapStatusMaintenance'], ['TESTING', 'mapStatusTesting'],
  ['STOPPED', 'mapStatusStopped'], ['SHUTDOWN', 'mapStatusShutdown'],
  ['OUT_OF_SERVICE', 'mapStatusOutOfService'], ['EMERGENCY', 'mapStatusEmergency'],
]);
export function statusPattern(code: string | null | undefined) {
  return statusPatterns.find(pattern => pattern.codes.some(value => value === code))?.key ?? 'fallback';
}
export function statusLabel(code: string | null | undefined, t: Translate) {
  if (!code) return t('mapStatusUnknown');
  const label = statusNames.get(code);
  return label ? t(label) + ' (' + code + ')' : code;
}
