import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SCRIPT = path.resolve(__dirname, '../../scripts/check-hex-colors.mjs');
const REPO_ROOT = path.resolve(__dirname, '../..');

// The script reads `styles/` and the baseline relative to cwd, so a temp cwd keeps the real ones safe.
function run(cwd: string, args: string[] = []) {
  const result = spawnSync('node', [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

describe('check-hex-colors ratchet', () => {
  test('passes against the real repo and its committed baseline', () => {
    const out = execFileSync('node', [SCRIPT], { cwd: REPO_ROOT, encoding: 'utf8' });
    expect(out).toContain('Hex colour ratchet: OK');
  });

  describe('in a temp project', () => {
    let dir: string;
    const write = (rel: string, content: string) => writeFileSync(path.join(dir, rel), content);

    beforeEach(() => {
      dir = mkdtempSync(path.join(tmpdir(), 'hexcheck-'));
      mkdirSync(path.join(dir, 'styles'));
      mkdirSync(path.join(dir, 'scripts'));
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    test('passes when counts equal the baseline', () => {
      write('styles/a.module.css', '.a {\n  color: #fff;\n  background: #123456;\n}\n');
      write('scripts/hex-colors.baseline.json', JSON.stringify({ 'styles/a.module.css': 2 }));
      expect(run(dir).code).toBe(0);
    });

    test('fails when a file gains a hex value', () => {
      write('styles/a.module.css', '.a {\n  color: #fff;\n  background: #123456;\n}\n');
      write('scripts/hex-colors.baseline.json', JSON.stringify({ 'styles/a.module.css': 1 }));
      const { code, out } = run(dir);
      expect(code).toBe(1);
      expect(out).toContain('styles/a.module.css: 2 (baseline 1)');
    });

    test('fails for a new file with a hex value and no baseline entry', () => {
      write('styles/new.module.css', '.a { }\n.b {\n  color: #abc;\n}\n');
      write('scripts/hex-colors.baseline.json', '{}');
      const { code, out } = run(dir);
      expect(code).toBe(1);
      expect(out).toContain('styles/new.module.css: 1 (baseline 0)');
    });

    test('ignores var() fallbacks, comments and non-declaration lines', () => {
      write(
        'styles/a.module.css',
        [
          '/* color: #ff0000; */',
          '.a {',
          '  color: var(--fg, #fff);',
          '  /* background: #000; */',
          '  border: 1px solid var(--line, #abcdef);',
          '}',
          '.b { }',
        ].join('\n')
      );
      write('scripts/hex-colors.baseline.json', '{}');
      expect(run(dir).code).toBe(0);
    });

    test('counts a raw hex next to a var() on the same line', () => {
      write('styles/a.module.css', '.a {\n  border: 1px solid var(--line, #abcdef) #fff;\n}\n');
      write('scripts/hex-colors.baseline.json', '{}');
      expect(run(dir).code).toBe(1);
    });

    test('reports an improvement without failing', () => {
      write('styles/a.module.css', '.a { }\n');
      write('scripts/hex-colors.baseline.json', JSON.stringify({ 'styles/a.module.css': 3 }));
      const { code, out } = run(dir);
      expect(code).toBe(0);
      expect(out).toContain('fewer raw hex values');
    });

    test('--update rewrites the baseline in the temp dir only', () => {
      write('styles/a.module.css', '.a {\n  color: #fff;\n}\n');
      write('scripts/hex-colors.baseline.json', '{}');
      expect(run(dir, ['--update']).code).toBe(0);
      expect(run(dir).code).toBe(0);
    });
  });
});
