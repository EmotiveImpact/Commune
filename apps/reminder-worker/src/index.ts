import { attachDatabasePool } from "@neon/functions";
import { Pool } from "pg";
import { createWorker } from "./worker.ts";

// The Neon Function entry. src/cloudflare.ts is the Cloudflare Worker entry;
// both run the same sender, src/worker.ts.

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const connectionUrl = new URL(databaseUrl);
// The Neon-injected URL currently uses sslmode=require. pg treats that as
// verify-full today but warns that a future major version will weaken it.
// Pin certificate and hostname verification explicitly for hosted Neon only;
// disposable local PostgreSQL test URLs must remain unchanged.
if (connectionUrl.hostname.endsWith(".neon.tech")) {
  connectionUrl.searchParams.set("sslmode", "verify-full");
}
const pool = new Pool({ connectionString: connectionUrl.toString(), max: 5 });
attachDatabasePool(pool);
const worker = createWorker(pool, process.env);

export default {
  async fetch(request: Request): Promise<Response> {
    const response = await worker.route(request);
    if (response) return response;
    // Neon strips client-set X-Neon-* headers before invoking a Function.
    // Only the platform's scheduled trigger can supply this header.
    if (new URL(request.url).pathname !== "/" || request.method !== "POST" ||
        !request.headers.get("x-neon-trigger-invocation-id")) {
      return new Response("Forbidden", { status: 403 });
    }
    const result = await worker.sweep();
    if (!result) return new Response("Mail provider not configured", { status: 503 });
    return Response.json({ processed: result.processed, pruned: result.pruned });
  },
};
