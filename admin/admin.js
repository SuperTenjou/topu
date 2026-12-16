// Topu Admin: Efey's control panel
import { CONFIG } from "../shared/config.js";
import {
  $, $$, esc, plural, toast, fmt, todayISO, addDays, diffDays,
  openSheet, sheetHead, loadingHTML, stateHTML, isConfigured, makeClient, getRole,
  callNotify, pushStatus, enablePush, disablePush, registerSW, ICONS,
} from "../shared/core.js";
import { createTrip } from "../shared/trip.js";
import { createSpend } from "../shared/spend.js";
import { createVault } from "../shared/vault.js";
import { createNav } from "../shared/nav.js";
import { createHerCycle } from "./hercycle.js";

const HER = CONFIG.HER_NAME;
const MILESTONES = [30, 14, 7, 3, 1, 0];
const PING = { cramps: ["🥺", "Cramps"], craving: ["🍜", "Craving"], miss_you: ["💗", "Misses you"] };

let sb = null, me = null;
const data = { notes: null, letters: null, meetups: null, pings: null, loading: false, error: false };

async function refresh() {
  data.loading = true; data.error = false; render();
  try {
    const [n, l, m, p] = await Promise.all([
      sb.from("notes").select("*").order("created_at", { ascending: false }).limit(200),
      sb.from("letters").select("*").order("created_at", { ascending: false }),
      sb.from("meetups").select("*").order("meet_on", { ascending: true }),
      sb.from("pings").select("*").order("created_at", { ascending: false }).limit(30),
    ]);
    for (const r of [n, l, m, p]) if (r.error) throw r.error;
    data.notes = n.data; data.letters = l.data; data.meetups = m.data; data.pings = p.data;
  } catch (e) {
    console.warn(e); data.error = true;
  } finally {
    data.loading = false; render();
  }
}
const nextMeetup = () => (data.meetups || []).find((m) => diffDays(todayISO(), m.meet_on) >= 0) || null;

// ---------- screens ----------
const routes = ["home", "cycle", "notes", "letters", "meetup", "trip", "spending", "vault"];
const trip = createTrip({
  sb: () => sb, role: "him", names: { her: CONFIG.HER_NAME, him: CONFIG.HIS_NAME },
  rerender: () => { if (route() === "trip") render(); },
});
const names = { her: CONFIG.HER_NAME, him: CONFIG.HIS_NAME };
const spend = createSpend({ sb: () => sb, role: "him", names, rerender: () => { if (route() === "spending") render(); } });
const vault = createVault({ sb: () => sb, role: "him", names, rerender: () => { if (route() === "vault") render(); } });
const herCycle = createHerCycle({ sb: () => sb, rerender: () => { if (route() === "cycle") render(); }, sendNote: (body) => saveNote(body, "now") });
const shared = { trip, spending: spend, vault, cycle: herCycle };
const started = new Set();
let nav = null;
const route = () => { const h = location.hash.slice(1); return routes.includes(h) ? h : "home"; };

function render() {
  if (!me) return;
  const r = route();
  nav?.refresh();
  const main = $("#main");
  main.className = "screen";
  const mod = shared[r];
  if (mod && !started.has(r)) { started.add(r); mod.load(); }
  main.innerHTML = mod ? mod.view() : { home: viewHome, notes: viewNotes, letters: viewLetters, meetup: viewMeetup }[r]();
  if (mod) mod.bind(main); else bind[r](main);
}

/** Shared wrapper for loading / error states of a list. */
function listState(list, emptyTitle, emptyText) {
  if (list === null && data.loading) return loadingHTML;
  if (list === null || data.error) return stateHTML("Couldn't load", "Check your connection.", `<button class="btn btn-soft" data-retry>Try again</button>`);
  if (!list.length) return stateHTML(emptyTitle, emptyText);
  return null;
}

// ----- Home -----
function countdownHTML() {
  if (data.meetups === null) return `<div class="countdown">${data.error ? stateHTML("Couldn't load", "") : loadingHTML}</div>`;
  const m = nextMeetup();
  if (!m) return `<div class="countdown"><div class="lbl">No meetup set</div><div class="sub">Add one in the Meetup tab and you'll both get a countdown.</div>
    <p style="margin:12px 0 0"><a class="btn btn-soft" href="#meetup">Set the next meetup</a></p></div>`;
  const days = diffDays(todayISO(), m.meet_on);
  return `<section class="countdown" aria-label="Next meetup">
    <div class="num">${days}</div>
    <div class="lbl">${days === 0 ? `Today you see ${esc(HER)}` : `${days === 1 ? "day" : "days"} until you see ${esc(HER)}`}</div>
    <div class="sub">${esc(fmt.long(m.meet_on))}${m.place ? " · " + esc(m.place) : ""}</div>
    ${days > 0 && days <= 30 ? `<div class="beads" aria-hidden="true">${"<i></i>".repeat(days)}</div>` : ""}
  </section>`;
}

function viewHome() {
  const pings = data.pings;
  const st = listState(pings, "Nothing yet", `When ${HER} taps Cramps, Craving or Miss you, it shows up here.`);
  const pingList = st ?? `<ul class="list">${pings.slice(0, 10).map((p) => `
    <li><div class="row ping-row ${p.seen_at ? "" : "unseen"}">
      <span class="ping-emoji" aria-hidden="true">${PING[p.kind][0]}</span>
      <span class="grow"><span class="row-title">${esc(PING[p.kind][1])}${p.seen_at ? "" : '<span class="visually-hidden">, new</span>'}</span>
        <span class="row-sub">${p.note ? "“" + esc(p.note) + "” · " : ""}${esc(fmt.time(p.created_at))}</span></span>
      ${p.seen_at ? "" : `<button class="btn btn-plain" data-seen="${p.id}">Seen</button>`}
    </div></li>`).join("")}</ul>`;

  return `
    <h1 class="large-title">Hi ${esc(CONFIG.HIS_NAME)}</h1>
    <p class="subtitle">${esc(fmt.long(todayISO()))}</p>
    ${countdownHTML()}
    <h2 class="section-title">From ${esc(HER)}</h2>
    ${pingList}
    <h2 class="section-title">Quick note</h2>
    <form id="quick" class="card">
      <label class="field"><span>Sends to ${esc(HER)} right away</span>
        <textarea class="input" name="body" maxlength="2000" placeholder="Write something sweet" required></textarea></label>
      <p class="error-text" id="quick-err" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">Send to ${esc(HER)} now</button>
    </form>
    <h2 class="section-title">Your notifications</h2>
    <div class="card" id="push-card">${loadingHTML}</div>
    <div style="margin-top:26px;text-align:center"><button class="btn btn-danger" id="signout">Sign out</button></div>`;
}

// ----- Notes -----
function noteStatus(n) {
  if (n.read_at) return `<span class="status read">Read</span>`;
  if (n.sent_at) return `<span class="status sent">Sent</span>`;
  if (n.mode === "scheduled") return `<span class="status waiting">${esc(fmt.dm(n.send_on))}</span>`;
  return `<span class="status waiting">Period days</span>`;
}
function viewNotes() {
  const st = listState(data.notes, "No notes yet", "Write one now, schedule one, or fill the period-days pool.");
  const waiting = (data.notes || []).filter((n) => n.mode === "period" && !n.sent_at).length;
  const list = st ?? `<ul class="list">${data.notes.map((n) => `
    <li><button class="row" data-note="${n.id}"><span class="grow"><span class="note-body">${esc(n.body)}</span>
      <span class="row-sub">${n.sent_at ? "Sent " + esc(fmt.time(n.sent_at)) : n.mode === "scheduled" ? "Will send " + esc(fmt.short(n.send_on)) : "Waiting for her period"}</span></span>
      ${noteStatus(n)}</button></li>`).join("")}</ul>`;
  return `
    <div class="fab-row"><h1 class="large-title">Notes</h1><button class="icon-btn" id="new-note" aria-label="New note">${ICONS.plus}</button></div>
    <p class="subtitle">${plural(waiting, "note")} waiting in the period-days pool. One goes out each period day.</p>
    ${list}`;
}
function openNoteComposer() {
  const tomorrow = addDays(todayISO(), 1);
  const dlg = openSheet(`${sheetHead("New note")}
    <form id="note-form">
      <div class="segmented" role="radiogroup" aria-label="When to send">
        <label><input type="radio" name="mode" value="now" checked><span>Now</span></label>
        <label><input type="radio" name="mode" value="scheduled"><span>On a date</span></label>
        <label><input type="radio" name="mode" value="period"><span>Period days</span></label>
      </div>
      <p class="footnote" id="mode-help" style="margin:-4px 4px 14px"></p>
      <label class="field" id="date-field" hidden><span>Send on (around 8am)</span><input class="input" type="date" name="send_on" min="${tomorrow}" value="${tomorrow}"></label>
      <label class="field"><span>Note</span><textarea class="input" name="body" maxlength="2000" required placeholder="Write it like you'd say it"></textarea></label>
      <p class="error-text" id="note-err" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">Save</button>
    </form>`);
  const form = dlg.querySelector("#note-form");
  const help = {
    now: [`${HER} gets it immediately.`, `Send to ${HER} now`],
    scheduled: ["Goes out on that morning. Nice for birthdays and anniversaries.", "Schedule note"],
    period: ["Saved in a pool. One note is delivered on each of her period days, oldest first.", "Add to the pool"],
  };
  const sync = () => {
    const m = form.mode.value;
    dlg.querySelector("#mode-help").textContent = help[m][0];
    form.querySelector("button[type=submit]").textContent = help[m][1];
    dlg.querySelector("#date-field").hidden = m !== "scheduled";
  };
  form.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener("change", sync));
  sync();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mode = form.mode.value, body = form.body.value.trim(), err = dlg.querySelector("#note-err");
    if (!body) { err.textContent = "Write something first."; return; }
    if (mode === "scheduled" && (!form.send_on.value || diffDays(todayISO(), form.send_on.value) < 1)) { err.textContent = "Pick a date from tomorrow onwards."; return; }
    const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
    try {
      await saveNote(body, mode, form.send_on.value);
      dlg.close();
    } catch { err.textContent = "Couldn't save. Check your connection."; btn.disabled = false; }
  });
}
async function saveNote(body, mode, sendOn) {
  const { data: row, error } = await sb.from("notes").insert({ body, mode, send_on: mode === "scheduled" ? sendOn : null }).select().single();
  if (error) throw error;
  if (mode === "now") {
    const r = await callNotify(sb, { action: "send_note", id: row.id }).catch(() => null);
    toast(r?.delivered ? `Sent. ${HER} got a notification` : `Saved. ${HER} will see it in the app`);
  } else toast(mode === "scheduled" ? `Scheduled for ${fmt.short(sendOn)}` : "Added to the pool");
  refresh();
}
function openNoteDetail(id) {
  const n = data.notes.find((x) => String(x.id) === String(id));
  if (!n) return;
  const canDelete = !n.sent_at;
  const dlg = openSheet(`${sheetHead("Note")}
    <div class="card" style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:18px;line-height:1.5">${esc(n.body)}</div>
    <p class="footnote">${n.read_at ? "Read " + esc(fmt.time(n.read_at)) : n.sent_at ? "Sent " + esc(fmt.time(n.sent_at)) + ", not read yet" : n.mode === "scheduled" ? "Will send " + esc(fmt.long(n.send_on)) : "In the period-days pool"}</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
      ${!n.sent_at ? `<button class="btn btn-soft" id="send-now">Send now instead</button>` : ""}
      ${canDelete ? `<button class="btn btn-danger" id="del">Delete</button>` : ""}
    </div>`);
  dlg.querySelector("#send-now")?.addEventListener("click", async (e) => {
    e.currentTarget.disabled = true;
    try { await callNotify(sb, { action: "send_note", id: n.id }); toast("Sent"); dlg.close(); refresh(); }
    catch { toast("Couldn't send"); e.currentTarget.disabled = false; }
  });
  dlg.querySelector("#del")?.addEventListener("click", async () => {
    if (!confirm("Delete this note? She hasn't seen it.")) return;
    const { error } = await sb.from("notes").delete().eq("id", n.id);
    if (error) return toast("Couldn't delete");
    dlg.close(); toast("Deleted"); refresh();
  });
}

// ----- Letters -----
function viewLetters() {
  const st = listState(data.letters, "No letters yet", `"Open when" letters wait in her app until she needs them.`);
  const list = st ?? `<ul class="list">${data.letters.map((l) => `
    <li><button class="row" data-letter="${l.id}"><span class="grow"><span class="row-title">${esc(l.title)}</span>
      <span class="row-sub">${l.opened_at ? "Opened " + esc(fmt.time(l.opened_at)) : "Not opened yet"}</span></span>
      <span class="status ${l.opened_at ? "read" : "waiting"}">${l.opened_at ? "Opened" : "Sealed"}</span></button></li>`).join("")}</ul>`;
  return `
    <div class="fab-row"><h1 class="large-title">Letters</h1><button class="icon-btn" id="new-letter" aria-label="New letter">${ICONS.plus}</button></div>
    <p class="subtitle">She chooses when to open each one</p>
    ${list}`;
}
function openLetterEditor(id) {
  const l = id ? data.letters.find((x) => String(x.id) === String(id)) : null;
  const dlg = openSheet(`${sheetHead(l ? "Edit letter" : "New letter")}
    <form id="letter-form">
      <label class="field"><span>Title she sees on the envelope</span><input class="input" name="title" maxlength="120" required value="${esc(l?.title ?? "Open when ")}"></label>
      <label class="field"><span>Letter</span><textarea class="input" name="body" maxlength="5000" required style="min-height:200px">${esc(l?.body ?? "")}</textarea></label>
      ${l ? "" : `<ul class="list" style="margin-bottom:14px"><li><label class="row" for="tell"><span class="grow row-title">Let her know a new letter arrived</span><input class="switch" type="checkbox" role="switch" id="tell" name="tell" checked></label></li></ul>`}
      <p class="error-text" id="letter-err" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">${l ? "Save changes" : "Save letter"}</button>
      ${l ? `<p style="text-align:center;margin-top:8px"><button type="button" class="btn btn-danger" id="del">Delete letter</button></p>` : ""}
    </form>`);
  const form = dlg.querySelector("#letter-form");
  form.elements.title.focus();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = form.elements.title.value.trim(), body = form.body.value.trim(), err = dlg.querySelector("#letter-err");
    if (!title || !body) { err.textContent = "Both the title and the letter are needed."; return; }
    const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
    const q = l ? sb.from("letters").update({ title, body }).eq("id", l.id) : sb.from("letters").insert({ title, body });
    const { error } = await q;
    if (error) { err.textContent = "Couldn't save. Check your connection."; btn.disabled = false; return; }
    if (!l && form.tell?.checked) callNotify(sb, { action: "letter_added", title }).catch(() => {});
    dlg.close(); toast("Saved"); refresh();
  });
  dlg.querySelector("#del")?.addEventListener("click", async () => {
    if (!confirm("Delete this letter? It disappears from her app too.")) return;
    const { error } = await sb.from("letters").delete().eq("id", l.id);
    if (error) return toast("Couldn't delete");
    dlg.close(); toast("Deleted"); refresh();
  });
}

// ----- Meetup -----
function viewMeetup() {
  const st = listState(data.meetups, "No meetups yet", "Add the next date and you both get a countdown with reminders.");
  const today = todayISO();
  const list = st ?? `<ul class="list">${data.meetups.map((m) => {
    const d = diffDays(today, m.meet_on);
    return `<li><button class="row" data-meet="${m.id}"><span class="grow"><span class="row-title">${esc(fmt.long(m.meet_on))}</span>
      <span class="row-sub">${m.place ? esc(m.place) + " · " : ""}${d > 0 ? plural(d, "day") + " to go" : d === 0 ? "Today" : "Done"}</span></span>${ICONS.chev}</button></li>`;
  }).join("")}</ul>`;
  return `
    <div class="fab-row"><h1 class="large-title">Meetup</h1><button class="icon-btn" id="new-meet" aria-label="Add meetup">${ICONS.plus}</button></div>
    <p class="subtitle">You both get reminders ${MILESTONES.filter(Boolean).join(", ")} days before, and on the day</p>
    ${list}`;
}
function openMeetEditor(id) {
  const m = id ? data.meetups.find((x) => String(x.id) === String(id)) : null;
  const msgs = m?.messages || {};
  const def = (d) => d === 0 ? "Today is the day. See you soon!" : d === 1 ? "Tomorrow! One more sleep." : `${d} days until we meet.`;
  const dlg = openSheet(`${sheetHead(m ? "Edit meetup" : "New meetup")}
    <form id="meet-form" class="msg-grid">
      <label class="field"><span>Date</span><input class="input" type="date" name="meet_on" required value="${esc(m?.meet_on ?? "")}" min="${todayISO()}"></label>
      <label class="field"><span>Where (optional)</span><input class="input" name="place" maxlength="80" value="${esc(m?.place ?? "")}" placeholder="e.g. JB Sentral"></label>
      <h3 class="section-title" style="font-size:17px">Reminder messages</h3>
      <p class="footnote" style="margin:-4px 4px 14px">Leave a box empty to use the default shown inside it.</p>
      ${MILESTONES.map((d) => `<label class="field"><span>${d === 0 ? "On the day" : plural(d, "day") + " before"}</span>
        <textarea class="input" name="m${d}" maxlength="200" placeholder="${esc(def(d))}">${esc(msgs[d] ?? "")}</textarea></label>`).join("")}
      <p class="error-text" id="meet-err" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">Save meetup</button>
      ${m ? `<p style="text-align:center;margin-top:8px"><button type="button" class="btn btn-danger" id="del">Delete meetup</button></p>` : ""}
    </form>`);
  const form = dlg.querySelector("#meet-form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = dlg.querySelector("#meet-err");
    if (!form.meet_on.value) { err.textContent = "Pick a date."; return; }
    const messages = {};
    for (const d of MILESTONES) { const v = form["m" + d].value.trim(); if (v) messages[d] = v; }
    const row = { meet_on: form.meet_on.value, place: form.place.value.trim() || null, messages };
    const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
    const { error } = m ? await sb.from("meetups").update(row).eq("id", m.id) : await sb.from("meetups").insert(row);
    if (error) { err.textContent = "Couldn't save. Check your connection."; btn.disabled = false; return; }
    dlg.close(); toast("Saved"); refresh();
  });
  dlg.querySelector("#del")?.addEventListener("click", async () => {
    if (!confirm("Delete this meetup?")) return;
    const { error } = await sb.from("meetups").delete().eq("id", m.id);
    if (error) return toast("Couldn't delete");
    dlg.close(); toast("Deleted"); refresh();
  });
}

// ---------- notifications card ----------
async function fillPushCard() {
  const card = $("#push-card");
  if (!card) return;
  let st;
  try { st = await pushStatus(); } catch { st = "unsupported"; }
  const msg = {
    install: ["Add Topu Admin to your Home Screen first", "In Safari: Share, Add to Home Screen. Open it from that icon, then turn notifications on here."],
    denied: ["Notifications are blocked", "iPhone Settings, Notifications, Topu Admin: allow notifications."],
    unsupported: ["Not available on this phone", "Notifications need iOS 16.4 or newer."],
    off: ["Notifications are off", `Turn on to hear when ${HER} needs you, and for meetup reminders.`],
    on: ["Notifications are on", `You'll hear when ${HER} taps Cramps, Craving or Miss you.`],
  }[st];
  const btn = st === "off" ? `<button class="btn btn-primary btn-block" id="push-on">Turn on notifications</button>`
    : st === "on" ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-soft" id="push-test">Send a test</button><button class="btn btn-plain" id="push-off">Turn off</button></div>` : "";
  card.innerHTML = `<div class="row-title">${msg[0]}</div><p class="row-sub" style="margin:4px 0 12px">${msg[1]}</p>${btn}`;
  $("#push-on")?.addEventListener("click", async (e) => {
    e.currentTarget.disabled = true;
    try { await enablePush(sb); toast("Notifications are on"); }
    catch (err) { toast(err.message === "denied" ? "Blocked. Allow it in iPhone Settings." : "Couldn't turn on. Try again."); }
    fillPushCard();
  });
  $("#push-off")?.addEventListener("click", async () => { await disablePush(sb).catch(() => {}); toast("Notifications off"); fillPushCard(); });
  $("#push-test")?.addEventListener("click", async (e) => {
    e.currentTarget.disabled = true;
    try { await callNotify(sb, { action: "test" }); toast("Sent. It should pop up in a moment"); }
    catch { toast("Couldn't send the test"); }
    e.currentTarget.disabled = false;
  });
}

// ---------- events ----------
const retry = (main) => $$("[data-retry]", main).forEach((b) => b.addEventListener("click", refresh));
const bind = {
  home(main) {
    retry(main); fillPushCard();
    $$("[data-seen]", main).forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      const { error } = await sb.from("pings").update({ seen_at: new Date().toISOString() }).eq("id", b.dataset.seen);
      if (error) { toast("Couldn't update"); b.disabled = false; return; }
      const p = data.pings.find((x) => String(x.id) === b.dataset.seen); if (p) p.seen_at = new Date().toISOString();
      render();
    }));
    $("#quick", main).addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget, body = form.body.value.trim(), err = $("#quick-err");
      if (!body) { err.textContent = "Write something first."; return; }
      const btn = form.querySelector("button"); btn.disabled = true; btn.textContent = "Sending…";
      try { await saveNote(body, "now"); }
      catch { err.textContent = "Couldn't send. Check your connection."; btn.disabled = false; btn.textContent = `Send to ${HER} now`; }
    });
    $("#signout", main).addEventListener("click", async () => {
      if (!confirm("Sign out of Topu Admin?")) return;
      await disablePush(sb).catch(() => {});
      await sb.auth.signOut(); location.reload();
    });
  },
  notes(main) {
    retry(main);
    $("#new-note", main).addEventListener("click", openNoteComposer);
    $$("[data-note]", main).forEach((b) => b.addEventListener("click", () => openNoteDetail(b.dataset.note)));
  },
  letters(main) {
    retry(main);
    $("#new-letter", main).addEventListener("click", () => openLetterEditor());
    $$("[data-letter]", main).forEach((b) => b.addEventListener("click", () => openLetterEditor(b.dataset.letter)));
  },
  meetup(main) {
    retry(main);
    $("#new-meet", main).addEventListener("click", () => openMeetEditor());
    $$("[data-meet]", main).forEach((b) => b.addEventListener("click", () => openMeetEditor(b.dataset.meet)));
  },
};

// ---------- sign in ----------
function centerScreen(html) {
  document.body.classList.remove("signed-in");
  const main = $("#main"); main.className = "center-screen"; main.innerHTML = html;
}
function showLogin() {
  centerScreen(`
    <h1 class="wordmark">Topu <em>Admin</em></h1>
    <p class="subtitle">Sign in with your own account (not ${esc(HER)}'s).</p>
    <form id="login" novalidate>
      <label class="field"><span>Email</span><input class="input" type="email" name="email" autocomplete="username" required></label>
      <label class="field"><span>Password</span><input class="input" type="password" name="password" autocomplete="current-password" required></label>
      <p class="error-text" id="login-err" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">Sign in</button>
    </form>`);
  $("#login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget), btn = e.currentTarget.querySelector("button"), err = $("#login-err");
    if (!f.get("email") || !f.get("password")) { err.textContent = "Enter your email and password."; return; }
    btn.disabled = true; btn.textContent = "Signing in…"; err.textContent = "";
    const { error } = await sb.auth.signInWithPassword({ email: String(f.get("email")).trim(), password: f.get("password") });
    if (error) { err.textContent = error.message === "Invalid login credentials" ? "Email or password is wrong." : `Couldn't sign in: ${error.message || "check your connection"}`; btn.disabled = false; btn.textContent = "Sign in"; return; }
    boot();
  });
}
function showMessage(title, text, withSignOut) {
  centerScreen(`<h1 class="wordmark">Topu <em>Admin</em></h1><div class="card">${stateHTML(title, text)}</div>
    ${withSignOut ? `<p style="text-align:center"><button class="btn btn-plain" id="so">Sign out</button></p>` : ""}`);
  $("#so")?.addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });
}

async function boot() {
  if (!isConfigured()) return showMessage("Not set up yet", "Fill in shared/config.js first (README step 4).");
  sb = sb || makeClient("him");
  if (!sb) return showMessage("Couldn't start", "The app files didn't load fully. Check your connection and reopen.");
  $("#main").innerHTML = loadingHTML;
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return showLogin();
  try { me = await getRole(sb); }
  catch (e) {
    const offline = !navigator.onLine || /fetch|network|load failed/i.test(e?.message || "");
    return offline
      ? showMessage("You're offline", "Topu Admin needs the internet. Reopen it when you're connected.", false)
      : showMessage("Couldn't load your account", `Supabase said: ${e?.message || e?.code || "unknown error"}`, true);
  }
  if (!me || me.role !== "him") { me = null; return showMessage("Wrong account", "This account isn't linked as the admin. Sign out and use yours.", true); }
  document.body.classList.add("signed-in");
  nav = nav || createNav({
    current: route, foot: `Signed in as ${me.user.email}`,
    sections: [
      { id: "home", label: "Home", sub: () => ((data.pings || []).some((p) => !p.seen_at) ? `${HER} needs you` : ""), badge: () => (data.pings || []).some((p) => !p.seen_at) },
      { id: "cycle", label: `${HER}'s cycle`, sub: () => herCycle.sub() },
      { id: "notes", label: "Notes" },
      { id: "letters", label: "Letters" },
      { id: "meetup", label: "Meetup", sub: () => { const m = nextMeetup(); return m ? `${plural(diffDays(todayISO(), m.meet_on), "day")} to go` : ""; } },
      { id: "trip", label: "Trip" },
      { id: "spending", label: "Spending", sub: () => (spend.loaded && spend.todayTotal() ? `today RM ${spend.todayTotal().toFixed(2)}` : "") },
      { id: "vault", label: "Vault", sub: () => (vault.soonCount ? `${vault.soonCount} expiring soon` : "files and notes") },
    ],
  });
  render(); refresh();
  if (!started.has("cycle")) { started.add("cycle"); herCycle.load(); }
}

window.addEventListener("hashchange", () => { render(); $("#main").focus({ preventScroll: true }); window.scrollTo(0, 0); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && me) { refresh(); for (const k of started) shared[k].load(); }
});
registerSW();
window.addEventListener("load", boot);
