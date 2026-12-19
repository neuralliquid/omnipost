#!/usr/bin/env node
/**
 * Ratchet for raw hex colours in CSS modules.
 *
 * Usage:
 *   node scripts/check-hex-colors.mjs            fail if any file has MORE raw hex than its baseline
 *   node scripts/check-hex-colors.mjs --update   rewrite the baseline (only ever lowers it in review)
 *
 * Counts hex values in declarations, ignoring the fallback inside var(--token, #hex) and comments.
 * The baseline records today's debt so existing files pass, but a new file, or a file that gains a
 * hex colour, fails with a pointer to scripts/tokenize-colors.mjs, which does the replacement.
 * Brand colours that must stay raw are counted in the baseline like any other.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const STYLES_DIR = 'styles';
const BASELINE_PATH = 'scripts/hex-colors.baseline.json';
const HEX = /#[0-9a-fA-F]{3,8}\b/g;

function countHex(css) {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let total = 0;
  // A declaration can span lines (`background: linear-gradient(\n #a,\n #b\n);`), and the colour
  // stops are on lines that do not start with a property. Stay "inside" from the property line
  // until its terminating `;` or the block's `}`, so those stops are counted too.
  let inDeclaration = false;
  for (const line of withoutComments.split(/\r?\n/)) {
    if (!inDeclaration && !/^\s*[a-z-]+\s*:/.test(line)) continue;
    const visible = line.replace(/var\([^)]*\)/g, '');
    total += (visible.match(HEX) ?? []).length;
    inDeclaration = !/[;}]\s*$/.test(line);
  }
  return total;
}

const current = {};
for (const name of readdirSync(STYLES_DIR)
  .filter(file => file.endsWith('.css'))
  .sort()) {
  const count = countHex(readFileSync(join(STYLES_DIR, name), 'utf8'));
  if (count > 0) current[`${STYLES_DIR}/${name}`] = count;
}

if (process.argv.includes('--update')) {
  writeFileSync(BASELINE_PATH, `${JSON.stringify(current, null, 2)}\n`);
  const total = Object.values(current).reduce((sum, count) => sum + count, 0);
  console.log(
    `Baseline written: ${total} raw hex value(s) in ${Object.keys(current).length} file(s).`
  );
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
const worse = Object.entries(current).filter(([file, count]) => count > (baseline[file] ?? 0));
if (worse.length > 0) {
  console.error(
    'Raw hex colours were added. Use a design token from styles/globals.css instead:\n'
  );
  for (const [file, count] of worse) {
    console.error(`  ${file}: ${count} (baseline ${baseline[file] ?? 0})`);
  }
  console.error('\nTo convert a file: node scripts/tokenize-colors.mjs --write <file>');
  process.exit(1);
}

const better = Object.entries(baseline).filter(([file, count]) => (current[file] ?? 0) < count);
if (better.length > 0) {
  console.log(
    `${better.length} file(s) now have fewer raw hex values than the baseline. ` +
      'Run with --update to lock in the improvement.'
  );
}
console.log('Hex colour ratchet: OK');
