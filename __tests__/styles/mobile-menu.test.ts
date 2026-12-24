import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from '@jest/globals';

// jsdom has no layout, so these guard the two declarations that decide whether the phone menus can
// be seen at all.
const readStyles = (file: string) => readFileSync(join(process.cwd(), 'styles', file), 'utf8');

describe('phone menus', () => {
  test('the public header has no transform while its menu is open', () => {
    // A transform makes the header the containing block of the fixed panel, which then has no height.
    expect(readStyles('ScrollingHeader.module.css')).toMatch(
      /\.header\.menuActive \{\s+transform: none !important;/
    );
  });

  test('the app menu starts at its first item when it is taller than the screen', () => {
    expect(readStyles('Header.module.css')).toMatch(
      /\.menuOpen \{[^}]*overflow-y: auto;[^}]*align-items: flex-start;/
    );
  });
});
