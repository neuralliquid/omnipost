/**
 * Measures the shared colour tokens in every theme, so a token change can't quietly drop text or
 * field edges below WCAG AA (4.5:1 for text, 3:1 for the parts of a control).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from '@jest/globals';

const css = readFileSync(join(process.cwd(), 'styles', 'globals.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
);

type Tokens = Record<string, string>;

/** Custom properties of every block that directly follows `opening`, later blocks winning. */
function tokensOf(opening: RegExp): Tokens {
  const tokens: Tokens = {};
  for (const block of css.matchAll(opening)) {
    for (const [, name, value] of block[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
      tokens[name] = value.trim();
    }
  }
  return tokens;
}

const base = tokensOf(/(?:^|\n):root \{([^}]*)\}/g);
const light = tokensOf(/\n:root\[data-theme='light'\] \{([^}]*)\}/g);
const dark = tokensOf(/\n:root\[data-theme='dark'\] \{([^}]*)\}/g);
const systemDark = tokensOf(
  /@media \(prefers-color-scheme: dark\) \{\s*:root(?::not\(\[data-theme='light'\]\))? \{([^}]*)\}/g
);

const THEMES: Record<string, Tokens> = {
  'light (default)': base,
  'dark (system setting)': { ...base, ...systemDark },
  'light (chosen)': { ...base, ...light },
  'dark (chosen)': { ...base, ...dark },
};

function resolve(tokens: Tokens, name: string): string {
  const value = tokens[name];
  const reference = /^var\((--[\w-]+)\)$/.exec(value);
  return reference ? resolve(tokens, reference[1]) : value;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map(start => Number.parseInt(hex.slice(start, start + 2), 16) / 255)
    .map(channel => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first: string, second: string): number {
  const [a, b] = [luminance(first), luminance(second)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const TEXT = [
  // Text on the page and on cards
  ...['primary', 'secondary', 'muted', 'body', 'label', 'placeholder'].flatMap(name => [
    [`--color-text-${name}`, '--color-bg-primary'],
    [`--color-text-${name}`, '--color-bg-secondary'],
    [`--color-text-${name}`, '--color-bg-tertiary'],
  ]),
  ...[
    '--color-primary',
    '--color-error',
    '--color-success-strong',
    '--color-warning-strong',
    '--color-info-strong',
    '--color-accent-strong',
  ].flatMap(name => [
    [name, '--color-bg-primary'],
    [name, '--color-bg-secondary'],
  ]),
  // Text on filled buttons, at rest and on hover
  ...['--color-primary', '--color-primary-dark', '--color-success-strong', '--color-error'].map(
    fill => ['--color-text-inverse', fill]
  ),
  // Status badges
  ['--color-success-strong', '--color-success-light'],
  ['--color-warning-strong', '--color-warning-light'],
  ['--color-info-strong', '--color-info-light'],
  ['--color-error-text', '--color-error-light'],
];

const CONTROLS = [
  ['--color-border-input', '--color-bg-primary'],
  ['--color-border-input', '--color-bg-secondary'],
  // The focus outline is drawn between two bands of --color-bg-primary
  ['--color-secondary', '--color-bg-primary'],
];

describe.each(Object.entries(THEMES))('%s theme', (_theme, tokens) => {
  test.each(TEXT)('%s is readable on %s', (foreground, background) => {
    expect(
      contrast(resolve(tokens, foreground), resolve(tokens, background))
    ).toBeGreaterThanOrEqual(4.5);
  });

  test.each(CONTROLS)('%s stands out on %s', (part, background) => {
    expect(contrast(resolve(tokens, part), resolve(tokens, background))).toBeGreaterThanOrEqual(3);
  });
});
