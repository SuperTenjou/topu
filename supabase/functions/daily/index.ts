// Runs once every morning (called by cron-job.org).
// Sends whatever is due today, and its database reads keep the
// free Supabase project from being paused for inactivity.
import {
  addDays,
  adminClient,
  claimOnce,
  daysBetween,
  json,
  pushToRole,
  todayMY,
} from "../_shared/common.ts";

const MEETUP_MILESTONES = [30, 14, 7, 3, 1, 0];

function defaultMeetupText(days: number): string {
  if (days === 0) return "Today is the day. See you soon!";
  if (days === 1) return "Tomorrow! One more sleep.";
  return `${days} days until we meet.`;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("x-cron-secret") !== secret) {
    return json({ error: "unauthorized" }, 401);
  }

  const db = adminClient();
  const today = todayMY();
  const report: string[] = [];

  // Keep-alive: a real write, so the project always counts as active.
  await db.from("notification_log").upsert({ key: "heartbeat", sent_at: new Date().toISOString() });

  // 1. Scheduled notes that are due.
  const { data: due } = await db
    .from("notes")
    .select("id")
    .eq("mode", "scheduled")
    .is("sent_at", null)
    .lte("send_on", today);
  for (const note of due ?? []) {
    await db.from("notes").update({ sent_at: new Date().toISOString() }).eq("id", note.id);
    await pushToRole(db, "her", {
      title: "Efey left you a note",
      body: "Open Topu to read it.",
      url: "./#letters",
      tag: `note-${note.id}`,
    });
    report.push(`scheduled note ${note.id}`);
  }

  // 2. Period reminders, from her predicted dates.
  const { data: herRows } = await db.from("profiles").select("id").eq("role", "her");
  const herId = herRows?.[0]?.id;
  const { data: f } = herId
    ? await db.from("cycle_forecast").select("*").eq("user_id", herId).maybeSingle()
    : { data: null };

  if (f?.window_start) {
    const ws = f.window_start as string;
    // Her current period counts as "started" if it began on or after the window's cycle.
    const periodOngoing = f.period_start &&
      daysBetween(f.period_start, today) >= 0 &&
      daysBetween(f.period_start, today) < (f.period_length ?? 5) &&
      (!f.period_end || daysBetween(today, f.period_end) >= 0);

    if (!periodOngoing && today === addDays(ws, -3) && await claimOnce(db, `heads-up-3-${ws}`)) {
      await pushToRole(db, "her", {
        title: "Heads up 🌸",
        body: "Your period might start in about 3 days. Good time to pack your kit.",
        url: "./",
        tag: "cycle",
      });
      if (f.share_heads_up) {
        await pushToRole(db, "him", {
          title: "Heads up for Zarifah",
          body: "Her period might start in about 3 days. Extra kindness recommended.",
          url: "./",
          tag: "cycle",
        });
      }
      report.push("heads-up 3 days");
    }

    if (!periodOngoing && today === ws && await claimOnce(db, `window-${ws}`)) {
      await pushToRole(db, "her", {
        title: "Your window starts today",
        body: "It could start any day this week. Be gentle with yourself.",
        url: "./",
        tag: "cycle",
      });
      report.push("window start");
    }

    // 3. One note from the "period days" pool on each period day.
    if (periodOngoing && await claimOnce(db, `pool-${today}`)) {
      const { data: pool } = await db
        .from("notes")
        .select("id")
        .eq("mode", "period")
        .is("sent_at", null)
        .order("created_at", { ascending: true })
        .limit(1);
      if (pool && pool.length) {
        await db.from("notes").update({ sent_at: new Date().toISOString() }).eq("id", pool[0].id);
        await pushToRole(db, "her", {
          title: "A note for today",
          body: "Efey wrote you something. Open Topu to read it.",
          url: "./#letters",
          tag: `note-${pool[0].id}`,
        });
        report.push(`period note ${pool[0].id}`);
      }
    }
  }

  // 4. Meetup countdown milestones (to both of you).
  const { data: meetups } = await db
    .from("meetups")
    .select("*")
    .gte("meet_on", today)
    .order("meet_on", { ascending: true })
    .limit(1);
  const m = meetups?.[0];
  if (m) {
    const days = daysBetween(today, m.meet_on);
    if (MEETUP_MILESTONES.includes(days) && await claimOnce(db, `meetup-${m.id}-${days}`)) {
      const custom = (m.messages ?? {})[String(days)];
      const body = (custom && String(custom).trim()) || defaultMeetupText(days);
      const title = days === 0 ? "It's meetup day" : `${days} day${days === 1 ? "" : "s"} to go`;
      await pushToRole(db, "her", { title, body, url: "./", tag: "meetup" });
      await pushToRole(db, "him", { title, body, url: "./", tag: "meetup" });
      report.push(`meetup ${days}`);
    }
  }

  return json({ ok: true, today, sent: report });
});
