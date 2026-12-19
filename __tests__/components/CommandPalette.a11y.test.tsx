import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, jest, test } from '@jest/globals';

jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const CommandPalette = require('../../components/ui/CommandPalette').default as React.ComponentType;

describe('CommandPalette semantics', () => {
  test('opens with Ctrl+K as a named dialog with a labelled combobox and a listbox', () => {
    render(<CommandPalette />);
    act(() => {
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    });

    expect(screen.getByRole('dialog', { name: 'Command palette' })).not.toBeNull();
    const input = screen.getByRole('combobox', { name: 'Search commands' });
    expect(input.getAttribute('aria-controls')).toBe('command-palette-results');
    expect(screen.getByRole('listbox', { name: 'Commands' })).not.toBeNull();

    const active = input.getAttribute('aria-activedescendant');
    expect(active).toMatch(/^command-option-/);
    expect(document.getElementById(active as string)?.getAttribute('aria-selected')).toBe('true');
  });
});
