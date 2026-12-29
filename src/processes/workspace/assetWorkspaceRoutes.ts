import { registerId } from '../../shared/presentation/registerPage';

export type AssetRegisterKind = 'systems' | 'pipelines' | 'facilities' | 'equipment';
const registers: Record<AssetRegisterKind, string> = {
  systems: '/network/pipeline-systems', pipelines: '/network/pipelines', facilities: '/network/facilities', equipment: '/network/equipment',
};
export function assetWorkspaceRoute(kind: AssetRegisterKind, id: string) {
  const key = registerId(id);
  // Existing operational pipeline route takes the bare decimal ID.
  return kind === 'facilities' ? '/network/assets/' + encodeURIComponent('facility:' + key) :
    registers[kind] + '/' + encodeURIComponent(kind === 'systems' ? 'pipeline-system:' + key : key);
}
export function registerReturn(state: unknown, kind: AssetRegisterKind) {
  if (!state || typeof state !== 'object' || !('registerOrigin' in state) || typeof state.registerOrigin !== 'string') return undefined;
  const origin = state.registerOrigin;
  const base = registers[kind];
  return (origin === base || origin.startsWith(base + '?')) && !origin.includes('\\') && !origin.includes('#') ? origin : undefined;
}
export function assetCreationRoute(kind: AssetRegisterKind) {
  return registers[kind] + '/new';
}
export function assetRegisterRoute(kind: AssetRegisterKind) { return registers[kind]; }
