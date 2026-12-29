import type { Pool } from "pg";
import type { FileStore } from "./homeFiles.ts";

// The page a plumber opens from a landlord's link (0061), at /job/<link> in the
// web app. They have no account: the link is the only key, the database says
// what it opens, and nothing about it is ever cached.

const JOB_PATH = /^\/jobs\/([0-9a-f]{64})(\/photo)?$/;
export function jobPath(pathname: string): { token: string; photo: boolean } | null {
  const found = JOB_PATH.exec(pathname);
  return found ? { token: found[1]!, photo: !!found[2] } : null;
}

type Job = { photo?: { id: string; contentType: string } | null } & Record<string, unknown>;
/** The photo's own id is the store's key, so the page is told only that there is one. */
const shown = (job: Job) => ({ ...job, photo: !!job.photo });

/** `answered` is true when they booked it or fixed it, so there is news to send. */
export async function repairJob(pool: Pool, store: FileStore | null, request: Request, { token, photo }: { token: string; photo: boolean }, headers: Record<string, string>): Promise<{ response: Response; answered: boolean }> {
  const kept = { ...headers, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
  const say = (body: unknown, status = 200) => ({ response: Response.json(body, { status, headers: kept }), answered: false });
  const ended = () => say({ error: "This link has ended." }, 404);
  if (request.method === "POST" && !photo) {
    const text = await request.text();
    let input: { version?: unknown; fixed?: unknown; on?: unknown; from?: unknown };
    try { input = JSON.parse(text.length > 1024 ? "" : text) as typeof input; } catch { return say({ error: "That couldn’t be read. Try again." }, 400); }
    const { version, fixed, on, from } = input ?? {};
    const booking = typeof on === "string" && /^\d{4}-\d{2}-\d{2}$/.test(on) && Number.isInteger(from);
    if (!Number.isInteger(version) || (fixed !== true && !booking)) return say({ error: "Choose a day and a time." }, 400);
    try {
      const { rows } = await pool.query<{ job: Job }>("SELECT commune_private.answer_repair_job($1, $2, $3, $4, $5) AS job", [token, version, fixed === true, fixed === true ? null : on, fixed === true ? null : from]);
      return { ...say(shown(rows[0]!.job)), answered: true };
    } catch (error) {
      const { code, message } = error as { code?: string; message?: string };
      if (code === "P0002") return ended();
      if (code === "P0001") return say({ error: "The landlord has changed this job. Look again.", changed: true }, 409);
      if (code === "22023") return say({ error: message }, 400);
      if (code === "22008" || code === "22007") return say({ error: "Choose a day and a time." }, 400);
      throw error;
    }
  }
  if (request.method !== "GET") return say({ error: "Method not allowed" }, 405);
  const { rows } = await pool.query<{ job: Job | null }>("SELECT commune_private.repair_job($1) AS job", [token]);
  const job = rows[0]?.job;
  if (!job) return ended();
  if (!photo) return say(shown(job));
  const file = job.photo ? await store?.get(job.photo.id) : null;
  if (!file) return say({ error: "The photo couldn’t be opened." }, 404);
  return { answered: false, response: new Response(await file.arrayBuffer(), { headers: { ...kept, "Content-Type": job.photo!.contentType, "Content-Disposition": "attachment", "Content-Security-Policy": "default-src 'none'; sandbox" } }) };
}
