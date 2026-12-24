import type { Page } from '@playwright/test';

export type ScenarioNodeKind = 'start' | 'screen' | 'modal' | 'state' | 'error';

export interface FlowMeta {
  id: number;
  slug: string;
  title: string;
  summary: string;
  entryLabel?: string;
}

export interface ScenarioTransition {
  to: string;
  label?: string;
  kind?: 'primary' | 'branch' | 'error';
}

export interface VisualScenario {
  id: string;
  flow: number;
  flowTitle: string;
  title: string;
  shortLabel?: string;
  summary?: string;
  nodeKind?: ScenarioNodeKind;
  next?: ScenarioTransition[];
  phase: 'P1' | 'P2' | 'P3';
  smoke?: boolean;
  componentFile: string;
  routeHint: string;
  captureMode: 'fullPage' | 'viewport';
  tallModal?: boolean;
  run: (page: Page) => Promise<void>;
}
