import type { Message } from './i18n';

export const demoOperator: { username: string; password: string; initials: string; picture?: string } = {
  username: 'operator',
  password: 'hyflo-demo',
  initials: 'DO',
};

export interface Asset {
  id: string;
  name: string;
  kind: 'terminal' | 'station' | 'junction';
  revision: string;
}

interface Observation {
  assetId: string;
  metric: 'pressure' | 'flow' | 'temperature';
  value: number;
  unit: string;
  time: string;
}

export interface DemoScope {
  id: string;
  name: string;
  product: 'naturalGas' | 'liquid';
  assets: readonly Asset[];
  observations: readonly Observation[];
  tasks: readonly { label: Message; status: 'open' | 'planned'; to: string }[];
}

export const scopes: readonly DemoScope[] = [
  {
    id: 'north',
    name: 'North Corridor',
    product: 'naturalGas',
    assets: [
      { id: 'N-T01', name: 'North Intake', kind: 'terminal', revision: 'R03' },
      { id: 'N-S02', name: 'Cedar Station', kind: 'station', revision: 'R02' },
      { id: 'N-J03', name: 'Hill Junction', kind: 'junction', revision: 'R01' },
      { id: 'N-T04', name: 'Coastal Terminal', kind: 'terminal', revision: 'R04' },
    ],
    observations: [
      { assetId: 'N-T01', metric: 'pressure', value: 62.4, unit: 'bar', time: '08:40' },
      { assetId: 'N-S02', metric: 'flow', value: 1840, unit: 'm³/h', time: '08:38' },
      { assetId: 'N-T04', metric: 'temperature', value: 18.2, unit: '°C', time: '08:35' },
    ],
    tasks: [
      { label: 'reviewReadings', status: 'open', to: '/operations' },
      { label: 'verifyRegister', status: 'open', to: '/engineering' },
    ],
  },
  {
    id: 'south',
    name: 'South Corridor',
    product: 'liquid',
    assets: [
      { id: 'S-T01', name: 'South Intake', kind: 'terminal', revision: 'R02' },
      { id: 'S-S02', name: 'Valley Station', kind: 'station', revision: 'R01' },
      { id: 'S-T03', name: 'Inland Terminal', kind: 'terminal', revision: 'R02' },
    ],
    observations: [
      { assetId: 'S-S02', metric: 'pressure', value: 38.6, unit: 'bar', time: '08:32' },
      { assetId: 'S-T03', metric: 'flow', value: 365, unit: 'm³/h', time: '08:28' },
    ],
    tasks: [
      { label: 'verifyRegister', status: 'planned', to: '/engineering' },
    ],
  },
];
