/**
 * @jest-environment node
 */
import { describe, expect, test } from '@jest/globals';
import { limitStream, RequestTooLargeError } from '../../lib/media/request';

function chunks(sizes: number[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= sizes.length) {
        controller.close();
        return;
      }
      controller.enqueue(new Uint8Array(sizes[index]));
      index += 1;
    },
  });
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<number> {
  const reader = stream.getReader();
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return total;
    total += value.byteLength;
  }
}

describe('limitStream', () => {
  test('passes a body within the limit through unchanged', async () => {
    const limited = limitStream(chunks([400, 400]), 1_000);
    await expect(readAll(limited.stream)).resolves.toBe(800);
    expect(limited.exceeded()).toBe(false);
  });

  test('fails the stream as soon as the body passes the limit', async () => {
    const limited = limitStream(chunks([600, 600, 600]), 1_000);
    await expect(readAll(limited.stream)).rejects.toBeInstanceOf(RequestTooLargeError);
    expect(limited.exceeded()).toBe(true);
  });
});
