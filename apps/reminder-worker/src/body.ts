/**
 * A request's body, or null when it is larger than the limit. A sender need
 * not declare a length, so the body is counted as it arrives and reading
 * stops at the limit: nobody can make the worker hold more than that.
 */
export async function readBody(request: Request, maxBytes: number): Promise<Buffer | null> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) return null;
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts, size);
    size += value.byteLength;
    if (size > maxBytes) {
      // Not awaited: the answer need not wait for the sender to stop.
      reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
}
