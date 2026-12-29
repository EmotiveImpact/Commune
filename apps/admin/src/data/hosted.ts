import { createClient } from "@neondatabase/neon-js";
import { CallError } from "./source";

// Neon Auth and its Data API, as apps/web/src/live/neon.ts uses them. The
// browser only ever holds public addresses and the signed-in person's session.
const authUrl = import.meta.env.VITE_NEON_AUTH_URL?.trim() as string | undefined;
const workerUrl = import.meta.env.VITE_REMINDER_FUNCTION_URL?.trim() as string | undefined;
const dataUrl = import.meta.env.VITE_NEON_DATA_API_URL?.trim() as string | undefined;

function client() {
  if (!authUrl || !dataUrl) throw new CallError("This build has no Neon addresses", 503);
  for (const address of [authUrl, dataUrl]) if (new URL(address).protocol !== "https:") throw new CallError("Neon addresses must use https", 503);
  return createClient({ auth: { url: authUrl }, dataApi: { url: dataUrl } });
}
let made: ReturnType<typeof client> | undefined;
const neon = () => (made ??= client());

const STATUS: Record<string, number> = { "28000": 401, "42501": 403, "22023": 400, "22P02": 400, "23514": 400, P0001: 409, P0002: 410 };
function refuse(error: unknown): never {
  const { code = "", message, status } = error as { code?: string; message?: string; status?: number };
  throw new CallError(message || "That didn’t work. Try again.", STATUS[code] ?? status ?? 502);
}

export async function callHosted(name: string, args: Record<string, unknown>): Promise<unknown> {
  const session = await neon().auth.getSession();
  if (session.error || !session.data?.user) throw new CallError("Sign in to carry on.", 401);
  const answer = await neon().rpc(name, args);
  if (answer.error) refuse(answer.error);
  // Tells a landlord at once. The email worker's timer sends any that this misses.
  if (name === "decide_operator") void askWorker("/dispatch-operator", "POST").catch(() => undefined);
  return answer.data;
}
async function askWorker(path: string, method: "GET" | "POST"): Promise<Response> {
  if (!workerUrl || new URL(workerUrl).protocol !== "https:") throw new CallError("Files are not switched on yet.", 503);
  const session = await neon().auth.getSession(), token = session.data?.session?.token;
  if (session.error || !token) throw new CallError("Sign in to carry on.", 401);
  return fetch(new URL(path, workerUrl), { method, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
}
export const hostedFile = (id: string) => askWorker(`/files/${id}`, "GET");
export async function signInHosted(email: string, password: string): Promise<void> {
  const answer = await neon().auth.signIn.email({ email, password });
  if (answer.error) refuse(answer.error);
}
export async function signOutHosted(): Promise<void> {
  const answer = await neon().auth.signOut();
  if (answer.error) refuse(answer.error);
}
