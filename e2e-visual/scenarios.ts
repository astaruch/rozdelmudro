import { FLOW_1_META, FLOW_1_SCENARIOS } from './flows/flow1EntryHome';
import { FLOW_2_META, FLOW_2_SCENARIOS } from './flows/flow2Invite';
import { FLOW_3_META, FLOW_3_SCENARIOS } from './flows/flow3ExpensesFeed';
import { FLOW_4_META, FLOW_4_SCENARIOS } from './flows/flow4ExpenseForm';
import { FLOW_5_META, FLOW_5_SCENARIOS } from './flows/flow5BalancesPayments';
import { FLOW_6_META, FLOW_6_SCENARIOS } from './flows/flow6Stats';
import { FLOW_7_META, FLOW_7_SCENARIOS } from './flows/flow7TripGroup';
import { FLOW_8_META, FLOW_8_SCENARIOS } from './flows/flow8SyncConflicts';
import { FLOW_9_META, FLOW_9_SCENARIOS } from './flows/flow9AccountSettings';
import { FLOW_10_META, FLOW_10_SCENARIOS } from './flows/flow10AdminConsole';
import { FLOW_11_META, FLOW_11_SCENARIOS } from './flows/flow11BannersPwaInbox';
import type { FlowMeta, VisualScenario } from './types';

export type { FlowMeta, VisualScenario };

/**
 * Single source of truth for Flow headers, summaries, and auto-generated
 * inline-SVG flowcharts in the Visual Review Workbench.
 */
export const VISUAL_FLOWS: FlowMeta[] = [
  FLOW_1_META,
  FLOW_2_META,
  FLOW_3_META,
  FLOW_4_META,
  FLOW_5_META,
  FLOW_6_META,
  FLOW_7_META,
  FLOW_8_META,
  FLOW_9_META,
  FLOW_10_META,
  FLOW_11_META,
];

/**
 * Ordered visual scenario registry (iPhone 15 · Light).
 * Covers Flows 1-11 (76 total).
 */
export const VISUAL_SCENARIOS: VisualScenario[] = [
  ...FLOW_1_SCENARIOS,
  ...FLOW_2_SCENARIOS,
  ...FLOW_3_SCENARIOS,
  ...FLOW_4_SCENARIOS,
  ...FLOW_5_SCENARIOS,
  ...FLOW_6_SCENARIOS,
  ...FLOW_7_SCENARIOS,
  ...FLOW_8_SCENARIOS,
  ...FLOW_9_SCENARIOS,
  ...FLOW_10_SCENARIOS,
  ...FLOW_11_SCENARIOS,
];
