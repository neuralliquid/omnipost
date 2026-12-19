import { act, renderHook } from '@testing-library/react';
import { DEFAULT_ACTION_ERROR, getErrorMessage, useAsyncAction } from '@/hooks/useAsyncAction';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('getErrorMessage', () => {
  test('uses the message of an Error, or a thrown string', () => {
    expect(getErrorMessage(new Error('Server said no'))).toBe('Server said no');
    expect(getErrorMessage('Offline')).toBe('Offline');
  });

  test('falls back when there is nothing readable', () => {
    expect(getErrorMessage({ code: 500 })).toBe(DEFAULT_ACTION_ERROR);
    expect(getErrorMessage(new Error('  '), 'Could not save')).toBe('Could not save');
  });
});

describe('useAsyncAction', () => {
  test('moves from pending to success and returns the data', async () => {
    const pending = deferred<string>();
    const onSuccess = jest.fn();
    const { result } = renderHook(() => useAsyncAction(() => pending.promise, { onSuccess }));

    expect(result.current.status).toBe('idle');

    let runPromise!: Promise<unknown>;
    act(() => {
      runPromise = result.current.run();
    });
    expect(result.current.status).toBe('pending');
    expect(result.current.isPending).toBe(true);

    await act(async () => {
      pending.resolve('saved');
      await runPromise;
    });

    await expect(runPromise).resolves.toEqual({ status: 'success', data: 'saved' });
    expect(result.current.status).toBe('success');
    expect(result.current.data).toBe('saved');
    expect(result.current.error).toBeNull();
    expect(onSuccess).toHaveBeenCalledWith('saved');
  });

  test('keeps a readable error when the action fails', async () => {
    const onError = jest.fn();
    const { result } = renderHook(() =>
      useAsyncAction(
        async () => {
          throw new Error('Could not delete the campaign');
        },
        { onError }
      )
    );

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.run();
    });

    expect(outcome).toEqual({ status: 'error', error: 'Could not delete the campaign' });
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('Could not delete the campaign');
    expect(onError).toHaveBeenCalledWith('Could not delete the campaign', expect.any(Error));
  });

  test('ignores a second run while the first is still pending', async () => {
    const pending = deferred<number>();
    const action = jest.fn(() => pending.promise);
    const { result } = renderHook(() => useAsyncAction(action));

    let first!: Promise<unknown>;
    let second!: Promise<unknown>;
    act(() => {
      first = result.current.run();
      second = result.current.run();
    });

    await expect(second).resolves.toEqual({ status: 'busy' });
    expect(action).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(1);
      await first;
    });
    expect(result.current.status).toBe('success');
  });

  test('passes arguments through to the action', async () => {
    const action = jest.fn(async (id: string, count: number) => `${id}:${count}`);
    const { result } = renderHook(() => useAsyncAction(action));

    await act(async () => {
      await result.current.run('abc', 2);
    });

    expect(action).toHaveBeenCalledWith('abc', 2);
    expect(result.current.data).toBe('abc:2');
  });

  test('drops the result of a run that was reset', async () => {
    const pending = deferred<string>();
    const onSuccess = jest.fn();
    const { result } = renderHook(() => useAsyncAction(() => pending.promise, { onSuccess }));

    let runPromise!: Promise<unknown>;
    act(() => {
      runPromise = result.current.run();
    });
    act(() => {
      result.current.reset();
    });

    await act(async () => {
      pending.resolve('late');
      await runPromise;
    });

    await expect(runPromise).resolves.toEqual({ status: 'superseded' });
    expect(result.current.status).toBe('idle');
    expect(result.current.data).toBeUndefined();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  test('does not update state after unmount', async () => {
    const pending = deferred<string>();
    const onSuccess = jest.fn();
    const { result, unmount } = renderHook(() =>
      useAsyncAction(() => pending.promise, { onSuccess })
    );

    let runPromise!: Promise<unknown>;
    act(() => {
      runPromise = result.current.run();
    });
    unmount();

    pending.resolve('late');
    await expect(runPromise).resolves.toEqual({ status: 'superseded' });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  test('clearError goes back to idle without losing the last data', async () => {
    let shouldFail = false;
    const { result } = renderHook(() =>
      useAsyncAction(async () => {
        if (shouldFail) throw new Error('Nope');
        return 'first';
      })
    );

    await act(async () => {
      await result.current.run();
    });
    shouldFail = true;
    await act(async () => {
      await result.current.run();
    });
    expect(result.current.error).toBe('Nope');

    act(() => {
      result.current.clearError();
    });
    expect(result.current.status).toBe('idle');
    expect(result.current.error).toBeNull();
    expect(result.current.data).toBe('first');
  });
});
