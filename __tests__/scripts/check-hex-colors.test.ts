import { afterEach, beforeEach, describe, expect, test } from '@jest/globals';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

    describe('multi-line declarations', () => {
      const gradient = '.a {\n  background: linear-gradient(\n    #aaaaaa,\n    #bbbbbb\n  );\n}\n';

      test('counts raw hex stops on continuation lines: fails at baseline 0, passes at 2', () => {
        write('styles/a.module.css', gradient);
        write('scripts/hex-colors.baseline.json', JSON.stringify({}));
        const failing = run(dir);
        expect(failing.code).toBe(1);
        expect(failing.out).toContain('styles/a.module.css: 2 (baseline 0)');
        write('scripts/hex-colors.baseline.json', JSON.stringify({ 'styles/a.module.css': 2 }));
        expect(run(dir).code).toBe(0);
      });

      test('a gradient of var() stops adds nothing', () => {
        write(
          'styles/a.module.css',
          '.a {\n  background: linear-gradient(\n    var(--x),\n    var(--y)\n  );\n}\n'
        );
        write('scripts/hex-colors.baseline.json', '{}');
        expect(run(dir).code).toBe(0);
      });

      test('a hex outside any declaration, after the rule or declaration ended, is not counted', () => {
        write(
          'styles/a.module.css',
          [
            '.a {',
            '  color: var(--fg);',
            '}',
            '.b #abcdef {',
            '  margin: 0;',
            '}',
            '.c:not(#fff123) { }',
            '#123456',
          ].join('\n')
        );
        write('scripts/hex-colors.baseline.json', '{}');
        expect(run(dir).code).toBe(0);
      });
    });

    describe('var() fallbacks that wrap or nest', () => {
      test('a fallback wrapped across lines is not counted', () => {
        write('styles/a.module.css', '.a {\n  color: var(--fg,\n  #fff123\n);\n}\n');
        write('scripts/hex-colors.baseline.json', '{}');
        expect(run(dir).code).toBe(0);
      });

      test('a nested var() is stripped whole, leaving only the hex outside it', () => {
        write(
          'styles/a.module.css',
          '.a {\n  box-shadow: 0 0 0 1px var(--ring, rgb(0 0 0 / 10%)), 0 1px #abcdef;\n}\n'
        );
        write('scripts/hex-colors.baseline.json', '{}');
        const failing = run(dir);
        expect(failing.code).toBe(1);
        expect(failing.out).toContain('styles/a.module.css: 1 (baseline 0)');
        write('scripts/hex-colors.baseline.json', JSON.stringify({ 'styles/a.module.css': 1 }));
        expect(run(dir).code).toBe(0);
      });

      test('a raw hex on a declaration after a var() declaration still counts', () => {
        write('styles/a.module.css', '.a {\n  border: 1px solid var(--b);\n  color: #aabbcc;\n}\n');
        write('scripts/hex-colors.baseline.json', '{}');
        const { code, out } = run(dir);
        expect(code).toBe(1);
        expect(out).toContain('styles/a.module.css: 1 (baseline 0)');
      });
    });

    describe('scanning beyond styles/', () => {
      const css = '.a {\n  color: #abcdef;\n}\n';
      const login = 'app/login/page.module.css';
      const ui = 'components/ui/button.module.css';

      beforeEach(() => {
        mkdirSync(path.join(dir, 'app/login'), { recursive: true });
        mkdirSync(path.join(dir, 'components/ui'), { recursive: true });
      });

      test('co-located CSS modules under app/ and components/ fail without a baseline entry', () => {
        write(login, css);
        write(ui, css);
        write('scripts/hex-colors.baseline.json', '{}');
        const { code, out } = run(dir);
        expect(code).toBe(1);
        expect(out).toContain(`${login}: 1 (baseline 0)`);
        expect(out).toContain(`${ui}: 1 (baseline 0)`);
      });

      test('they pass once the baseline lists them', () => {
        write(login, css);
        write(ui, css);
        write('scripts/hex-colors.baseline.json', JSON.stringify({ [login]: 1, [ui]: 1 }));
        expect(run(dir).code).toBe(0);
      });

      test('node_modules and .next are ignored', () => {
        for (const skipped of ['app/node_modules/pkg', 'components/.next/static']) {
          mkdirSync(path.join(dir, skipped), { recursive: true });
          write(`${skipped}/x.css`, css);
        }
        mkdirSync(path.join(dir, 'styles/node_modules'), { recursive: true });
        write('styles/node_modules/y.css', css);
        write('scripts/hex-colors.baseline.json', '{}');
        expect(run(dir).code).toBe(0);
      });

      test('--update records nested paths with forward slashes', () => {
        write(login, css);
        write(ui, css);
        write('scripts/hex-colors.baseline.json', '{}');
        expect(run(dir, ['--update']).code).toBe(0);
        const baseline = JSON.parse(
          readFileSync(path.join(dir, 'scripts/hex-colors.baseline.json'), 'utf8')
        );
        expect(baseline).toEqual({ [login]: 1, [ui]: 1 });
      });
    });

    describe('one-line rules', () => {
      const baselineFor = (count: number) =>
        write(
          'scripts/hex-colors.baseline.json',
          JSON.stringify(count ? { 'styles/a.module.css': count } : {})
        );

      test('counts a hex inside a one-line rule: fails at baseline 0, passes at 1', () => {
        write('styles/a.module.css', '.a { color: #fff123; }\n');
        baselineFor(0);
        const failing = run(dir);
        expect(failing.code).toBe(1);
        expect(failing.out).toContain('styles/a.module.css: 1 (baseline 0)');
        baselineFor(1);
        expect(run(dir).code).toBe(0);
      });

      test('counts every declaration in a one-line rule', () => {
        write('styles/a.module.css', '.a { color: #fff123; background: #000000 }\n');
        baselineFor(0);
        expect(run(dir).out).toContain('styles/a.module.css: 2 (baseline 0)');
        baselineFor(2);
        expect(run(dir).code).toBe(0);
      });

      test('a hex in a selector line is not counted', () => {
        write('styles/a.module.css', 'a:not(#abc123) {\n  color: var(--x);\n}\n');
        baselineFor(0);
        expect(run(dir).code).toBe(0);
      });

      test('a var() fallback in a one-line rule is not counted', () => {
        write('styles/a.module.css', '.b { background: var(--y, #000); margin: 0 }\n');
        baselineFor(0);
        expect(run(dir).code).toBe(0);
      });
    });

    describe('custom properties', () => {
      test('a custom property with digits in its name is counted', () => {
        write('styles/a.module.css', ':root {\n  --brand-500: #fff123;\n}\n');
        write('scripts/hex-colors.baseline.json', '{}');
        const failing = run(dir);
        expect(failing.code).toBe(1);
        expect(failing.out).toContain('styles/a.module.css: 1 (baseline 0)');
        write('scripts/hex-colors.baseline.json', JSON.stringify({ 'styles/a.module.css': 1 }));
        expect(run(dir).code).toBe(0);
      });

      test('a custom property with an underscore and digit is counted', () => {
        write('styles/a.module.css', ':root {\n  --c_2: #abcdef;\n}\n');
        write('scripts/hex-colors.baseline.json', '{}');
        expect(run(dir).out).toContain('styles/a.module.css: 1 (baseline 0)');
      });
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
