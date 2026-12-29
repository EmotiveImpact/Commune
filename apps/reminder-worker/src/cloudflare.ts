import { Pool } from "pg";
import type { FileStore } from "./homeFiles.ts";
import { type Flags, markRetryDue, tick } from "./timer.ts";
import { createWorker, type WorkerEnv } from "./worker.ts";

// The Cloudflare Worker entry. src/index.ts is the Neon Function entry; both
// run the same sender, src/worker.ts.
//
// An email goes when the app asks for it (/dispatch, /invite). The timer is
// only a safety net: src/timer.ts decides when it may open the database.
//
// This module exports the Worker and nothing else: Cloudflare reads every
// export of a Worker's main module as a handler.

type CloudflareEnv = {
  /** Hyperdrive's pooled route to the database. Query caching must be off. */
  HYPERDRIVE: { connectionString: string };
  EMAIL_FLAGS: Flags;
  /** The private R2 bucket for repair photos and certificates, once it exists. */
  HOME_FILES?: FileStore;
  [setting: string]: unknown;
};

type Context = { waitUntil(promise: Promise<unknown>): void };

function settings(env: CloudflareEnv): WorkerEnv {
  const values: WorkerEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (typeof value === "string") values[name] = value;
  }
  return values;
}

// A pool per request: a connection cannot outlive the request that opened it.
// Hyperdrive keeps the real connections, so this is cheap, and nothing is
// opened until the first query.
function connect(env: CloudflareEnv): Pool {
  return new Pool({ connectionString: env.HYPERDRIVE.connectionString, max: 3 });
}

export default {
  async fetch(request: Request, env: CloudflareEnv, context: Context): Promise<Response> {
    const pool = connect(env);
    const worker = createWorker(pool, settings(env), env.HOME_FILES ?? null);
    try {
      // Nothing over HTTP starts a sweep here: only the timer below does.
      return await worker.route(request) ?? new Response("Not found", { status: 404 });
    } catch (error) {
      console.error("Email worker request failed", error);
      return new Response("Something went wrong", { status: 500 });
    } finally {
      if (worker.retryDue) context.waitUntil(markRetryDue(env.EMAIL_FLAGS, Date.now()));
      context.waitUntil(pool.end());
    }
  },

  async scheduled(controller: { scheduledTime: number }, env: CloudflareEnv): Promise<void> {
    const outcome = await tick(env.EMAIL_FLAGS, controller.scheduledTime, async () => {
      const pool = connect(env);
      try {
        return await createWorker(pool, settings(env), env.HOME_FILES ?? null).sweep();
      } finally {
        await pool.end();
      }
    });
    if (outcome === "swept") console.log("Email sweep ran");
  },
};
