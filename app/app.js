// 3yo Topu: Zarifah's app
import { CONFIG } from "../shared/config.js";
import {
  $, $$, esc, plural, toast, fmt, todayISO, addDays, diffDays, parseISO, toISO,
  openSheet, sheetHead, loadingHTML, stateHTML, isConfigured, makeClient, getRole,
  callNotify, pushStatus, enablePush, disablePush, isStandalone, registerSW, ICONS,
} from "../shared/core.js";
import { predict, dayKind, sortPeriods, cycleLengths } from "./cycle.js";
import { ringSVG } from "../shared/cycleview.js";
import { createTrip } from "../shared/trip.js";
import { createSpend } from "../shared/spend.js";
import { createVault } from "../shared/vault.js";
import { createNav } from "../shared/nav.js";

const STORE = "topu.v1";
const CACHE = "topu.remote.v1";
const SYMPTOMS = ["Cramps", "Headache", "Bloating", "Tired", "Moody", "Back pain", "Acne", "Cravings", "Tender chest"];
const FLOWS = [["", "None"], ["light", "Light"], ["medium", "Medium"], ["heavy", "Heavy"]];

// ---------- local data (stays on this phone) ----------
const state = loadState();
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || "{}");
    return {
      periods: Array.isArray(s.periods) ? s.periods : [],
      logs: s.logs && typeof s.logs === "object" ? s.logs : {},
      settings: { shareHeadsUp: false, welcomed: false, min: CONFIG.CYCLE_MIN, max: CONFIG.CYCLE_MAX, ...(s.settings || {}) },
    };
  } catch { return { periods: [], logs: {}, settings: { shareHeadsUp: false, welcomed: false, min: CONFIG.CYCLE_MIN, max: CONFIG.CYCLE_MAX } }; }
}
function save() {
  state.periods = sortPeriods(state.periods);
  localStorage.setItem(STORE, JSON.stringify(state));
  scheduleForecastSync();
}
function defaults() {
  const min = Number(state.settings.min) || CONFIG.CYCLE_MIN;
  const max = Math.max(min, Number(state.settings.max) || CONFIG.CYCLE_MAX);
  const typical = Math.min(max, Math.max(min, CONFIG.CYCLE_TYPICAL));
  return { min, max, typical, periodLength: CONFIG.PERIOD_LENGTH };
}
const pred = () => predict(state.periods, defaults(), todayISO());

// ---------- remote data (notes, letters, meetup) ----------
const remote = { notes: null, letters: null, meetup: undefined, loading: false, error: false, ...loadCache() };
function loadCache() {
  try { const c = JSON.parse(localStorage.getItem(CACHE) || "{}"); return { notes: c.notes ?? null, letters: c.letters ?? null, meetup: c.meetup }; }
  catch { return {}; }
}
let sb = null;
let me = null;

async function refreshRemote() {
  if (!sb || !me) return;
  remote.loading = true; remote.error = false; render();
  try {
    const today = todayISO();
    const [n, l, m] = await Promise.all([
      sb.from("notes").select("id, body, sent_at, read_at").not("sent_at", "is", null).order("sent_at", { ascending: false }).limit(100),
      sb.from("letters").select("id, title, body, opened_at, created_at").order("created_at", { ascending: false }),
      sb.from("meetups").select("id, meet_on, place").gte("meet_on", today).order("meet_on", { ascending: true }).limit(1),
    ]);
    for (const r of [n, l, m]) if (r.error) throw r.error;
    remote.notes = n.data; remote.letters = l.data; remote.meetup = m.data[0] ?? null;
    localStorage.setItem(CACHE, JSON.stringify({ notes: remote.notes, letters: remote.letters, meetup: remote.meetup }));
  } catch (e) {
    console.warn(e);
    remote.error = true;
  } finally {
    remote.loading = false; render();
  }
}

// ---------- forecast sync ----------
// By default only the predicted dates go to the server (for reminders).
// If she switches on "Let Efey see my cycle", her period dates go too,
// and her flow and feelings only if she also allows that.
function sharedCopy() {
  const since = addDays(todayISO(), -60);
  const logs = {};
  // Flow and symptoms only. Her written notes never leave the phone.
  if (state.settings.shareFeelings) for (const [d, l] of Object.entries(state.logs)) if (d >= since && (l.flow || (l.symptoms || []).length)) logs[d] = { flow: l.flow || "", symptoms: l.symptoms || [] };
  return { periods: state.periods.slice(-12), min: defaults().min, max: defaults().max, periodLength: CONFIG.PERIOD_LENGTH, logs: state.settings.shareFeelings ? logs : null };
}
let syncTimer;
function scheduleForecastSync() { clearTimeout(syncTimer); syncTimer = setTimeout(syncForecast, 700); }
async function syncForecast() {
  if (!sb || !me) return;
  const p = pred();
  const row = {
    user_id: me.user.id,
    expected: p.expected ?? null,
    window_start: p.windowStart ?? null,
    window_end: p.windowEnd ?? null,
    period_start: p.lastStart ?? null,
    period_end: p.lastEnd ?? null,
    period_length: p.periodLength,
    share_heads_up: !!(state.settings.shareHeadsUp || state.settings.shareCycle),
    share_full: !!state.settings.shareCycle,
    shared: state.settings.shareCycle ? sharedCopy() : null,
    updated_at: new Date().toISOString(),
  };
  const { error } = await sb.from("cycle_forecast").upsert(row);
  if (error) console.warn("forecast sync failed", error);
}

// ---------- period actions ----------
function startPeriod(date) {
  const today = todayISO();
  if (diffDays(today, date) > 0) return toast("That date is in the future");
  const inside = state.periods.find((p) => diffDays(p.start, date) >= 0 && p.end && diffDays(date, p.end) >= 0);
  if (inside) return toast("That day is already part of a period");
  const near = state.periods.find((p) => Math.abs(diffDays(p.start, date)) <= 7);
  if (near) { near.start = date; if (near.end && diffDays(date, near.end) < 0) near.end = null; }
  else {
    // close an earlier open period before this one
    for (const p of state.periods) {
      if (!p.end && diffDays(p.start, date) > 0) p.end = addDays(p.start, Math.min(defaults().periodLength, diffDays(p.start, date)) - 1);
    }
    state.periods.push({ start: date, end: null });
  }
  save();
  toast("Saved. Take it easy today");
  if (!near && diffDays(date, today) <= 2 && sb) callNotify(sb, { action: "period_started" }).then(refreshRemote).catch(() => {});
  render();
}
function endPeriod(date) {
  const p = [...sortPeriods(state.periods)].reverse().find((x) => diffDays(x.start, date) >= 0);
  if (!p) return toast("Log when it started first");
  if (diffDays(p.start, date) > 11) return toast("That's more than 12 days after it started");
  p.end = date;
  save(); toast("Saved"); render();
}
function removePeriod(start) {
  state.periods = state.periods.filter((p) => p.start !== start);
  save(); toast("Removed"); render();
}

// ---------- screens ----------
const routes = ["today", "calendar", "letters", "trip", "spending", "vault", "me"];

// ----- Trip (shared with Efey) -----
const trip = createTrip({
  sb: () => sb, role: "her", names: { her: CONFIG.HER_NAME, him: CONFIG.HIS_NAME },
  rerender: () => { if (route() === "trip") render(); },
  privateHint: periodHint,
});
const names = { her: CONFIG.HER_NAME, him: CONFIG.HIS_NAME };
const spend = createSpend({ sb: () => sb, role: "her", names, rerender: () => { if (route() === "spending") render(); } });
const vault = createVault({ sb: () => sb, role: "her", names, rerender: () => { if (route() === "vault") render(); } });
const shared = { trip, spending: spend, vault };
const started = new Set();
let nav = null;

/** Computed on this phone only, never sent to the server. */
function periodHint(start, end) {
  const p = pred();
  if (p.status === "none" || !p.lastStart) return null;
  // Uncertainty adds up each cycle: n cycles ahead, the start can be anywhere
  // from n x shortest to n x longest days after the last period.
  for (let n = 1; n <= 15; n++) {
    const earliest = addDays(p.lastStart, n * p.lo);
    const latest = addDays(p.lastStart, n * p.hi);
    if (diffDays(end, earliest) > 0) break;
    if (diffDays(start, addDays(latest, p.periodLength - 1)) >= 0) {
      const sure = n <= 2 ? "" : ` This far ahead it's a wide guess (${fmt.range(earliest, latest)}), and it gets sharper each cycle you log.`;
      return `your period could fall during the trip.${sure} Pack pads and pain relief just in case, and maybe keep one day easy.`;
    }
  }
  return null;
}
function todaySub() {
  const p = pred();
  if (p.status === "period") return `day ${p.periodDay} of your period`;
  if (p.status === "before") return `${plural(p.daysUntil, "day")} to your window`;
  if (p.status === "window") return "your window is here";
  return "";
}
function route() { const h = location.hash.slice(1); return routes.includes(h) ? h : "today"; }
let calMonth = todayISO().slice(0, 7);

function render() {
  if (!me) return;
  const r = route();
  nav?.refresh();
  const main = $("#main");
  main.className = "screen";
  const mod = shared[r];
  if (mod && !started.has(r)) { started.add(r); mod.load(); }
  main.innerHTML = mod ? mod.view() : { today: viewToday, calendar: viewCalendar, letters: viewLetters, me: viewMe }[r]();
  if (mod) mod.bind(main); else bind[r]?.(main);
}

// ----- Today -----

function viewToday() {
  const p = pred();
  const name = esc(CONFIG.HER_NAME);
  let big, label, main = "", sub = "";
  if (p.status === "none") {
    big = `<span class="ring-big words">Hello</span>`;
    label = "Log your last period to start";
  } else if (p.status === "period") {
    big = `<span class="ring-big">Day ${p.periodDay}</span>`;
    label = "of your period";
    main = `Next one around ${fmt.short(p.expected)}`;
    sub = `Window ${fmt.range(p.windowStart, p.windowEnd)}`;
  } else if (p.status === "before") {
    big = `<span class="ring-big">${p.daysUntil}</span>`;
    label = `${p.daysUntil === 1 ? "day" : "days"} until your window`;
    main = `Most likely around ${fmt.short(p.expected)}`;
    sub = `Window ${fmt.range(p.windowStart, p.windowEnd)}`;
  } else if (p.status === "window") {
    big = `<span class="ring-big words">Any day</span>`;
    label = "your window is here";
    main = `Most likely around ${fmt.short(p.expected)}`;
    sub = `Window ends ${fmt.short(p.windowEnd)}`;
  } else {
    big = `<span class="ring-big">${p.daysLate}</span>`;
    label = `${p.daysLate === 1 ? "day" : "days"} past your usual window`;
    main = "A bit later than usual";
    sub = "Stress and travel can shift it. Log it when it comes.";
  }
  const basis = p.status === "none" ? "" :
    p.basis === "history" ? `Based on your last ${plural(p.stats.count, "cycle")}` : `Based on your usual ${p.lo} to ${p.hi} days`;
  const action = p.status === "period" && !p.lastEnd
    ? `<button class="btn btn-primary btn-block" id="act-end">My period ended</button>`
    : `<button class="btn btn-primary btn-block" id="act-start">My period started</button>`;

  return `
    <p class="subtitle" style="margin:0">${esc(fmt.long(todayISO()))}</p>
    <h1 class="large-title" style="margin-bottom:16px">Hi ${name}</h1>
    <section class="hero" aria-label="Your cycle">
      <div class="ring-wrap">${ringSVG(p)}<div class="ring-center">${big}<span class="ring-label">${esc(label)}</span></div></div>
      <div class="hero-lines">
        ${main ? `<p class="hero-main">${esc(main)}</p>` : ""}
        ${sub ? `<p class="hero-sub">${esc(sub)}</p>` : ""}
        ${basis ? `<p class="hero-sub">${esc(basis)}</p>` : ""}
      </div>
      ${action}
    </section>
    ${meetupHTML()}
    ${latestNoteHTML()}
    <h2 class="section-title">Tell ${esc(CONFIG.HIS_NAME)}</h2>
    <div class="tell">
      <button class="btn btn-soft" data-ping="cramps"><span class="emoji" aria-hidden="true">🥺</span>Cramps</button>
      <button class="btn btn-soft" data-ping="craving"><span class="emoji" aria-hidden="true">🍜</span>Craving</button>
      <button class="btn btn-soft" data-ping="miss_you"><span class="emoji" aria-hidden="true">💗</span>Miss you</button>
    </div>
    <p class="footnote">He gets a notification right away.</p>`;
}

function meetupHTML() {
  const m = remote.meetup;
  if (m === undefined) return remote.error ? "" : `<div class="meet" aria-live="polite">${loadingHTML}</div>`;
  if (!m) {
    if (remote.error) return "";
    return `<div class="meet"><span class="meet-num" aria-hidden="true">?</span><span class="meet-title">No meetup date yet</span><span class="meet-sub">${esc(CONFIG.HIS_NAME)} will add the next one.</span></div>`;
  }
  const days = diffDays(todayISO(), m.meet_on);
  const title = days === 0 ? `Today you see ${CONFIG.HIS_NAME}` : `${days === 1 ? "day" : "days"} until you see ${CONFIG.HIS_NAME}`;
  const beads = days > 0 && days <= 30 ? `<div class="meet-beads" aria-hidden="true">${"<i></i>".repeat(days)}</div>` : "";
  return `<section class="meet" aria-label="Next meetup">
    <span class="meet-num">${days === 0 ? "🎉" : days}</span>
    <span class="meet-title">${esc(title)}</span>
    <span class="meet-sub">${esc(fmt.long(m.meet_on))}${m.place ? " · " + esc(m.place) : ""}</span>
    ${beads}
  </section>`;
}

function latestNoteHTML() {
  const n = (remote.notes || [])[0];
  if (!n) return "";
  return `<button class="note-card" data-note="${n.id}">
    <span class="kicker">${!n.read_at ? "<i aria-hidden=\"true\"></i>New note" : "Latest note"} from ${esc(CONFIG.HIS_NAME)}</span>
    <p>${esc(n.body)}</p>
  </button>`;
}

// ----- Calendar -----
function viewCalendar() {
  const p = pred(), today = todayISO();
  const first = parseISO(calMonth + "-01");
  const monthName = first.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const lead = (first.getDay() + 6) % 7; // Monday first
  const daysIn = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  let cells = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<div class="cal-dow" aria-hidden="true">${d}</div>`).join("");
  for (let i = 0; i < lead; i++) cells += `<span class="day empty" aria-hidden="true"></span>`;
  for (let d = 1; d <= daysIn; d++) {
    const iso = `${calMonth}-${String(d).padStart(2, "0")}`;
    const kind = dayKind(iso, state.periods, p, today);
    const log = state.logs[iso];
    const hasLog = log && (log.flow || (log.symptoms || []).length || log.note);
    const words = [fmt.long(iso), kind === "period" ? "period" : kind === "predicted" ? "predicted period" : kind === "window" ? "in your window" : "", hasLog ? "has notes" : "", iso === today ? "today" : ""].filter(Boolean).join(", ");
    cells += `<button class="day ${kind || ""} ${iso === today ? "today" : ""}" data-day="${iso}" aria-label="${esc(words)}">${d}${hasLog ? '<i class="dot" aria-hidden="true"></i>' : ""}</button>`;
  }
  return `
    <h1 class="large-title">Calendar</h1>
    <p class="subtitle">Tap a day to log how you feel</p>
    <div class="cal-head">
      <h2 aria-live="polite">${esc(monthName)}</h2>
      <div class="nav">
        <button class="icon-btn" id="cal-prev" aria-label="Previous month">${ICONS.prev}</button>
        <button class="icon-btn" id="cal-next" aria-label="Next month">${ICONS.next}</button>
      </div>
    </div>
    <div class="cal"><div class="cal-grid">${cells}</div></div>
    <div class="legend">
      <span><i class="l-period"></i>Period</span>
      <span><i class="l-pred"></i>Predicted</span>
      <span><i class="l-window"></i>Your window</span>
      <span><i class="l-note"></i>Notes</span>
    </div>
    ${calMonth !== today.slice(0, 7) ? `<p style="margin-top:14px"><button class="btn btn-plain" id="cal-today">Back to this month</button></p>` : ""}`;
}

function openDaySheet(iso) {
  const today = todayISO();
  const future = diffDays(today, iso) > 0;
  const p = pred();
  const inPeriod = sortPeriods(state.periods).find((x) => {
    const end = x.end ?? addDays(x.start, p.periodLength - 1);
    return diffDays(x.start, iso) >= 0 && diffDays(iso, end) >= 0;
  });
  const openBefore = [...sortPeriods(state.periods)].reverse().find((x) => !x.end && diffDays(x.start, iso) > 0 && diffDays(x.start, iso) <= 11);
  const log = state.logs[iso] || { flow: "", symptoms: [], note: "" };

  let periodBlock;
  if (future) periodBlock = `<p class="footnote">You can log this day when it comes.</p>`;
  else if (inPeriod) periodBlock = `
    <div class="card"><div class="row-title">Part of your period</div>
      <div class="row-sub">${esc(fmt.short(inPeriod.start))}${inPeriod.end ? " to " + esc(fmt.short(inPeriod.end)) : ", still going"}</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:8px">
        ${!inPeriod.end || inPeriod.end !== iso ? `<button class="btn btn-plain" data-act="end">It ended this day</button>` : ""}
        <button class="btn btn-danger" data-act="remove" data-start="${inPeriod.start}">Remove this period</button>
      </div></div>`;
  else periodBlock = `
    <div style="display:grid;gap:10px">
      <button class="btn btn-primary btn-block" data-act="start">My period started this day</button>
      ${openBefore ? `<button class="btn btn-soft btn-block" data-act="end">My period ended this day</button>` : ""}
    </div>`;

  const flow = inPeriod ? `
    <h3 class="section-title" style="font-size:17px;margin-top:22px">Flow</h3>
    <div class="segmented" role="radiogroup" aria-label="Flow">
      ${FLOWS.map(([v, t]) => `<label><input type="radio" name="flow" value="${v}" ${(log.flow || "") === v ? "checked" : ""}><span>${t}</span></label>`).join("")}
    </div>` : "";

  const dlg = openSheet(`
    ${sheetHead(fmt.long(iso))}
    ${periodBlock}
    ${future ? "" : `
    <form id="day-form">
      ${flow}
      <fieldset style="border:0;padding:0;margin:22px 0 0">
        <legend class="section-title" style="font-size:17px;margin:0 4px 10px;padding:0">How you feel</legend>
        <div class="chips">${SYMPTOMS.map((s) => `<label class="chip"><input type="checkbox" name="sym" value="${esc(s)}" ${(log.symptoms || []).includes(s) ? "checked" : ""}><span>${esc(s)}</span></label>`).join("")}</div>
      </fieldset>
      <label class="field" style="margin-top:20px"><span>Note</span><textarea class="input" name="note" maxlength="1000" placeholder="Anything you want to remember about today">${esc(log.note || "")}</textarea></label>
      <button class="btn btn-primary btn-block" type="submit">Save</button>
    </form>`}`);

  dlg.querySelector('[data-act="start"]')?.addEventListener("click", () => { dlg.close(); startPeriod(iso); });
  dlg.querySelectorAll('[data-act="end"]').forEach((b) => b.addEventListener("click", () => { dlg.close(); endPeriod(iso); }));
  dlg.querySelector('[data-act="remove"]')?.addEventListener("click", (e) => {
    const start = e.currentTarget.dataset.start;
    if (confirm("Remove this period from your history?")) { dlg.close(); removePeriod(start); }
  });
  dlg.querySelector("#day-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const entry = { flow: f.get("flow") || "", symptoms: f.getAll("sym"), note: String(f.get("note") || "").trim() };
    if (!entry.flow && !entry.symptoms.length && !entry.note) delete state.logs[iso]; else state.logs[iso] = entry;
    save(); dlg.close(); toast("Saved"); render();
  });
}

// ----- From Efey -----
let lettersTab = "notes";
function viewLetters() {
  const banner = remote.error ? `<p class="offline-banner" role="status">Can't reach the internet. Showing what was saved on your phone.</p>` : "";
  const seg = `<div class="segmented" role="radiogroup" aria-label="Show">
      <label><input type="radio" name="ltab" value="notes" ${lettersTab === "notes" ? "checked" : ""}><span>Notes</span></label>
      <label><input type="radio" name="ltab" value="letters" ${lettersTab === "letters" ? "checked" : ""}><span>Open when…</span></label>
    </div>`;
  let body;
  const list = lettersTab === "notes" ? remote.notes : remote.letters;
  if (list === null && remote.loading) body = loadingHTML;
  else if (list === null && remote.error) body = stateHTML("Couldn't load", "Check your connection and try again.", `<button class="btn btn-soft" id="retry">Try again</button>`);
  else if (!list || !list.length) body = lettersTab === "notes"
    ? stateHTML("No notes yet", `Notes from ${CONFIG.HIS_NAME} will show up here.`)
    : stateHTML("No letters yet", `${CONFIG.HIS_NAME}'s "open when" letters will show up here.`);
  else if (lettersTab === "notes") body = `<ul class="list">${list.map((n) => `
      <li><button class="row note-row ${n.read_at ? "" : "unread"}" data-note="${n.id}">
        ${n.read_at ? "" : '<i class="unread-dot" aria-hidden="true"></i><span class="visually-hidden">Unread: </span>'}
        <span class="grow"><span class="row-title" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(n.body.split("\n")[0])}</span>
        <span class="row-sub">${esc(fmt.time(n.sent_at))}</span></span>${ICONS.chev}
      </button></li>`).join("")}</ul>`;
  else body = `<ul class="list">${list.map((l) => `
      <li><button class="row letter-row ${l.opened_at ? "" : "unopened"}" data-letter="${l.id}">
        <span class="env">${ICONS.letters}</span>
        <span class="grow"><span class="row-title" style="display:block">${esc(l.title)}</span>
        <span class="row-sub">${l.opened_at ? "Opened " + esc(fmt.time(l.opened_at)) : "Not opened yet"}</span></span>${ICONS.chev}
      </button></li>`).join("")}</ul>`;
  return `<h1 class="large-title">From ${esc(CONFIG.HIS_NAME)}</h1><p class="subtitle">Notes and letters he wrote for you</p>${banner}${seg}${body}`;
}

function openNote(id) {
  const n = (remote.notes || []).find((x) => String(x.id) === String(id));
  if (!n) return;
  openSheet(`${sheetHead("A note for you")}<div class="letter-paper reveal">${esc(n.body)}<span class="sign">${esc(CONFIG.HIS_NAME)}, ${esc(fmt.time(n.sent_at))}</span></div>`);
  if (!n.read_at) {
    n.read_at = new Date().toISOString();
    sb.rpc("mark_note_read", { note_id: n.id }).then(({ error }) => error && console.warn(error));
    render();
  }
}
function openLetter(id) {
  const l = (remote.letters || []).find((x) => String(x.id) === String(id));
  if (!l) return;
  const paper = `<div class="letter-paper reveal">${esc(l.body)}<span class="sign">${esc(CONFIG.HIS_NAME)}</span></div>`;
  if (l.opened_at) return openSheet(`${sheetHead(l.title)}${paper}`);
  const dlg = openSheet(`${sheetHead(l.title)}<div id="letter-slot"><div class="seal"><div class="seal-env" aria-hidden="true"></div>
      <p style="margin:0;color:var(--ink-2)">Only open it when the moment is right.</p>
      <button class="btn btn-primary btn-block" id="open-it">Open this letter</button></div></div>`);
  dlg.querySelector("#open-it").addEventListener("click", () => {
    dlg.querySelector("#letter-slot").innerHTML = paper;
    l.opened_at = new Date().toISOString();
    sb.rpc("open_letter", { letter_id: l.id }).then(({ error }) => error && console.warn(error));
    render();
  });
}

// ----- You -----
function viewMe() {
  const p = pred();
  const s = p.stats;
  const stats = s
    ? `<div class="stat-grid">
        <div class="stat"><b>${s.avg}</b><span>average days</span></div>
        <div class="stat"><b>${s.shortest}</b><span>shortest</span></div>
        <div class="stat"><b>${s.longest}</b><span>longest</span></div>
      </div><p class="footnote">From ${plural(s.count, "cycle")} you logged. Predictions use your own history once you have 3.</p>`
    : `<div class="card">${stateHTML("No averages yet", "Log at least two periods and your own numbers show up here.")}</div>`;
  const hist = sortPeriods(state.periods).reverse();
  const histHTML = hist.length ? `<ul class="list">${hist.slice(0, 24).map((x, i) => {
      const prev = hist[i + 1];
      const len = x.end ? diffDays(x.start, x.end) + 1 : null;
      const cyc = prev ? diffDays(prev.start, x.start) : null;
      return `<li><button class="row" data-day="${x.start}"><span class="grow"><span class="row-title">${esc(fmt.short(x.start))}</span>
        <span class="row-sub">${len ? plural(len, "day") : "Still going or not ended"}${cyc ? " · cycle " + cyc + " days" : ""}</span></span>${ICONS.chev}</button></li>`;
    }).join("")}</ul>`
    : `<div class="card">${stateHTML("Nothing logged yet", "Tap My period started on Today, or tap a day in Calendar.")}</div>`;

  return `
    <h1 class="large-title">You</h1>
    <p class="subtitle">Signed in as ${esc(me.user.email)}</p>
    <h2 class="section-title">Notifications</h2>
    <div class="card" id="push-card">${loadingHTML}</div>
    <h2 class="section-title">Sharing</h2>
    <ul class="list">
      <li><label class="row" for="share-cycle"><span class="grow"><span class="row-title">Let ${esc(CONFIG.HIS_NAME)} see my cycle</span>
        <span class="row-sub">Your ring, dates and calendar, plus reminders so he can look after you</span></span>
        <input class="switch" type="checkbox" role="switch" id="share-cycle" ${state.settings.shareCycle ? "checked" : ""}></label></li>
      ${state.settings.shareCycle ? `<li><label class="row" for="share-feel"><span class="grow"><span class="row-title">Also share flow and how I feel</span>
        <span class="row-sub">Flow and symptoms from the last 60 days. Your written notes stay private.</span></span>
        <input class="switch" type="checkbox" role="switch" id="share-feel" ${state.settings.shareFeelings ? "checked" : ""}></label></li>`
      : `<li><label class="row" for="share"><span class="grow"><span class="row-title">Just give ${esc(CONFIG.HIS_NAME)} a heads-up</span>
        <span class="row-sub">A notification 3 days before your window and when it starts, nothing else</span></span>
        <input class="switch" type="checkbox" role="switch" id="share" ${state.settings.shareHeadsUp ? "checked" : ""}></label></li>`}
    </ul>
    <p class="footnote">${state.settings.shareCycle
      ? `${esc(CONFIG.HIS_NAME)} gets a heads-up 3 days before your window, a notification when it starts, and a morning reminder on each period day. ${state.settings.shareFeelings ? "He also sees your flow and feelings." : "Your flow and feelings stay on this phone."} Turn it off any time and he stops seeing it straight away.`
      : "Your logs, flow and feelings stay on this phone. He never sees them."}</p>
    <h2 class="section-title">Your cycle</h2>
    ${stats}
    <ul class="list" style="margin-top:12px"><li><button class="row" id="usual"><span class="grow"><span class="row-title">Usual cycle length</span></span>
      <span class="meta">${defaults().min} to ${defaults().max} days</span>${ICONS.chev}</button></li></ul>
    <h2 class="section-title">History</h2>
    ${histHTML}
    <h2 class="section-title">Backup</h2>
    <ul class="list">
      <li><button class="row" id="export"><span class="grow row-title">Save a backup file</span>${ICONS.chev}</button></li>
      <li><label class="row" for="import"><span class="grow row-title">Restore from a backup</span>${ICONS.chev}</label>
        <input id="import" type="file" accept="application/json,.json" class="visually-hidden"></li>
    </ul>
    <p class="footnote">Your logs live on this phone only. If you delete the app from your Home Screen, they go with it, so save a backup now and then.</p>
    <div style="margin-top:26px;text-align:center"><button class="btn btn-danger" id="signout">Sign out</button></div>`;
}

async function fillPushCard() {
  const card = $("#push-card");
  if (!card) return;
  let st;
  try { st = await pushStatus(); } catch { st = "unsupported"; }
  const msg = {
    install: ["Add Topu to your Home Screen first", "In Safari, tap Share, then Add to Home Screen. Open Topu from that icon and turn notifications on here."],
    denied: ["Notifications are blocked", "Open iPhone Settings, Notifications, 3yo Topu, and allow notifications."],
    unsupported: ["Not available on this phone", "Notifications need iOS 16.4 or newer."],
    off: ["Notifications are off", "Turn them on for period reminders, notes and meetup countdowns."],
    on: ["Notifications are on", "You'll get period reminders, notes and meetup countdowns."],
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

function openUsualSheet() {
  const opts = (sel) => Array.from({ length: 26 }, (_, i) => i + 18).map((n) => `<option value="${n}" ${n === sel ? "selected" : ""}>${n} days</option>`).join("");
  const d = defaults();
  const dlg = openSheet(`${sheetHead("Usual cycle length")}
    <p class="footnote" style="margin:0 4px 16px">Used for predictions until you've logged 3 cycles. After that, your own history takes over.</p>
    <form id="usual-form">
      <label class="field"><span>Shortest</span><select class="input" name="min">${opts(d.min)}</select></label>
      <label class="field"><span>Longest</span><select class="input" name="max">${opts(d.max)}</select></label>
      <p class="error-text" id="usual-err" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">Save</button>
    </form>`);
  dlg.querySelector("#usual-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget), min = Number(f.get("min")), max = Number(f.get("max"));
    if (max < min) { dlg.querySelector("#usual-err").textContent = "Longest can't be shorter than shortest."; return; }
    state.settings.min = min; state.settings.max = max; save(); dlg.close(); toast("Saved"); render();
  });
}

async function exportBackup() {
  const data = JSON.stringify({ app: "3yo-topu", version: 1, exported_at: new Date().toISOString(), ...state }, null, 2);
  const name = `topu-backup-${todayISO()}.json`;
  const file = new File([data], name, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "Topu backup" }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function importBackup(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== "3yo-topu" || !Array.isArray(d.periods)) throw new Error("not a Topu backup");
    if (!confirm(`Restore ${plural(d.periods.length, "period")} from this backup? It replaces what's on this phone now.`)) return;
    state.periods = d.periods.filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.start));
    state.logs = d.logs || {};
    state.settings = { ...state.settings, ...(d.settings || {}), welcomed: true };
    save(); toast("Restored"); render();
  } catch { toast("That file isn't a Topu backup"); }
}

// ---------- events per screen ----------
const bind = {
  today(main) {
    $("#act-start", main)?.addEventListener("click", () => askDate("When did it start?", "start"));
    $("#act-end", main)?.addEventListener("click", () => askDate("When did it end?", "end"));
    $$("[data-note]", main).forEach((b) => b.addEventListener("click", () => openNote(b.dataset.note)));
    $$("[data-ping]", main).forEach((b) => b.addEventListener("click", () => openPing(b.dataset.ping)));
  },
  calendar(main) {
    const shift = (k) => { const d = parseISO(calMonth + "-01"); d.setMonth(d.getMonth() + k); calMonth = toISO(d).slice(0, 7); render(); };
    $("#cal-prev", main).addEventListener("click", () => shift(-1));
    $("#cal-next", main).addEventListener("click", () => shift(1));
    $("#cal-today", main)?.addEventListener("click", () => { calMonth = todayISO().slice(0, 7); render(); });
    $$("[data-day]", main).forEach((b) => b.addEventListener("click", () => openDaySheet(b.dataset.day)));
  },
  letters(main) {
    $$('input[name="ltab"]', main).forEach((r) => r.addEventListener("change", () => { lettersTab = r.value; render(); $(`input[name="ltab"][value="${lettersTab}"]`)?.focus(); }));
    $$("[data-note]", main).forEach((b) => b.addEventListener("click", () => openNote(b.dataset.note)));
    $$("[data-letter]", main).forEach((b) => b.addEventListener("click", () => openLetter(b.dataset.letter)));
    $("#retry", main)?.addEventListener("click", refreshRemote);
  },
  me(main) {
    fillPushCard();
    $("#share", main)?.addEventListener("change", (e) => { state.settings.shareHeadsUp = e.target.checked; save(); toast(e.target.checked ? "Heads-up on" : "Heads-up off"); });
    $("#share-cycle", main)?.addEventListener("change", (e) => {
      state.settings.shareCycle = e.target.checked;
      if (!e.target.checked) state.settings.shareFeelings = false;
      save(); render(); $("#share-cycle")?.focus();
      toast(e.target.checked ? `${CONFIG.HIS_NAME} can see your cycle now` : `${CONFIG.HIS_NAME} can't see your cycle anymore`);
    });
    $("#share-feel", main)?.addEventListener("change", (e) => {
      state.settings.shareFeelings = e.target.checked; save(); render(); $("#share-feel")?.focus();
      toast(e.target.checked ? "Sharing how you feel" : "Feelings stay on your phone");
    });
    $("#usual", main).addEventListener("click", openUsualSheet);
    $$("[data-day]", main).forEach((b) => b.addEventListener("click", () => openDaySheet(b.dataset.day)));
    $("#export", main).addEventListener("click", exportBackup);
    $("#import", main).addEventListener("change", (e) => { const f = e.target.files[0]; if (f) importBackup(f); e.target.value = ""; });
    $("#signout", main).addEventListener("click", async () => {
      if (!confirm("Sign out? Your logs stay on this phone.")) return;
      await disablePush(sb).catch(() => {});
      await sb.auth.signOut(); location.reload();
    });
  },
};

function askDate(title, kind) {
  const today = todayISO();
  const dlg = openSheet(`${sheetHead(title)}
    <form id="date-form">
      <label class="field"><span>Date</span><input class="input" type="date" name="d" value="${today}" max="${today}" required></label>
      <button class="btn btn-primary btn-block" type="submit">Save</button>
    </form>`);
  dlg.querySelector("#date-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget).get("d");
    dlg.close();
    kind === "start" ? startPeriod(d) : endPeriod(d);
  });
}

function openPing(kind) {
  const label = { cramps: "Cramps 🥺", craving: "Craving 🍜", miss_you: "Miss you 💗" }[kind];
  const dlg = openSheet(`${sheetHead(label)}
    <form id="ping-form">
      <label class="field"><span>Add a message (optional)</span><textarea class="input" name="note" maxlength="300" placeholder="${kind === "craving" ? "e.g. bubble tea and fries" : "Say a little more if you want"}"></textarea></label>
      <p class="error-text" id="ping-err" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">Send to ${esc(CONFIG.HIS_NAME)}</button>
    </form>`);
  dlg.querySelector("#ping-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.currentTarget.querySelector("button[type=submit]");
    btn.disabled = true; btn.textContent = "Sending…";
    try {
      await callNotify(sb, { action: "ping", kind, note: new FormData(e.currentTarget).get("note") });
      dlg.close(); toast(`Sent. ${CONFIG.HIS_NAME} will see it`);
    } catch {
      dlg.querySelector("#ping-err").textContent = "Couldn't send. Check your connection and try again.";
      btn.disabled = false; btn.textContent = `Send to ${CONFIG.HIS_NAME}`;
    }
  });
}

// ---------- sign in & welcome ----------
function showLogin(message = "") {
  document.body.classList.remove("signed-in");
  const main = $("#main");
  main.className = "center-screen";
  main.innerHTML = `
    <h1 class="wordmark">3yo <em>Topu</em></h1>
    <p class="subtitle">Sign in with the account ${esc(CONFIG.HIS_NAME)} made for you. You only do this once.</p>
    <form id="login" novalidate>
      <label class="field"><span>Email</span><input class="input" type="email" name="email" autocomplete="username" required></label>
      <label class="field"><span>Password</span><input class="input" type="password" name="password" autocomplete="current-password" required></label>
      <p class="error-text" id="login-err" role="alert">${esc(message)}</p>
      <button class="btn btn-primary btn-block" type="submit">Sign in</button>
    </form>`;
  $("#login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget), btn = e.currentTarget.querySelector("button");
    const err = $("#login-err");
    if (!f.get("email") || !f.get("password")) { err.textContent = "Enter your email and password."; return; }
    btn.disabled = true; btn.textContent = "Signing in…"; err.textContent = "";
    const { error } = await sb.auth.signInWithPassword({ email: String(f.get("email")).trim(), password: f.get("password") });
    if (error) { err.textContent = error.message === "Invalid login credentials" ? "Email or password is wrong." : `Couldn't sign in: ${error.message || "check your connection"}`; btn.disabled = false; btn.textContent = "Sign in"; return; }
    boot();
  });
}

function showWelcome() {
  document.body.classList.remove("signed-in");
  const main = $("#main");
  main.className = "center-screen";
  const today = todayISO();
  main.innerHTML = `
    <h1 class="wordmark">Hi <em>${esc(CONFIG.HER_NAME)}</em></h1>
    <div class="welcome-note">${esc(CONFIG.WELCOME_MESSAGE)}</div>
    <form id="welcome">
      ${state.periods.length ? "" : `<label class="field"><span>When did your last period start?</span><input class="input" type="date" name="d" max="${today}" required></label>`}
      <p class="error-text" id="w-err" role="alert"></p>
      <button class="btn btn-primary btn-block" type="submit">Continue</button>
    </form>`;
  $("#welcome").addEventListener("submit", (e) => {
    e.preventDefault();
    const d = new FormData(e.currentTarget).get("d");
    if (!state.periods.length) {
      if (!d) { $("#w-err").textContent = "Pick the date it started. A rough guess is fine."; return; }
      state.periods.push({ start: d, end: diffDays(d, today) >= CONFIG.PERIOD_LENGTH ? addDays(d, CONFIG.PERIOD_LENGTH - 1) : null });
    }
    state.settings.welcomed = true; save();
    startApp();
  });
}

function showMessage(title, text, withSignOut) {
  document.body.classList.remove("signed-in");
  const main = $("#main");
  main.className = "center-screen";
  main.innerHTML = `<h1 class="wordmark">3yo <em>Topu</em></h1><div class="card">${stateHTML(title, text)}</div>
    ${withSignOut ? `<p style="text-align:center"><button class="btn btn-plain" id="so">Sign out</button></p>` : ""}`;
  $("#so")?.addEventListener("click", async () => { await sb.auth.signOut(); location.reload(); });
}

function startApp() {
  document.body.classList.add("signed-in");
  nav = nav || createNav({
    current: route, foot: `Made with love by ${CONFIG.HIS_NAME}`,
    sections: [
      { id: "today", label: "Today", sub: todaySub },
      { id: "calendar", label: "Calendar" },
      { id: "letters", label: `From ${CONFIG.HIS_NAME}`, badge: () => (remote.notes || []).some((n) => !n.read_at) || (remote.letters || []).some((l) => !l.opened_at) },
      { id: "trip", label: "Trip" },
      { id: "spending", label: "Spending", sub: () => (spend.loaded && spend.todayTotal() ? `today RM ${spend.todayTotal().toFixed(2)}` : "") },
      { id: "vault", label: "Vault", sub: () => (vault.soonCount ? `${vault.soonCount} expiring soon` : "files and notes") },
      { id: "me", label: "You" },
    ],
  });
  render();
  refreshRemote();
  scheduleForecastSync();
}

async function boot() {
  if (!isConfigured()) return showMessage("Not set up yet", "Fill in shared/config.js first (README step 4).");
  sb = sb || makeClient("her");
  if (!sb) return showMessage("Couldn't start", "The app files didn't load fully. Check your connection and reopen.");
  $("#main").innerHTML = loadingHTML;
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return showLogin();
  try {
    me = await getRole(sb);
  } catch (e) {
    const offline = !navigator.onLine || /fetch|network|load failed/i.test(e?.message || "");
    if (!offline) return showMessage("Couldn't load your account", `Supabase said: ${e?.message || e?.code || "unknown error"}`, true);
    // Offline: trust the saved session and carry on with local data.
    me = { role: "her", user: session.user };
  }
  if (!me || me.role !== "her") {
    me = null;
    return showMessage("Wrong account", "This account isn't linked as Zarifah's. Sign out and use her account.", true);
  }
  if (!state.settings.welcomed) return showWelcome();
  startApp();
}

window.addEventListener("hashchange", () => { render(); $("#main").focus({ preventScroll: true }); window.scrollTo(0, 0); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && me) { render(); refreshRemote(); for (const k of started) shared[k].load(); }
});
registerSW();
window.addEventListener("load", boot);
