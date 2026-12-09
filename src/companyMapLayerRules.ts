import type { Message, Translate } from './i18n';

export type LayerNamespace = 'product' | 'pipeline' | 'facility';
export type LayerChoice = { namespace: LayerNamespace; code: string | null; key: string };
export type PipelineClassification = { pipelineTypeCode: string | null; productCode: string | null };
export type FacilityClassification = { facilityTypeCode: string | null; productCodes: string[] };

const products = new Map<string, { color: string; label: Message }>([
  ['GN', { color: '#FF0000', label: 'naturalGas' }],
  ['PB', { color: '#008000', label: 'mapCrudeOil' }],
  ['COND', { color: '#FFA500', label: 'mapCondensate' }],
  ['GPL', { color: '#0000FF', label: 'mapLpg' }],
]);
const neutral = '#808080';
const terminalTypes = new Set(['ONET', 'OFET', 'DT', 'TT', 'PT', 'ST']);
const stationTypes = new Set(['RS', 'CLS', 'MS', 'DS', 'IS', 'SS', 'COS', 'SZS', 'PGS']);

export function productColor(code: string | null): string {
  return code === null ? neutral : products.get(code)?.color ?? neutral;
}
export function pipelineWidth(code: string | null): number {
  return code === 'LIQUID_TRANSMISSION' ? 5 : 3;
}
export function facilitySymbol(code: string | null) {
  if (code === 'CS') return { kind: 'compressor', glyph: 'C' };
  if (code === 'PS') return { kind: 'pump', glyph: 'P' };
  if (code !== null && terminalTypes.has(code)) return { kind: 'terminal', glyph: 'T' };
  if (code !== null && stationTypes.has(code)) return { kind: 'station', glyph: 'S' };
  return { kind: 'other', glyph: '◆' };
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
  } else {
    if (code === 'CS') return t('mapCompressionStation') + ' (' + code + ')';
    if (code === 'PS') return t('mapPumpingStation') + ' (' + code + ')';
    if (terminalTypes.has(code)) return t('terminal') + ' (' + code + ')';
    if (stationTypes.has(code)) return t('station') + ' (' + code + ')';
  }
  return code;
}
export function layerKey(namespace: LayerNamespace, code: string | null): string {
  return JSON.stringify([namespace, code]);
}
function facilityProducts(codes: readonly string[]): readonly (string | null)[] {
  return codes.length ? codes : [null];
}
export function layerChoices(pipelines: readonly PipelineClassification[], facilities: readonly FacilityClassification[]) {
  const choices = new Map<string, LayerChoice>();
  function add(namespace: LayerNamespace, code: string | null) {
    const key = layerKey(namespace, code);
    choices.set(key, { namespace, code, key });
  }
  for (const row of pipelines) {
    add('product', row.productCode);
    add('pipeline', row.pipelineTypeCode);
  }
  for (const row of facilities) {
    for (const code of facilityProducts(row.productCodes)) add('product', code);
    add('facility', row.facilityTypeCode);
  }
  const order: LayerNamespace[] = ['product', 'pipeline', 'facility'];
  return [...choices.values()].sort((a, b) =>
    order.indexOf(a.namespace) - order.indexOf(b.namespace) ||
    (a.code === b.code ? 0 : a.code === null ? 1 : b.code === null ? -1 : a.code < b.code ? -1 : 1));
}
export function pipelineVisible(row: PipelineClassification, excluded: ReadonlySet<string>): boolean {
  return !excluded.has(layerKey('product', row.productCode)) && !excluded.has(layerKey('pipeline', row.pipelineTypeCode));
}
export function facilityVisible(row: FacilityClassification, excluded: ReadonlySet<string>): boolean {
  return !excluded.has(layerKey('facility', row.facilityTypeCode)) &&
    facilityProducts(row.productCodes).some(code => !excluded.has(layerKey('product', code)));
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
export type MapToolbarPanel = 'layers' | 'basemap' | 'search';
export const statusPatterns = [
  { key: 'solid', dash: undefined, codes: ['IN_SERVICE'] },
  { key: 'long', dash: [6, 2], codes: ['REDUCED'] },
  { key: 'short', dash: [2, 2], codes: ['MAINTENANCE', 'TESTING'] },
  { key: 'dot', dash: [0.25, 1.75], codes: ['STOPPED', 'SHUTDOWN', 'OUT_OF_SERVICE'] },
  { key: 'dashdot', dash: [4, 2, 0.25, 2], codes: ['EMERGENCY'] },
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
