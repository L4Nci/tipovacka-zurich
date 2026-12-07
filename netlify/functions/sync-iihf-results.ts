import { getSupabaseAdmin } from "../../server/lib/supabaseAdmin.ts";
import { runIihfResultSync } from "../../server/lib/iihfResultSync.ts";

// POST /.netlify/functions/sync-iihf-results  (hlavička Authorization: Bearer <RESULT_SYNC_SECRET>)
// Výchozí je dry-run. Zápis jen s tělem {"apply": true}.
type NetlifyEvent = { httpMethod?: string; headers?: Record<string, string | undefined>; body?: string | null };

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode, headers: { "content-type": "application/json" }, body: JSON.stringify(body)
});

export const handler = async (event: NetlifyEvent) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  const expected = process.env.RESULT_SYNC_SECRET;
  if (!expected) return json(503, { error: "RESULT_SYNC_SECRET is not configured." });
  const header = Object.entries(event.headers || {}).find(([key]) => key.toLowerCase() === "authorization")?.[1] || "";
  const provided = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!provided || provided !== expected) return json(401, { error: "Unauthorized result sync request." });

  let body: Record<string, unknown> = {};
  try { body = event.body ? JSON.parse(event.body) : {}; } catch { body = {}; }

  try {
    const result = await runIihfResultSync(getSupabaseAdmin(), { apply: body.apply === true });
    return json(200, result);
  } catch (error: any) {
    console.error("IIHF result sync error:", error);
    return json(500, { error: "IIHF result sync failed: " + (error?.message || "unknown"), wrote_to_db: false });
  }
};
