import { describe, expect, it } from 'vitest';
import {
  computeScenarioIsNew,
  extractScenarioIdsFromSource,
} from '../../scripts/generate-visual-gallery.mjs';

describe('generate-visual-gallery scenario diff helpers', () => {
  it('extracts string VisualScenario IDs while ignoring numeric FlowMeta IDs', () => {
    const sample = `
export const FLOW_1_META: FlowMeta = {
  id: 1,
  slug: 'entry-home',
  title: 'Entry, Home & New Trip',
};

export const FLOW_1_SCENARIOS: VisualScenario[] = [
  {
    id: 'E03',
    flow: 1,
    title: 'Landing (guest mode ON)',
  },
  {
    id: "H01",
    flow: 1,
    title: 'Home dashboard',
  },
  {
    id: 'M05',
    flow: 2,
    title: 'Compare options',
  },
];
`;
    const ids = extractScenarioIdsFromSource(sample);
    expect([...ids].sort()).toEqual(['E03', 'H01', 'M05']);
  });

  it('marks scenarios missing from baseIds as new and fails safe when baseIds is null', () => {
    const baseIds = new Set(['I05', 'X01', 'B01']);
    expect(computeScenarioIsNew('E03', baseIds)).toBe(true);
    expect(computeScenarioIsNew('X01', baseIds)).toBe(false);
    expect(computeScenarioIsNew('E03', null)).toBe(false);
  });
});
