/**
 * Keyboard use of the public site's navigation: its submenus used to open on hover only.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { checkAccessibility, toHaveNoViolations } from './a11y-setup';
import ScrollingHeader from '@/components/ui/ScrollingHeader';

jest.mock('next/navigation', () => ({ usePathname: () => '/pricing' }));

expect.extend(toHaveNoViolations);

function submenuButton() {
  return screen.getByRole('button', { name: 'Content' });
}

describe('ScrollingHeader keyboard navigation', () => {
  it('opens and closes a submenu with its button', () => {
    render(<ScrollingHeader />);
    const button = submenuButton();
    expect(button).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes the submenu on Escape and returns focus to its button', () => {
    render(<ScrollingHeader />);
    const button = submenuButton();
    fireEvent.click(button);
    const item = button.closest('li') as HTMLElement;
    within(item).getAllByRole('link', { name: 'Campaigns' })[0].focus();

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });

    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
  });

  it('closes the submenu once focus moves past it', () => {
    render(<ScrollingHeader />);
    const button = submenuButton();
    fireEvent.click(button);

    fireEvent.blur(button, { relatedTarget: document.body });

    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('has no violations', async () => {
    const { container } = render(<ScrollingHeader />);
    expect(await checkAccessibility(container)).toHaveNoViolations();
  });
});
