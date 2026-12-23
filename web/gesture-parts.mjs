// Pages emits same-origin gzip parts for the two large vision downloads.
// Verification and persistent storage of the reconstructed bytes stay with
// createGestureTaskLoader. Use the original asset on hosts without parts.
export const PART_BYTES = 256 * 1024;
export const partPath = (sha256, index) => `/vision-parts/${sha256}/${PART_BYTES}-${index}.bin`;

export function fetchVisionAsset(url, options, asset, {
  enabled = globalThis.document?.documentElement.hasAttribute('data-vision-parts'),
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!enabled || !asset || !globalThis.DecompressionStream || !AbortSignal.any || !AbortSignal.timeout) {
    return fetchImpl(url, options);
  }
  const cancelled = new AbortController();
  const signal = AbortSignal.any([options.signal, cancelled.signal]);
  const count = Math.ceil(asset.bytes / PART_BYTES);
  let index = 0;
  async function download(part) {
    const path = new URL(partPath(asset.sha256, part), url);
    const expected = Math.min(PART_BYTES, asset.bytes - part * PART_BYTES);
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      try {
        const response = await fetchImpl(path.href, {
          ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(14000)]),
          cache: attempt ? 'reload' : 'default',
        });
        if (!response.ok || !response.body) throw Error('Missing vision part');
        const decoded = response.body.pipeThrough(new DecompressionStream('gzip'));
        const bytes = new Uint8Array(await new Response(decoded).arrayBuffer());
        if (bytes.byteLength !== expected) throw Error('Incomplete vision part');
        return bytes;
      } catch (error) {
        if (attempt === 2 || signal.aborted) throw error;
      }
    }
  }
  // Limit in-flight requests. Consume in source order even on slow connections.
  return new Response(new ReadableStream({
    async pull(controller) {
      try {
        const pending = [];
        while (index < count && pending.length < 3) pending.push(download(index++));
        const group = await Promise.all(pending);
        signal.throwIfAborted();
        for (const chunk of group) controller.enqueue(chunk);
        if (index === count) controller.close();
      } catch (error) {
        cancelled.abort();
        controller.error(error);
      }
    },
    cancel() { cancelled.abort(); },
  }));
}
