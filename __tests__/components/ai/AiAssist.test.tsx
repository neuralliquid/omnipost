import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockGet = jest.fn<(url: string) => Promise<unknown>>();
const mockPost = jest.fn<(url: string, body: unknown) => Promise<unknown>>();

jest.mock('@/lib/api-client', () => ({
  apiClient: {
    get: (url: string) => mockGet(url),
    post: (url: string, body: unknown) => mockPost(url, body),
  },
}));

const { AiAssist } =
  require('@/components/ai/AiAssist') as typeof import('@/components/ai/AiAssist');
const { resetAiAvailabilityCache } =
  require('@/hooks/useAiAssist') as typeof import('@/hooks/useAiAssist');

function renderAssist(props: Partial<React.ComponentProps<typeof AiAssist>> = {}) {
  const onAccept = jest.fn();
  render(
    <AiAssist
      operation="improve-draft"
      text="my draft"
      label="Improve my draft"
      onAccept={onAccept}
      {...props}
    />
  );
  return onAccept;
}

describe('AiAssist', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetAiAvailabilityCache();
  });

  test('when unavailable, shows the not-set-up link and no button', async () => {
    mockGet.mockResolvedValue({ available: false });
    renderAssist();
    const link = await screen.findByRole('link', { name: /see what is needed/i });
    expect(link.getAttribute('href')).toBe('/setup#ai-import');
    expect(screen.getByText(/not set up yet/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /improve my draft/i })).toBeNull();
  });

  test('an availability request failure is treated as unavailable', async () => {
    mockGet.mockRejectedValue(new Error('network'));
    renderAssist();
    expect(await screen.findByRole('link', { name: /see what is needed/i })).toBeTruthy();
  });

  test('available with empty text: the button is disabled', async () => {
    mockGet.mockResolvedValue({ available: true });
    renderAssist({ text: '   ' });
    const button = await screen.findByRole('button', { name: /improve my draft/i });
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  test('click shows the suggestion; "Use this" accepts it and clears it', async () => {
    mockGet.mockResolvedValue({ available: true });
    mockPost.mockResolvedValue({ operation: 'improve-draft', suggestion: 'Better', model: 'm' });
    const onAccept = renderAssist({ platform: 'X', characterLimit: 280 });

    const button = (await screen.findByRole('button', {
      name: /improve my draft/i,
    })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);

    expect(await screen.findByText('Better')).toBeTruthy();
    expect(screen.getByText(/AI suggestion. Review it before you use it./)).toBeTruthy();
    expect(mockPost).toHaveBeenCalledWith('/api/ai/assist', {
      operation: 'improve-draft',
      text: 'my draft',
      platform: 'X',
      characterLimit: 280,
    });
    expect(onAccept).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Use this' }));
    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(onAccept).toHaveBeenCalledWith('Better');
    expect(screen.queryByText('Better')).toBeNull();
  });

  test('"Dismiss" clears the suggestion without calling onAccept', async () => {
    mockGet.mockResolvedValue({ available: true });
    mockPost.mockResolvedValue({ operation: 'improve-draft', suggestion: 'Better', model: 'm' });
    const onAccept = renderAssist();

    const button = (await screen.findByRole('button', {
      name: /improve my draft/i,
    })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await screen.findByText('Better');

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Better')).toBeNull();
    expect(onAccept).not.toHaveBeenCalled();
  });

  test('an API failure shows an alert and never calls onAccept', async () => {
    mockGet.mockResolvedValue({ available: true });
    mockPost.mockRejectedValue(new Error('boom'));
    const onAccept = renderAssist();

    const button = (await screen.findByRole('button', {
      name: /improve my draft/i,
    })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/could not help/i);
    expect(screen.queryByRole('button', { name: 'Use this' })).toBeNull();
    expect(onAccept).not.toHaveBeenCalled();
  });

  async function clickAndGetAlert(): Promise<string> {
    const button = (await screen.findByRole('button', {
      name: /improve my draft/i,
    })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    return (await screen.findByRole('alert')).textContent ?? '';
  }

  test.each(['AI_DAILY_LIMIT', 'AI_BUDGET_EXCEEDED', 'AI_BUSY'])(
    'shows the server message for %s',
    async code => {
      mockGet.mockResolvedValue({ available: true });
      mockPost.mockRejectedValue({ message: `Server says ${code}`, status: 429, code });
      renderAssist();
      expect(await clickAndGetAlert()).toContain(`Server says ${code}`);
    }
  );

  test.each([
    ['AI_FAILED', 502],
    ['AI_UNAVAILABLE', 503],
    [undefined, 500],
  ])('shows the generic text for code %p', async (code, status) => {
    mockGet.mockResolvedValue({ available: true });
    mockPost.mockRejectedValue({ message: 'internal detail', status, code });
    renderAssist();
    const text = await clickAndGetAlert();
    expect(text).toMatch(/could not help/i);
    expect(text).not.toContain('internal detail');
  });

  test('an actionable code without a message falls back to the generic text', async () => {
    mockGet.mockResolvedValue({ available: true });
    mockPost.mockRejectedValue({ message: '', status: 429, code: 'AI_BUSY' });
    renderAssist();
    expect(await clickAndGetAlert()).toMatch(/could not help/i);
  });

  test('availability is requested once for several instances on one page', async () => {
    mockGet.mockResolvedValue({ available: true });
    render(
      <>
        <AiAssist operation="suggest-title" text="a" label="Suggest a title" onAccept={jest.fn()} />
        <AiAssist
          operation="improve-draft"
          text="a"
          label="Improve my draft"
          onAccept={jest.fn()}
        />
        <AiAssist
          operation="suggest-hashtags"
          text="a"
          label="Suggest hashtags"
          onAccept={jest.fn()}
        />
      </>
    );
    await screen.findByRole('button', { name: 'Suggest hashtags' });
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith('/api/ai/assist');
  });
});
