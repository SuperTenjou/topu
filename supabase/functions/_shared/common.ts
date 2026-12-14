// Shared helpers for the Edge Functions.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Service-role client: bypasses RLS. Only ever used on the server. */
export function adminClient(): SupabaseClient {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );
}

/** Today's date in Malaysia (UTC+8, no daylight saving), as YYYY-MM-DD. */
export function todayMY(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round(
    (Date.parse(toIso + "T00:00:00Z") - Date.parse(fromIso + "T00:00:00Z")) / 86_400_000,
  );
}

// ---------- Web Push ----------

let serverPromise: Promise<webpush.ApplicationServer> | null = null;

function appServer(): Promise<webpush.ApplicationServer> {
  if (!serverPromise) {
    serverPromise = (async () => {
      const raw = Deno.env.get("VAPID_KEYS_JSON");
      if (!raw) throw new Error("VAPID_KEYS_JSON secret is missing");
      const vapidKeys = await webpush.importVapidKeys(JSON.parse(raw), { extractable: false });
      return await webpush.ApplicationServer.new({
        contactInformation: "mailto:" + (Deno.env.get("VAPID_CONTACT_EMAIL") ?? "admin@example.com"),
        vapidKeys,
      });
    })();
  }
  return serverPromise;
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string; // path inside the app to open on tap, e.g. "./#letters"
  tag?: string;
}

/** Sends a push to every installed app belonging to 'her' or 'him'. Returns how many got it. */
export async function pushToRole(
  db: SupabaseClient,
  role: "her" | "him",
  payload: PushPayload,
): Promise<number> {
  const { data: people, error: e1 } = await db.from("profiles").select("id").eq("role", role);
  if (e1) throw e1;
  const ids = (people ?? []).map((p) => p.id);
  if (ids.length === 0) return 0;

  const { data: subs, error: e2 } = await db
    .from("push_subscriptions")
    .select("id, subscription")
    .in("user_id", ids);
  if (e2) throw e2;

  const server = await appServer();
  let delivered = 0;
  for (const row of subs ?? []) {
    try {
      const subscriber = server.subscribe(row.subscription);
      await subscriber.pushTextMessage(JSON.stringify(payload), {
        ttl: 60 * 60 * 24,
        urgency: webpush.Urgency.High,
      });
      delivered++;
    } catch (err) {
      const status = err instanceof webpush.PushMessageError ? err.response.status : 0;
      if (status === 404 || status === 410) {
        // The phone removed the app or turned notifications off: forget it.
        await db.from("push_subscriptions").delete().eq("id", row.id);
      } else {
        console.error("push failed", status, String(err));
      }
    }
  }
  return delivered;
}

/**
 * Claims a one-time key. Returns true the first time, false if this
 * notification was already sent (so the daily job never double-sends).
 */
export async function claimOnce(db: SupabaseClient, key: string): Promise<boolean> {
  const { error } = await db.from("notification_log").insert({ key });
  if (!error) return true;
  if (error.code === "23505") return false; // already sent
  throw error;
}
