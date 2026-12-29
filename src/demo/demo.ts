import type { Message } from '../shared/i18n/i18n';

export const demoOperator: { username: string; password: string; initials: string; picture?: string } = {
  username: 'operator',
  password: 'hyflo-demo',
  initials: 'DO',
};

export interface Asset {
  id: string;
  name: string;
  kind: 'terminal' | 'station' | 'junction';
  direction?: 'inlet' | 'outlet';
  revision: string;
}

interface Observation {
  assetId: string;
  metric: 'pressure' | 'flow' | 'temperature';
  value: number;
  unit: string;
  time: string;
}

type TransportedProduct = 'crudeOil' | 'naturalGas' | 'lpg';

interface Assignment {
  id: string;
  assignee: string;
}

export function assignedToDemoOperator<T extends Assignment>(items: readonly T[]) {
  return items.filter(({ assignee }) => assignee === demoOperator.username);
}

export const demoReportingDate = '2026-11-28';

export interface DemoScope {
  id: string;
  name: string;
  product: 'naturalGas' | 'liquid';
  assets: readonly Asset[];
  observations: readonly Observation[];
  pipelineSystems: readonly { id: string; pipelineIds: readonly string[] }[];
  volumes: readonly { product: TransportedProduct; amount: number; unit: 'm³' | 'Sm³' }[];
  alarms: readonly Assignment[];
  tasks: readonly (Assignment & { label: Message; status: 'open' | 'planned'; to: string })[];
}

export const scopes: readonly DemoScope[] = [
  {
    id: 'north',
    name: 'North Corridor',
    product: 'naturalGas',
    assets: [
      { id: 'N-T01', name: 'North Intake', kind: 'terminal', direction: 'inlet', revision: 'R03' },
      { id: 'N-S02', name: 'Cedar Station', kind: 'station', revision: 'R02' },
      { id: 'N-J03', name: 'Hill Junction', kind: 'junction', revision: 'R01' },
      { id: 'N-T04', name: 'Coastal Terminal', kind: 'terminal', direction: 'outlet', revision: 'R04' },
    ],
    observations: [
      { assetId: 'N-T01', metric: 'pressure', value: 62.4, unit: 'bar', time: '08:40' },
      { assetId: 'N-S02', metric: 'flow', value: 1840, unit: 'm³/h', time: '08:38' },
      { assetId: 'N-T04', metric: 'temperature', value: 18.2, unit: '°C', time: '08:35' },
    ],
    pipelineSystems: [{ id: 'N-SYS01', pipelineIds: ['N-P01', 'N-P02'] }],
    volumes: [{ product: 'naturalGas', amount: 1_284_000, unit: 'Sm³' }],
    alarms: [{ id: 'N-A01', assignee: 'operator' }, { id: 'N-A02', assignee: 'supervisor' }],
    tasks: [
      { id: 'N-W01', assignee: 'operator', label: 'reviewReadings', status: 'open', to: '/operations' },
      { id: 'N-W02', assignee: 'operator', label: 'verifyRegister', status: 'open', to: '/engineering' },
      { id: 'N-W03', assignee: 'supervisor', label: 'reviewReadings', status: 'open', to: '/operations' },
    ],
  },
  {
    id: 'south',
    name: 'South Corridor',
    product: 'liquid',
    assets: [
      { id: 'S-T01', name: 'South Intake', kind: 'terminal', direction: 'inlet', revision: 'R02' },
      { id: 'S-S02', name: 'Valley Station', kind: 'station', revision: 'R01' },
      { id: 'S-T03', name: 'Inland Terminal', kind: 'terminal', direction: 'outlet', revision: 'R02' },
    ],
    observations: [
      { assetId: 'S-S02', metric: 'pressure', value: 38.6, unit: 'bar', time: '08:32' },
      { assetId: 'S-T03', metric: 'flow', value: 365, unit: 'm³/h', time: '08:28' },
    ],
    pipelineSystems: [
      { id: 'S-SYS01', pipelineIds: ['S-P01'] },
      { id: 'S-SYS02', pipelineIds: ['S-P02'] },
    ],
    volumes: [
      { product: 'crudeOil', amount: 8_760, unit: 'm³' },
      { product: 'lpg', amount: 1_420, unit: 'm³' },
    ],
    alarms: [{ id: 'S-A01', assignee: 'supervisor' }],
    tasks: [{ id: 'S-W01', assignee: 'operator', label: 'verifyRegister', status: 'planned', to: '/engineering' }],
  },
];

/** Synthetic demonstration only; never used by API mode. */
export const demoEquipment = [{id:'DEMO-EQ-01',code:'DEMO-EQ-01',name:'Demo pump',facilityId:'N-S02'}] as const;
