import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';

export interface ScenarioCoverageMeta {
  id: string;
  flow: number;
  flowTitle: string;
  title: string;
  componentFile: string;
}

export interface JsCoverageEntrySlim {
  url: string;
  functions: Array<{
    functionName: string;
    ranges: Array<{
      startOffset: number;
      endOffset: number;
      count: number;
    }>;
    isBlockCoverage: boolean;
  }>;
}

function getCoverageRawDir(): string {
  const custom = process.env.VISUAL_COVERAGE_RAW_DIR;
  if (custom && custom.trim()) {
    return resolve(process.cwd(), custom.trim());
  }
  return resolve(process.cwd(), 'coverage-visual', '.raw');
}

/**
 * Walks the live React 19 Fiber tree starting from `root.__reactContainer$*.stateNode.current`
 * (never the stale container fiber itself) and returns the sorted unique names of all
 * function/class/memo/forwardRef components that own at least one visible DOM element or
 * non-empty visible text node at capture time.
 */
export async function collectVisibleReactComponents(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.getElementById('root');
    if (!root) return [];

    const rootRecord = root as unknown as Record<string, unknown>;
    const containerKey = Object.keys(rootRecord).find((k) => k.startsWith('__reactContainer$'));
    if (!containerKey) return [];

    const containerFiber = rootRecord[containerKey] as {
      stateNode?: { current?: unknown };
    } | null;
    const currentRootFiber = containerFiber?.stateNode?.current;
    if (!currentRootFiber) return [];

    const isElementVisible = (el: Element): boolean => {
      if (el.getClientRects().length === 0) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (Number.parseFloat(style.opacity || '1') <= 0) return false;
      return true;
    };

    const getComponentName = (fiber: { tag?: number; type?: unknown }): string | null => {
      // React Fiber tags: 0 FunctionComponent, 1 ClassComponent, 11 ForwardRef, 14 MemoComponent, 15 SimpleMemoComponent
      const tag = fiber.tag;
      if (tag !== 0 && tag !== 1 && tag !== 11 && tag !== 14 && tag !== 15) {
        return null;
      }
      const t = fiber.type as {
        displayName?: string;
        name?: string;
        render?: { displayName?: string; name?: string };
        type?: { displayName?: string; name?: string };
      } | null;
      if (!t) return null;
      return (
        t.displayName ||
        t.name ||
        t.render?.displayName ||
        t.render?.name ||
        t.type?.displayName ||
        t.type?.name ||
        null
      );
    };

    const visibleNames = new Set<string>();

    interface FiberNode {
      tag?: number;
      type?: unknown;
      stateNode?: unknown;
      child?: FiberNode | null;
      sibling?: FiberNode | null;
    }

    const walk = (fiber: FiberNode | null | undefined): boolean => {
      if (!fiber) return false;

      let hasVisible = false;

      // HostComponent (5) or HostText (6)
      if (fiber.tag === 5 && fiber.stateNode instanceof Element) {
        hasVisible = isElementVisible(fiber.stateNode);
      } else if (fiber.tag === 6 && fiber.stateNode instanceof Text) {
        const text = fiber.stateNode.textContent || '';
        const parent = fiber.stateNode.parentElement;
        if (text.trim().length > 0 && parent && isElementVisible(parent)) {
          hasVisible = true;
        }
      }

      let child = fiber.child;
      while (child) {
        if (walk(child)) {
          hasVisible = true;
        }
        child = child.sibling;
      }

      if (hasVisible) {
        const name = getComponentName(fiber);
        if (name) {
          visibleNames.add(name);
        }
      }

      return hasVisible;
    };

    walk(currentRootFiber as FiberNode);
    return [...visibleNames].sort();
  });
}

export function writeCoverageRunMeta(
  totalScenarios: number,
  scenarios: ScenarioCoverageMeta[],
): void {
  const rawDir = getCoverageRawDir();
  mkdirSync(rawDir, { recursive: true });
  writeFileSync(
    resolve(rawDir, '_meta.json'),
    JSON.stringify(
      {
        totalScenarios,
        activeScenarios: scenarios.length,
        scenarios,
      },
      null,
      2,
    ),
    'utf8',
  );
}

/**
 * Strips `entry.source` (keeps only app `/assets/*.js` byte ranges) and writes one
 * file per scenario so parallel/restarted Playwright workers never contend.
 */
export function writeScenarioCoverageRaw(
  meta: ScenarioCoverageMeta,
  visibleComponentNames: string[],
  rawEntries: ReadonlyArray<{ url: string; functions: JsCoverageEntrySlim['functions'] }>,
  baseUrl: string,
  failed: boolean,
): void {
  const rawDir = getCoverageRawDir();
  mkdirSync(rawDir, { recursive: true });
  let baseOriginPath = '';
  try {
    const parsed = new URL(baseUrl);
    baseOriginPath = `${parsed.origin}${parsed.pathname.replace(/\/?$/, '/')}`;
  } catch {
    baseOriginPath = '';
  }

  const jsCoverage: JsCoverageEntrySlim[] = rawEntries
    .filter((entry) => {
      if (!entry.url) return false;
      if (baseOriginPath && !entry.url.startsWith(baseOriginPath)) return false;
      return /\/assets\/[^/?#]+\.js(?:$|\?)/.test(entry.url);
    })
    .map((entry) => ({
      url: entry.url,
      functions: entry.functions,
    }));

  writeFileSync(
    resolve(rawDir, `${meta.id}.json`),
    JSON.stringify({
      ...meta,
      failed,
      visibleComponentNames,
      jsCoverage,
    }),
    'utf8',
  );
}
