import React, { StrictMode, useRef, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { Dialog } from '@/components/ui/Dialog';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

function DialogHarness({
  dismissible = true,
  onClose,
}: {
  dismissible?: boolean;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open settings
      </button>
      <Dialog
        open={open}
        onClose={() => {
          onClose?.();
          setOpen(false);
        }}
        title="Settings"
        description="Change how posts are scheduled."
        dismissible={dismissible}
        footer={
          <button type="button" onClick={() => setOpen(false)}>
            Done
          </button>
        }
      >
        <label htmlFor="slot">Time slot</label>
        <input id="slot" />
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  afterEach(() => {
    document.body.style.overflow = '';
  });

  test('renders nothing while closed', () => {
    render(<DialogHarness />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('is named and described by its title and description', () => {
    render(<DialogHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));

    const dialog = screen.getByRole('dialog', { name: 'Settings' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('Change how posts are scheduled.');
  });

  test('moves focus to the first field and gives it back on close', () => {
    render(<DialogHarness />);
    const opener = screen.getByRole('button', { name: 'Open settings' });
    opener.focus();
    fireEvent.click(opener);

    expect(screen.getByLabelText('Time slot')).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  test('focuses the element named by initialFocusRef', () => {
    function WithInitialFocus() {
      const doneRef = useRef<HTMLButtonElement>(null);
      return (
        <Dialog
          open
          onClose={jest.fn()}
          title="Pick"
          initialFocusRef={doneRef}
          footer={
            <button ref={doneRef} type="button">
              Done
            </button>
          }
        >
          <input aria-label="Name" />
        </Dialog>
      );
    }
    render(<WithInitialFocus />);
    expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus();
  });

  test('closes on Escape and on the close button', () => {
    const onClose = jest.fn();
    render(<DialogHarness onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('closes on a backdrop click but not on a click inside', () => {
    const onClose = jest.fn();
    render(<DialogHarness onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));

    const field = screen.getByLabelText('Time slot');
    fireEvent.mouseDown(field);
    fireEvent.click(field);
    expect(onClose).not.toHaveBeenCalled();

    // A drag that starts inside and ends on the backdrop doesn't close.
    const dialog = screen.getByRole('dialog');
    fireEvent.mouseDown(field);
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('ignores Escape, backdrop and close button when not dismissible', () => {
    const onClose = jest.fn();
    render(<DialogHarness dismissible={false} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));

    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.mouseDown(dialog);
    fireEvent.click(dialog);
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  test('keeps Tab inside the dialog', () => {
    render(<DialogHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));

    const dialog = screen.getByRole('dialog');
    const done = screen.getByRole('button', { name: 'Done' });
    const close = screen.getByRole('button', { name: 'Close' });

    done.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(close).toHaveFocus();

    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(done).toHaveFocus();
  });

  test('stops the page behind from scrolling while open', () => {
    render(<DialogHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(document.body.style.overflow).toBe('');
  });

  test('without showModal, covers the page with a backdrop that closes on click', () => {
    const onClose = jest.fn();
    render(<DialogHarness onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));

    const backdrop = document.querySelector('[data-dialog-backdrop]');
    expect(backdrop).not.toBeNull();
    expect(screen.getByRole('dialog')).toHaveAttribute('data-modal', 'fallback');

    fireEvent.mouseDown(backdrop as Element);
    fireEvent.click(backdrop as Element);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-dialog-backdrop]')).toBeNull();
  });

  describe('with a native modal', () => {
    const proto = Object.getPrototypeOf(document.createElement('dialog')) as Record<
      string,
      unknown
    >;
    const added: string[] = [];

    beforeAll(() => {
      const define = (name: string, descriptor: PropertyDescriptor) => {
        if (Object.prototype.hasOwnProperty.call(proto, name)) return;
        Object.defineProperty(proto, name, { configurable: true, ...descriptor });
        added.push(name);
      };
      define('open', {
        get(this: HTMLElement) {
          return this.hasAttribute('open');
        },
      });
      define('showModal', {
        value(this: HTMLElement) {
          this.setAttribute('open', '');
        },
      });
      // Like browsers, the close event is queued, not fired straight away.
      define('close', {
        value(this: HTMLElement) {
          this.removeAttribute('open');
          setTimeout(() => this.dispatchEvent(new Event('close')), 0);
        },
      });
    });

    afterAll(() => {
      added.forEach(name => delete proto[name]);
    });

    test('stays open under StrictMode, where the opening effect runs twice', async () => {
      const onClose = jest.fn();
      render(
        <StrictMode>
          <Dialog open onClose={onClose} title="Strict">
            <input aria-label="Name" />
          </Dialog>
        </StrictMode>
      );

      // Let the close event queued by the first cleanup arrive.
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
      });

      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog')).toHaveAttribute('data-modal', 'native');
      expect(document.querySelector('[data-dialog-backdrop]')).toBeNull();
    });

    test('closes when the browser closes it without a cancel event', async () => {
      const onClose = jest.fn();
      render(<Dialog open onClose={onClose} title="Native" />);
      const dialog = screen.getByRole('dialog');

      await act(async () => {
        dialog.removeAttribute('open');
        dialog.dispatchEvent(new Event('close'));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  test("doesn't let clicks inside reach handlers behind it", () => {
    const onRowClick = jest.fn();
    render(
      <div onClick={onRowClick}>
        <Dialog open onClose={jest.fn()} title="Inside a row">
          <button type="button">Inner</button>
        </Dialog>
      </div>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Inner' }));
    expect(onRowClick).not.toHaveBeenCalled();
  });
});

describe('ConfirmDialog', () => {
  function ConfirmHarness({ onConfirm }: { onConfirm: () => unknown }) {
    const [open, setOpen] = useState(true);
    return (
      <>
        <p>{open ? 'open' : 'closed'}</p>
        <ConfirmDialog
          open={open}
          title="Delete this campaign?"
          description="This can't be undone."
          confirmLabel="Delete"
          pendingLabel="Deleting…"
          tone="danger"
          onConfirm={onConfirm}
          onClose={() => setOpen(false)}
        />
      </>
    );
  }

  test('is an alert dialog with focus on Cancel', () => {
    render(<ConfirmHarness onConfirm={jest.fn()} />);

    expect(screen.getByRole('alertdialog', { name: 'Delete this campaign?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  test('Cancel closes without running the action', () => {
    const onConfirm = jest.fn();
    render(<ConfirmHarness onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByText('closed')).toBeInTheDocument();
  });

  test('runs the action and closes when it succeeds', async () => {
    const onConfirm = jest.fn().mockResolvedValue(undefined);
    render(<ConfirmHarness onConfirm={onConfirm} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByText('closed')).toBeInTheDocument();
  });

  test('stays open and shows the error when the action fails', async () => {
    const onConfirm = jest.fn().mockRejectedValue(new Error('The campaign could not be deleted.'));
    render(<ConfirmHarness onConfirm={onConfirm} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });

    expect(screen.getByRole('alert')).toHaveTextContent('The campaign could not be deleted.');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText('open')).toBeInTheDocument();
  });

  test("can't be dismissed or confirmed twice while the action runs", async () => {
    let finish!: () => void;
    const onConfirm = jest.fn(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    render(<ConfirmHarness onConfirm={onConfirm} />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const busy = screen.getByRole('button', { name: 'Deleting…' });
    expect(busy).toHaveAttribute('aria-busy', 'true');

    fireEvent.click(busy);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByText('open')).toBeInTheDocument();

    await act(async () => {
      finish();
    });
    expect(screen.getByText('closed')).toBeInTheDocument();
  });
});
