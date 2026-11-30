import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ELK from 'elkjs/lib/elk.bundled.js';
import { afterAll, describe, expect, it } from 'vitest';
import { loadProgram } from '../../src/analyzer/program.js';
import { analyze } from '../../src/index.js';
import { focus, type FocusOptions, type Layer } from '../../ui/src/focus.js';
import { layout } from '../../ui/src/layout.js';
import { focusToFlow, toFlow } from '../../ui/src/toFlow.js';
import { syntheticMap, syntheticProject } from './synthetic.js';

/**
 * How the slow paths grow with the size of the app. Each test times a small and a 4x bigger input
 * and checks the ratio: linear work gives about 4 (5 in practice, as the bigger input no longer fits the
 * CPU cache), quadratic work 16 or more. The limit of 12 sits between the two, far enough from 5 to
 * survive a noisy machine. Timings are printed so a run can be compared
 * with the last one.
 */
const QUADRATIC = 12;

/** Fastest of `runs`, in milliseconds: the run least disturbed by the garbage collector and other processes. */
function best(run: () => void, runs = 5): number {
  let fastest = Infinity;
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    run();
    fastest = Math.min(fastest, performance.now() - start);
  }
  return fastest;
}

function report(name: string, rows: Record<string, number | string>): void {
  const cells = Object.entries(rows).map(([key, value]) => `${key}=${typeof value === 'number' ? value.toFixed(1) : value}`);
  console.log(`[perf] ${name}: ${cells.join('  ')}`);
}

const options = (over: Partial<FocusOptions>): FocusOptions => ({
  query: '',
  downstream: true,
  upstream: true,
  depth: 'all',
  hiddenLayers: new Set<Layer>(['interface']),
  hiddenModules: new Set(),
  ...over,
});

describe('focus()', () => {
  // The hub: `LoggerService` is injected by every class, and the Logger layer is shown.
  it('grows linearly when one provider is injected everywhere', () => {
    const small = syntheticMap(1_000);
    const big = syntheticMap(4_000);
    const run = (map: typeof small) => () => focus(map, options({ query: 'Logger' }));
    // Small and big take turns, so a slow moment on the machine hits both and the fastest runs are comparable.
    let tSmall = Infinity;
    let tBig = Infinity;
    for (let round = 0; round < 4; round++) {
      tSmall = Math.min(tSmall, best(run(small), 3));
      tBig = Math.min(tBig, best(run(big), 3));
    }
    report('focus hub', { 'nodes(small)': small.nodes.length, 'ms(small)': tSmall, 'nodes(big)': big.nodes.length, 'ms(big)': tBig, ratio: tBig / tSmall });
    expect(tBig / tSmall).toBeLessThan(QUADRATIC);
    expect(tBig).toBeLessThan(1_000);
  });

  it('answers a narrow query on a 32,000-node map fast enough to follow typing', () => {
    const map = syntheticMap(4_000);
    const run = () => focus(map, options({ query: 'F2000Controller', hiddenLayers: new Set<Layer>(['interface', 'infra']) }));
    const result = run();
    expect(result.nodes.map((n) => n.name)).toContain('F2000Repository');
    const time = best(run);
    report('focus narrow', { nodes: map.nodes.length, edges: map.edges.length, ms: time });
    expect(time).toBeLessThan(250);
  });
});

describe('analyze()', () => {
  const projects = new Map<number, string>();
  afterAll(() => projects.forEach((tsconfig) => rmSync(path.dirname(tsconfig), { recursive: true, force: true })));

  /** The tsconfig of a generated project with `modules` feature modules, written once. */
  const projectOf = (modules: number): string => {
    let tsconfig = projects.get(modules);
    if (!tsconfig) projects.set(modules, (tsconfig = syntheticProject(mkdtempSync(path.join(tmpdir(), 'cartograph-perf-')), modules)));
    return tsconfig;
  };

  /**
   * Time spent in the analyzer's own passes: a whole run minus what TypeScript needs to load the
   * program. Both are the fastest of three turns, because one garbage collection is as long as the difference.
   */
  const measure = (modules: number) => {
    const project = projectOf(modules);
    const map = analyze({ project });
    let total = Infinity;
    let load = Infinity;
    for (let round = 0; round < 3; round++) {
      total = Math.min(total, best(() => analyze({ project }), 1));
      load = Math.min(load, best(() => loadProgram({ project }).program.getTypeChecker(), 1));
    }
    return { map, total, load, own: Math.max(total - load, 1) };
  };

  it('reads every class, and its own passes grow linearly with the project', () => {
    measure(20); // warm up the TypeScript code paths
    const small = measure(100);
    const big = measure(400);
    for (const [count, { map }] of [[100, small], [400, big]] as const) {
      expect(map.warnings).toEqual([]);
      expect(map.nodes.filter((n) => n.kind === 'module')).toHaveLength(count + 1);
      // per module: controller, 4 services, repository, interface token; plus the logger
      expect(map.nodes.filter((n) => n.kind !== 'module')).toHaveLength(count * 7 + 1);
    }
    report('analyze', {
      'files(small)': 100 * 7 + 2,
      'total ms(small)': small.total,
      'own ms(small)': small.own,
      'files(big)': 400 * 7 + 2,
      'total ms(big)': big.total,
      'typescript ms(big)': big.load,
      'own ms(big)': big.own,
      ratio: big.total / small.total,
    });
    expect(big.total / small.total).toBeLessThan(QUADRATIC);
    // The analyzer must stay a small addition to loading the program, which no code here can speed up.
    expect(big.own).toBeLessThan(big.load);
  });

  // Before the standard library, unasked-for @types packages and JSDoc were left out, this program held 129 MB.
  it('holds a 2,800-file program in under 105 MB of heap', () => {
    const project = projectOf(400);
    const heap = () => {
      gc!();
      return process.memoryUsage().heapUsed / 1e6;
    };
    const before = heap();
    const { program } = loadProgram({ project });
    program.getTypeChecker();
    const held = heap() - before;
    report('analyze memory', { files: program.getSourceFiles().length, 'heap MB': held, 'kB per file': (held * 1000) / program.getSourceFiles().length });
    expect(held).toBeLessThan(105);
  });
});

describe('layout()', () => {
  // ELK itself is not linear and is not ours to fix; this records what it costs and guards the code around it.
  it('lays out a flow view of 700 nodes in a few seconds', async () => {
    const map = syntheticMap(100);
    const flow = focusToFlow(focus(map, options({ query: 'Service', hiddenLayers: new Set<Layer>(['interface', 'infra']) })));
    const start = performance.now();
    const placed = await layout(new ELK(), flow.nodes, flow.edges);
    const time = performance.now() - start;
    report('layout flow', { nodes: flow.nodes.length, edges: flow.edges.length, ms: time });
    expect(placed.nodes.every((n) => Number.isFinite(n.position.x))).toBe(true);
    expect(time).toBeLessThan(15_000);
  });

  it('lays out the modules view of 400 modules in a few seconds', async () => {
    const flow = toFlow(syntheticMap(400), { level: 'modules', hideExternal: false });
    const start = performance.now();
    await layout(new ELK(), flow.nodes, flow.edges);
    const time = performance.now() - start;
    report('layout modules', { nodes: flow.nodes.length, edges: flow.edges.length, ms: time });
    expect(time).toBeLessThan(15_000);
  });
});
