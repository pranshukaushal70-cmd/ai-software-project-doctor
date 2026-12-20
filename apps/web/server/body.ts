import "server-only";
import { AppError } from "@pd/shared";

/** Count actual streamed bytes; Content-Length alone does not bound chunked requests. */
export async function readBoundedBody(request: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || !Number.isSafeInteger(Number(declared)))) {
    throw new AppError("VALIDATION_ERROR", "Invalid Content-Length header");
  }
  if (declared !== null && Number(declared) > maxBytes) throw new AppError("PAYLOAD_TOO_LARGE", "Request body exceeds the size limit");
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        // Do not wait for an untrusted producer's cancellation callback.
        void reader.cancel().catch(() => undefined);
        throw new AppError("PAYLOAD_TOO_LARGE", "Request body exceeds the size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readBoundedFormData(request: Request, maxBytes: number): Promise<FormData> {
  const body = await readBoundedBody(request, maxBytes);
  try {
    return await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch {
    throw new AppError("VALIDATION_ERROR", "Request body must be valid multipart form data");
  }
}
