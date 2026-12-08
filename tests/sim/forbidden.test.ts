import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// The simulation must be deterministic: no rendering, no DOM, no clocks, no
// unseeded randomness. This test scans every file in src/sim for forbidden APIs.

const SIM_DIR = join(__dirname, '../../src/sim');

const FORBIDDEN: { name: string; re: RegExp }[] = [
  { name: 'three.js import', re: /from\s+['"]three(\/[^'"]*)?['"]|import\s*\(\s*['"]three/ },
  { name: 'client import', re: /from\s+['"][^'"]*\/client(\/[^'"]*)?['"]/ },
  { name: 'Math.random', re: /Math\s*\.\s*random/ },
  { name: 'Date', re: /\bDate\b/ },
  { name: 'performance', re: /\bperformance\b/ },
  { name: 'window', re: /\bwindow\b/ },
  { name: 'document', re: /\bdocument\b/ },
  { name: 'navigator', re: /\bnavigator\b/ },
  { name: 'requestAnimationFrame', re: /\brequestAnimationFrame\b/ },
  { name: 'setTimeout/setInterval', re: /\bset(Timeout|Interval)\b/ },
  { name: 'localStorage', re: /\b(local|session)Storage\b/ },
  { name: 'Float32Array/Float64Array', re: /\bFloat(32|64)Array\b/ },
];

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p));
    else if (/\.(ts|js|mjs|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** Removes comments and string contents so prose can mention forbidden names. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('sim purity', () => {
  const files = listFiles(SIM_DIR);

  it('finds sim files to scan', () => {
    expect(files.length).toBeGreaterThan(3);
  });

  for (const file of files) {
    it(`${relative(SIM_DIR, file)} uses no forbidden APIs`, () => {
      const code = stripComments(readFileSync(file, 'utf8'));
      const hits = FORBIDDEN.filter((f) => f.re.test(code)).map((f) => f.name);
      expect(hits).toEqual([]);
    });
  }

  it('the scanner catches violations', () => {
    const bad = "import * as THREE from 'three';\nconst r = Math.random();\nconst t = Date.now();";
    expect(FORBIDDEN.filter((f) => f.re.test(stripComments(bad))).length).toBe(3);
    expect(FORBIDDEN.some((f) => f.re.test(stripComments('// Math.random in a comment')))).toBe(false);
  });
});
