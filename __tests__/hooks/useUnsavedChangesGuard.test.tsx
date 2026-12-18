import { renderHook } from '@testing-library/react';
import { UNSAVED_CHANGES_MESSAGE, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

function clickLink(href: string, init: MouseEventInit = {}): MouseEvent {
  const link = document.createElement('a');
  link.href = href;
  link.textContent = 'Go';
  document.body.appendChild(link);
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  link.dispatchEvent(event);
  link.remove();
  return event;
}

describe('useUnsavedChangesGuard', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('asks before following an in-app link and stays when the user cancels', () => {
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);
    const { unmount } = renderHook(() => useUnsavedChangesGuard(true));

    const event = clickLink('/content');

    expect(confirmSpy).toHaveBeenCalledWith(UNSAVED_CHANGES_MESSAGE);
    expect(event.defaultPrevented).toBe(true);
    unmount();
  });

  test('lets the link through when the user confirms leaving', () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const { unmount } = renderHook(() => useUnsavedChangesGuard(true));

    expect(clickLink('/content').defaultPrevented).toBe(false);
    unmount();
  });

  test('does nothing when there is no unsaved work', () => {
    const confirmSpy = jest.spyOn(window, 'confirm');
    const { unmount } = renderHook(() => useUnsavedChangesGuard(false));

    expect(clickLink('/content').defaultPrevented).toBe(false);
    expect(confirmSpy).not.toHaveBeenCalled();
    unmount();
  });

  test('ignores modified clicks that open a new tab', () => {
    const confirmSpy = jest.spyOn(window, 'confirm');
    const { unmount } = renderHook(() => useUnsavedChangesGuard(true));

    clickLink('/content', { metaKey: true });

    expect(confirmSpy).not.toHaveBeenCalled();
    unmount();
  });

  test('asks the browser to confirm before the tab is closed or reloaded', () => {
    const { unmount } = renderHook(() => useUnsavedChangesGuard(true));

    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    unmount();
  });

  test('removes its listeners when the work is saved', () => {
    const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);
    const { rerender, unmount } = renderHook(({ active }) => useUnsavedChangesGuard(active), {
      initialProps: { active: true },
    });
    rerender({ active: false });

    expect(clickLink('/content').defaultPrevented).toBe(false);
    expect(confirmSpy).not.toHaveBeenCalled();
    unmount();
  });
});
