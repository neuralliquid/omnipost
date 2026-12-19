#!/usr/bin/env node
/**
 * Replaces raw hex colours in CSS modules with design tokens from styles/globals.css.
 *
 * Usage: node scripts/tokenize-colors.mjs [--write] <file.css>...
 *
 * The mapping depends on the property (a white text colour is not a white background). It skips
 * hex values that are the fallback inside var(--token, #hex) and anything it has no mapping for,
 * which it lists so a person can decide: brand colours (Facebook, LinkedIn…) are meant to stay.
 * Without --write it only reports what it would change.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const INFO_TINT = 'color-mix(in srgb, var(--color-info) 14%, var(--color-bg-card))';
const WARNING_TINT = 'color-mix(in srgb, var(--color-warning) 14%, var(--color-bg-card))';

const MAP = {
  text: {
    '#fff': 'var(--color-text-inverse)',
    '#ffffff': 'var(--color-text-inverse)',
    '#2c3e50': 'var(--color-text-heading)',
    '#2d3748': 'var(--color-text-heading)',
    '#1a202c': 'var(--color-text-heading)',
    '#1a1a2e': 'var(--color-text-heading)',
    '#4a5568': 'var(--color-text-secondary)',
    '#718096': 'var(--color-text-secondary)',
    '#666': 'var(--color-text-secondary)',
    '#666666': 'var(--color-text-secondary)',
    '#6b7280': 'var(--color-text-secondary)',
    '#4b5563': 'var(--color-text-secondary)',
    '#a0aec0': 'var(--color-text-muted)',
    '#9ca3af': 'var(--color-text-muted)',
    '#e53e3e': 'var(--color-error-text)',
    '#c53030': 'var(--color-error-text)',
    '#dc2626': 'var(--color-error-text)',
    '#9b2c2c': 'var(--color-error-text)',
    '#991b1b': 'var(--color-error-text)',
    '#22543d': 'var(--color-success-dark)',
    '#166534': 'var(--color-success-dark)',
    '#276749': 'var(--color-success-dark)',
    '#92400e': 'var(--color-text-body)',
    '#9c4221': 'var(--color-text-body)',
    '#b45309': 'var(--color-text-body)',
    '#744210': 'var(--color-text-body)',
    '#374151': 'var(--color-text-body)',
    '#334155': 'var(--color-text-body)',
    '#b91c1c': 'var(--color-error-text)',
    '#c2410c': 'var(--color-text-body)',
    '#1e40af': 'var(--color-text-body)',
    '#4338ca': 'var(--color-text-body)',
    '#047857': 'var(--color-text-body)',
    '#2b6cb0': 'var(--color-primary)',
    '#3182ce': 'var(--color-primary)',
    '#4a6491': 'var(--color-primary)',
    '#3b82f6': 'var(--color-primary)',
  },
  bg: {
    '#fff': 'var(--color-bg-card)',
    '#ffffff': 'var(--color-bg-card)',
    '#f7fafc': 'var(--color-bg-secondary)',
    '#f9fafb': 'var(--color-bg-secondary)',
    '#f8fafc': 'var(--color-bg-secondary)',
    '#edf2f7': 'var(--color-bg-tertiary)',
    '#f3f4f6': 'var(--color-bg-tertiary)',
    '#e2e8f0': 'var(--color-bg-tertiary)',
    '#4a6491': 'var(--color-primary)',
    '#3b82f6': 'var(--color-primary)',
    '#3a5280': 'var(--color-primary-dark)',
    '#e53e3e': 'var(--color-error)',
    '#c53030': 'var(--color-error)',
    '#dc2626': 'var(--color-error)',
    '#fff5f5': 'var(--color-error-bg)',
    '#fed7d7': 'var(--color-error-bg)',
    '#fee2e2': 'var(--color-error-bg)',
    '#c6f6d5': 'var(--color-success-bg)',
    '#dcfce7': 'var(--color-success-bg)',
    '#f0fff4': 'var(--color-success-bg)',
    '#38a169': 'var(--color-success)',
    '#fffbeb': WARNING_TINT,
    '#fffaf0': WARNING_TINT,
    '#fef3c7': WARNING_TINT,
    '#a0aec0': 'var(--color-bg-disabled)',
    '#718096': 'var(--color-text-secondary)',
    '#dbeafe': INFO_TINT,
    '#e0e7ff': INFO_TINT,
    '#d1fae5': 'var(--color-success-bg)',
    '#fef2f2': 'var(--color-error-bg)',
    '#f5f3ff': 'var(--color-bg-secondary)',
    '#f1f5f9': 'var(--color-bg-secondary)',
    '#fed7aa': WARNING_TINT,
  },
  border: {
    '#e2e8f0': 'var(--color-border)',
    '#e5e7eb': 'var(--color-border)',
    '#cbd5e0': 'var(--color-border)',
    '#d1d5db': 'var(--color-border)',
    '#4a6491': 'var(--color-primary)',
    '#e53e3e': 'var(--color-error)',
    '#38a169': 'var(--color-success)',
    '#fbbf24': 'var(--color-warning)',
    '#f6ad55': 'var(--color-warning)',
    '#b45309': 'var(--color-warning)',
    '#dc2626': 'var(--color-error)',
    '#fecaca': 'var(--color-error-border)',
    '#2c3e50': 'var(--color-text-heading)',
  },
};

function category(property) {
  if (/^(background|background-color)$/.test(property)) return 'bg';
  if (/^(border|outline)(-[a-z]+)*$/.test(property)) return 'border';
  if (/^(color|fill|stroke|caret-color)$/.test(property)) return 'text';
  return null;
}

const HEX = /#[0-9a-fA-F]{3,8}\b/g;
const args = process.argv.slice(2);
const write = args.includes('--write');
let changed = 0;
const leftovers = [];

for (const file of args.filter(arg => !arg.startsWith('--'))) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const out = lines.map((line, index) => {
    const declaration = /^(\s*)([a-z-]+)\s*:\s*(.+?);?\s*$/.exec(line);
    if (!declaration || !HEX.test(declaration[3])) return line;
    HEX.lastIndex = 0;
    const [, indent, property, value] = declaration;
    const kind = category(property);
    // Hex inside var(--x, #fallback) is a fallback, not a hardcoded colour.
    const visible = value.replace(/var\([^)]*\)/g, '');
    const hexes = visible.match(HEX) ?? [];
    let next = value;
    for (const hex of hexes) {
      const token = kind && MAP[kind][hex.toLowerCase()];
      if (token) {
        next = next.replace(hex, token);
        changed++;
      } else {
        leftovers.push(`${file}:${index + 1}  ${property}: ${hex}`);
      }
    }
    return next === value ? line : `${indent}${property}: ${next};`;
  });
  if (write) {
    // Write beside the original and rename, so a failed write can never leave a truncated file.
    const temp = `${file}.tmp`;
    writeFileSync(temp, out.join('\n'));
    renameSync(temp, file);
  }
}

console.log(`${write ? 'Replaced' : 'Would replace'} ${changed} colour value(s).`);
if (leftovers.length) {
  console.log(
    `\n${leftovers.length} left for a person to decide (brand colours, gradients, one-offs):`
  );
  for (const entry of leftovers) console.log(`  ${entry}`);
}
