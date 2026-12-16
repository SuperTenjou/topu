// Instant actions from the apps (signed-in users only):
//   her: ping ("Need you"), period_started
//   him: send_note, letter_added, test
//   both: test (sends a test notification to yourself)
import { adminClient, claimOnce, corsHeaders, json, pushToRole, todayMY } from "../_shared/common.ts";

const PING_TEXT: Record<string, string> = {
  cramps: "Zarifah has cramps and could use you right now.",
  craving: "Zarifah is craving something. Food delivery hero time?",
  miss_you: "Zarifah misses you.",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // Who is calling? (the app sends the signed-in user's token)
  const db = adminClient();
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = token ? await db.auth.getUser(token) : { data: { user: null } };
  if (!user) return json({ error: "not signed in" }, 401);

  const { data: profile } = await db.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const role = profile?.role as "her" | "him" | undefined;
  if (!role) return json({ error: "this account is not linked yet" }, 403);

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad request" }, 400);
  }
  const action = String(body.action ?? "");

  try {
    if (action === "test") {
      const n = await pushToRole(db, role, {
        title: "Notifications are on",
        body: "This is how reminders will look.",
        url: "./",
        tag: "test",
      });
      return json({ ok: true, delivered: n });
    }

    if (action === "trip_update") {
      // Tell the other person what was added to the trip.
      const what = String(body.what ?? "").slice(0, 120);
      const where = body.kind === "place" ? "places to go" : body.kind === "idea" ? "ideas" : body.kind === "pack" ? "packing list" : "trip plan";
      const who = role === "her" ? "Zarifah" : "Efey";
      const n = await pushToRole(db, role === "her" ? "him" : "her", {
        title: `${who} added to the ${where}`,
        body: what || "Open the Trip tab to see it.",
        url: "./#trip",
        tag: "trip",
      });
      return json({ ok: true, delivered: n });
    }

    if (role === "her" && action === "ping") {
      const kind = String(body.kind ?? "");
      if (!(kind in PING_TEXT)) return json({ error: "unknown kind" }, 400);
      const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";
      const { error } = await db.from("pings").insert({ kind, note: note || null });
      if (error) throw error;
      const n = await pushToRole(db, "him", {
        title: kind === "miss_you" ? "💗 Miss you" : kind === "cramps" ? "Cramps" : "Craving",
        body: note ? `${PING_TEXT[kind]} "${note}"` : PING_TEXT[kind],
        url: "./",
        tag: "ping",
      });
      return json({ ok: true, delivered: n });
    }

    if (role === "her" && action === "period_started") {
      const today = todayMY();
      // Deliver one note from the period pool right away (daily job skips today).
      if (await claimOnce(db, `pool-${today}`)) {
        const { data: pool } = await db
          .from("notes").select("id").eq("mode", "period").is("sent_at", null)
          .order("created_at", { ascending: true }).limit(1);
        if (pool && pool.length) {
          await db.from("notes").update({ sent_at: new Date().toISOString() }).eq("id", pool[0].id);
        }
      }
      const { data: f } = await db.from("cycle_forecast").select("share_heads_up, share_full")
        .eq("user_id", user.id).maybeSingle();
      if (f?.share_heads_up || f?.share_full) {
        await pushToRole(db, "him", {
          title: "Zarifah's period started",
          body: "Remind her: pads, painkillers, warm water. Be extra sweet today.",
          url: f.share_full ? "./#cycle" : "./",
          tag: "cycle",
        });
      }
      return json({ ok: true });
    }

    if (role === "him" && action === "send_note") {
      const id = Number(body.id);
      const { data: note, error } = await db.from("notes")
        .update({ sent_at: new Date().toISOString() })
        .eq("id", id).is("sent_at", null).select("id").maybeSingle();
      if (error) throw error;
      if (!note) return json({ error: "note not found or already sent" }, 404);
      const n = await pushToRole(db, "her", {
        title: "Efey left you a note",
        body: "Open Topu to read it.",
        url: "./#letters",
        tag: `note-${id}`,
      });
      return json({ ok: true, delivered: n });
    }

    if (role === "him" && action === "letter_added") {
      const title = String(body.title ?? "").slice(0, 120);
      const n = await pushToRole(db, "her", {
        title: "A new letter is waiting",
        body: title ? `"${title}"` : "Open Topu to see it.",
        url: "./#letters",
        tag: "letter",
      });
      return json({ ok: true, delivered: n });
    }

    return json({ error: "unknown action" }, 400);
  } catch (err) {
    console.error(err);
    return json({ error: "server error" }, 500);
  }
});
