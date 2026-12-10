import type { Activity } from '../types';

export const ACTIVITY_LABEL: Record<Activity, string> = {
  walking: 'Walking',
  running: 'Running',
  cycling: 'Cycling',
  driving: 'Driving',
  transit: 'Public transit',
  boat: 'Boat & ferry',
  flying: 'Flights',
  other: 'Other / unknown',
};

export type Theme = 'light' | 'dark';

export const ACTIVITY_COLOR: Record<Theme, Record<Activity, string>> = {
  light: {
    walking: '#16a34a',
    running: '#65a30d',
    cycling: '#0d9488',
    driving: '#2563eb',
    transit: '#ea580c',
    boat: '#0891b2',
    flying: '#db2777',
    other: '#64748b',
  },
  dark: {
    walking: '#4ade80',
    running: '#a3e635',
    cycling: '#2dd4bf',
    driving: '#60a5fa',
    transit: '#fb923c',
    boat: '#22d3ee',
    flying: '#f472b6',
    other: '#94a3b8',
  },
};

export const ACCENT: Record<Theme, string> = { light: '#7c3aed', dark: '#a78bfa' };
export const HOME_COLOR: Record<Theme, string> = { light: '#d97706', dark: '#fbbf24' };
export const WORK_COLOR: Record<Theme, string> = { light: '#0f766e', dark: '#5eead4' };
