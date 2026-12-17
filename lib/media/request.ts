export class RequestTooLargeError extends Error {}

/**
 * Parses the multipart body while counting its bytes, so a request without a
 * Content-Length header can't be read past the limit before the size check.
 */
export async function readLimitedFormData(
  request: Request,
  contentType: string,
  maxBytes: number
): Promise<FormData> {
  if (!request.body) throw new Error('The request has no body');
  const limited = limitStream(request.body, maxBytes);
  try {
    return await new Response(limited.stream, {
      headers: { 'content-type': contentType },
    }).formData();
  } catch (error: unknown) {
    if (limited.exceeded()) throw new RequestTooLargeError('The upload is too large');
    throw error;
  }
}

/** Passes a byte stream through, failing it once more than `maxBytes` have arrived. */
export function limitStream(
  body: ReadableStream<Uint8Array>,
  maxBytes: number
): { stream: ReadableStream<Uint8Array>; exceeded: () => boolean } {
  let received = 0;
  const reader = body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel();
        controller.error(new RequestTooLargeError('The upload is too large'));
        return;
      }
      controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return { stream, exceeded: () => received > maxBytes };
}
