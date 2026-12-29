import type { Pool } from "pg";

// Repair photos, certificates and sign-up documents (0057 and 0058). The
// database knows what each file is and who may store or open it; the bytes sit
// in private object storage under the file's id and are only ever handed out
// here, one request at a time, after asking the database.

/** The calls made on Cloudflare R2. The local API keeps files in a folder instead. */
export type FileStore = {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: Uint8Array): Promise<unknown>;
  /** Fine when there is nothing under the key. */
  delete(key: string): Promise<unknown>;
};
type Access = { contentType: string; size: number; kind: string };

const FILE_PATH = /^\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
export const fileId = (pathname: string) => FILE_PATH.exec(pathname)?.[1] ?? null;

/** Whether the bytes are what they were said to be, by the marks each kind starts with. */
export function looksLike(contentType: string, bytes: Uint8Array): boolean {
  const starts = (...marks: number[]) => marks.every((mark, index) => bytes[index] === mark);
  if (contentType === "image/jpeg") return starts(0xff, 0xd8, 0xff);
  if (contentType === "image/png") return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  if (contentType === "image/webp") return starts(0x52, 0x49, 0x46, 0x46) && [0x57, 0x45, 0x42, 0x50].every((mark, index) => bytes[8 + index] === mark);
  if (contentType === "application/pdf") return starts(0x25, 0x50, 0x44, 0x46, 0x2d);
  return false;
}

/** At most `limit` bytes of a request, or null once there are more: a length header can't be trusted. */
async function readUpTo(request: Request, limit: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get("content-length") ?? 0) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.byteLength;
  }
  return all;
}

/** Stores (PUT) or hands out (GET) one file for a signed-in person. */
export async function homeFile(pool: Pool, store: FileStore, request: Request, id: string, userId: string, headers: Record<string, string>): Promise<Response> {
  const no = (error: string, status: number) => Response.json({ error }, { status, headers });
  const storing = request.method === "PUT";
  if (!storing && request.method !== "GET") return no("Method not allowed", 405);
  const { rows } = await pool.query<{ access: Access | null }>("SELECT commune_private.home_file_access($1, $2, $3) AS access", [id, userId, storing]);
  const access = rows[0]?.access;
  // The same answer whether it isn't theirs or isn't there.
  if (!access) return no("File not found", 404);
  if (storing) {
    const bytes = await readUpTo(request, access.size);
    if (!bytes) return no("That file is bigger than you said", 413);
    if (bytes.byteLength !== access.size || !looksLike(access.contentType, bytes)) return no("That file couldn’t be read. Try another one.", 400);
    await store.put(id, bytes);
    await pool.query("SELECT commune_private.home_file_stored($1)", [id]);
    return Response.json({ stored: true }, { headers });
  }
  const file = await store.get(id);
  if (!file) return no("File not found", 404);
  return new Response(await file.arrayBuffer(), {
    headers: {
      ...headers,
      "Content-Type": access.contentType,
      "Content-Disposition": "attachment",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

/**
 * Erases the bytes of files the database has already let go of (0061): papers
 * and unused uploads of people who deleted their account. One that fails stays
 * listed for the next sweep.
 */
export async function eraseHomeFiles(pool: Pool, store: FileStore): Promise<void> {
  const { rows } = await pool.query<{ id: string }>("SELECT id FROM commune_private.home_files_to_erase ORDER BY since, id LIMIT 200");
  for (const { id } of rows) {
    try {
      await store.delete(id);
      await pool.query("SELECT commune_private.home_file_erased($1)", [id]);
    } catch (error) {
      console.error("Erasing a file failed", error);
    }
  }
}
