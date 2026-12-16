// Shared trip planner, used by both apps (her app and the admin portal).
import {
  $, $$, esc, plural, toast, fmt, todayISO, addDays, diffDays,
  openSheet, sheetHead, loadingHTML, stateHTML, callNotify,
} from "./core.js";
import { uploadFile, openFile } from "./vault.js";

const CATS = {
  transport: ["🚆", "Getting there"],
  stay: ["🏨", "Stay"],
  food: ["🍜", "Food"],
  fun: ["🎡", "Fun"],
  other: ["✨", "Other"],
};
const DEFAULT_TRIP = { title: "Our trip", start_on: "2027-05-17", end_on: null, stops: [] };
const HOME = "Johor Bahru"; // where the trip starts and ends, until you change the route
const STARTER_PACKING = [
  ["both", "Phone chargers"], ["both", "Power bank"], ["both", "Umbrella"],
  ["her", "IC"], ["her", "Jacket for Genting"], ["her", "Comfy walking shoes"],
  ["him", "IC"], ["him", "Jacket for Genting"], ["him", "Comfy walking shoes"],
];
const money = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });

/**
 * @param {object} o
 * @param {() => any} o.sb         Supabase client getter
 * @param {"her"|"him"} o.role
 * @param {{her: string, him: string}} o.names
 * @param {() => void} o.rerender  app's render()
 * @param {(start: string, end: string) => string | null} [o.privateHint] her-only note (never sent anywhere)
 */
export function createTrip({ sb, role, names, rerender, privateHint }) {
  const other = role === "her" ? "him" : "her";
  const s = { trip: undefined, items: [], spent: [], files: [], loading: false, error: false, tab: "where", destFilter: "" };

  async function load() {
    s.loading = true; s.error = false; rerender();
    try {
      const { data: trips, error } = await sb().from("trips").select("*").order("created_at", { ascending: true }).limit(1);
      if (error) throw error;
      s.trip = trips[0] ?? null;
      if (s.trip) {
        const { data, error: e2 } = await sb().from("trip_items").select("*").eq("trip_id", s.trip.id).order("created_at", { ascending: true });
        if (e2) throw e2;
        s.items = data;
        const [ex, vf] = await Promise.all([
          sb().from("expenses").select("amount, category").eq("trip_id", s.trip.id),
          sb().from("vault_items").select("*").not("trip_item_id", "is", null),
        ]);
        s.spent = ex.data || []; s.files = vf.data || [];
      } else s.items = [];
    } catch (e) {
      console.warn(e); s.error = true;
    } finally {
      s.loading = false; rerender();
    }
  }

  // ---------- helpers ----------
  const tripDays = () => {
    const t = s.trip;
    if (!t?.start_on) return [];
    const end = t.end_on && diffDays(t.start_on, t.end_on) >= 0 ? t.end_on : t.start_on;
    const n = Math.min(diffDays(t.start_on, end) + 1, 21);
    return Array.from({ length: n }, (_, i) => addDays(t.start_on, i));
  };
  const nameOf = (r) => (r === "her" ? names.her : r === "him" ? names.him : "Shared");
  const likedByMe = (it) => (role === "her" ? it.liked_her : it.liked_him);
  const likedByOther = (it) => (role === "her" ? it.liked_him : it.liked_her);

  // ---------- views ----------
  function view() {
    if (s.trip === undefined) return `<h1 class="large-title">Our trip</h1>${s.error ? errorState() : loadingHTML}`;
    if (s.trip === null) {
      return `<h1 class="large-title">Our trip</h1>
        <p class="subtitle">Decide together, then keep everything here for the trip.</p>
        <div class="trip-start">
          <p class="row-title" style="margin:0 0 6px">Not sure where yet? That's the point.</p>
          <p style="margin:0 0 16px">Suggest places, heart each other's picks, collect ideas, then choose. Starts 17 May; you can change the dates any time.</p>
          <button class="btn btn-primary btn-block" id="trip-create">Start planning</button>
        </div>`;
    }
    const t = s.trip, days = tripDays();
    const until = t.start_on ? diffDays(todayISO(), t.start_on) : null;
    const dateLine = !t.start_on ? "Dates not set"
      : !t.end_on ? `From ${fmt.short(t.start_on)} · length not set yet`
      : `${fmt.short(t.start_on)}${days.length > 1 ? " to " + fmt.short(days[days.length - 1]) : ""} · ${plural(days.length, "day")}`;
    const countdown = until === null ? "" : until > 0 ? ` · ${plural(until, "day")} to go` : until === 0 ? " · Today!" : "";
    const hint = privateHint && t.start_on ? privateHint(t.start_on, days[days.length - 1]) : null;
    const seg = [["where", "Where"], ["ideas", "Ideas"], ["plan", "Plan"], ["pack", "Pack"], ["budget", "Budget"]]
      .map(([v, l]) => `<label><input type="radio" name="ttab" value="${v}" ${s.tab === v ? "checked" : ""}><span>${l}</span></label>`).join("");

    const body = { where: whereView, plan: planView, ideas: ideasView, pack: packView, budget: budgetView }[s.tab]();
    return `
      <div class="fab-row"><h1 class="large-title">${esc(t.title)}</h1>
        <button class="icon-btn" id="trip-edit" aria-label="Edit route and dates"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg></button></div>
      <p class="subtitle">${esc(dateLine + countdown)}</p>
      <section class="trip-route-card" aria-label="Route">${routeHTML(t.stops)}</section>
      ${hint ? `<div class="trip-hint" role="note"><strong>Just for you:</strong> ${esc(hint)}</div>` : ""}
      ${s.error ? `<p class="offline-banner" role="status">Couldn't refresh. Showing the last copy.</p>` : ""}
      <div class="segmented" role="radiogroup" aria-label="Trip section" style="margin-top:16px">${seg}</div>
      ${body}`;
  }

  function errorState() {
    return stateHTML("Couldn't load the trip", "Check your connection.", `<button class="btn btn-soft" data-trip-retry>Try again</button>`);
  }

  function routeHTML(stops) {
    const list = (stops || []).filter(Boolean);
    if (!list.length) {
      const n = s.items.filter((i) => i.kind === "place").length;
      return `<div class="trip-undecided"><span class="trip-bead end" aria-hidden="true"></span>
        <span><span class="row-title" style="display:block">Where to? Not decided yet</span>
        <span class="row-sub">${n ? `${plural(n, "place")} suggested. Choose in the Where tab.` : "Suggest places in the Where tab."}</span></span></div>`;
    }
    return `<ol class="trip-route" style="--edge:${(50 / list.length).toFixed(2)}%">${list.map((st, i) =>
      `<li><span class="trip-bead ${i === 0 || i === list.length - 1 ? "end" : ""}" aria-hidden="true"></span><span class="trip-stop">${esc(st)}</span></li>`).join("")}</ol>`;
  }

  function itemRow(it, { showDay = false } = {}) {
    const [emoji] = CATS[it.category] || CATS.other;
    const nFiles = s.files.filter((f) => f.trip_item_id === it.id).length;
    const sub = [it.at_time, showDay && it.day ? fmt.short(it.day) : "", it.dest ? "📍 " + it.dest : "", it.place, nFiles ? `📎 ${nFiles}` : ""].filter(Boolean).join(" · ");
    return `<li><div class="row trip-item ${it.done ? "is-done" : ""}">
      <button class="trip-check" data-done="${it.id}" role="checkbox" aria-checked="${it.done}" aria-label="Done: ${esc(it.title)}"><span aria-hidden="true"></span></button>
      <button class="grow trip-open" data-item="${it.id}">
        <span class="row-title">${emoji} ${esc(it.title)}</span>
        ${sub ? `<span class="row-sub">${esc(sub)}</span>` : ""}
      </button>
      <span class="trip-meta">${it.cost != null ? `<span class="trip-cost">${esc(money.format(it.cost))}</span>` : ""}${it.booked ? `<span class="status read">Booked</span>` : ""}</span>
    </div></li>`;
  }

  function planView() {
    const plan = s.items.filter((i) => i.kind === "plan");
    const days = tripDays();
    const byTime = (a, b) => (a.at_time || "99").localeCompare(b.at_time || "99");
    let html = "";
    days.forEach((d, i) => {
      const its = plan.filter((x) => x.day === d).sort(byTime);
      html += `<div class="trip-day"><h2 class="section-title">Day ${i + 1} <span class="trip-day-date">${esc(fmt.short(d))}</span></h2>
        ${its.length ? `<ul class="list">${its.map((x) => itemRow(x)).join("")}</ul>` : ""}
        <button class="btn btn-plain" data-add-plan="${d}">+ Add to day ${i + 1}</button></div>`;
    });
    const loose = plan.filter((x) => !x.day || !days.includes(x.day)).sort(byTime);
    if (loose.length || !days.length) {
      html += `<h2 class="section-title">${days.length ? "Not on a day yet" : "Plan"}</h2>
        ${loose.length ? `<ul class="list">${loose.map((x) => itemRow(x, { showDay: true })).join("")}</ul>` : ""}
        <button class="btn btn-plain" data-add-plan="">+ Add to plan</button>`;
    }
    if (!plan.length) html = `<div class="card" style="margin-top:4px">${stateHTML("Nothing planned yet", "Add the first stop, or move something over from Ideas.")}</div>` + html;
    return html;
  }

  // ----- Where: suggest, heart and choose destinations -----
  function whereView() {
    const places = s.items.filter((i) => i.kind === "place").sort((a, b) =>
      (b.chosen - a.chosen) || ((b.liked_her && b.liked_him) - (a.liked_her && a.liked_him)) || ((b.liked_her + b.liked_him) - (a.liked_her + a.liked_him)));
    const list = places.length ? `<ul class="list">${places.map((it) => {
      const both = it.liked_her && it.liked_him;
      const ideas = s.items.filter((x) => x.kind === "idea" && x.dest === it.title).length;
      const line = it.chosen ? "Chosen ✓" : both ? "You both love this 💗" : likedByOther(it) ? `${nameOf(other)} loves this` : `Suggested by ${nameOf(it.created_by)}`;
      const extra = [ideas ? plural(ideas, "idea") : "", it.cost != null ? `about ${money.format(it.cost)}` : ""].filter(Boolean).join(" · ");
      return `<li><div class="row ${it.chosen ? "trip-chosen" : ""}">
        <button class="grow trip-open" data-place="${it.id}">
          <span class="row-title">📍 ${esc(it.title)}</span>
          <span class="row-sub">${esc(line)}${extra ? " · " + esc(extra) : ""}</span>
        </button>
        ${heartBtn(it)}
      </div></li>`;
    }).join("")}</ul>` : `<div class="card">${stateHTML("No places yet", "KL? Genting? Penang? Add every place you're thinking of, even the wild ones. Heart the ones you like, then choose.")}</div>`;
    const chosen = places.filter((p) => p.chosen).length;
    return `${chosen ? "" : `<p class="footnote" style="margin:0 4px 10px">Nothing chosen yet. Tap a place to choose it; you can pick more than one.</p>`}
      ${list}<p style="margin-top:12px"><button class="btn btn-soft btn-block" data-add-place>+ Suggest a place</button></p>`;
  }

  function heartBtn(it) {
    return `<button class="trip-heart ${likedByMe(it) ? "on" : ""}" data-like="${it.id}" aria-pressed="${likedByMe(it)}" aria-label="Love this: ${esc(it.title)}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg></button>`;
  }

  function openPlaceSheet(item) {
    const it = item || { kind: "place" };
    const dlg = openSheet(`${sheetHead(item ? it.title : "Suggest a place")}
      <form id="place-form">
        <label class="field"><span>Place</span><input class="input" name="title" maxlength="60" required value="${esc(it.title || "")}" placeholder="e.g. Penang, Genting, Melaka"></label>
        <label class="field"><span>Why this place? (optional)</span><textarea class="input" name="note" maxlength="1000" style="min-height:90px" placeholder="Food, beach, cold weather, never been...">${esc(it.note || "")}</textarea></label>
        <label class="field"><span>Rough budget in RM (optional)</span><input class="input" type="number" inputmode="decimal" min="0" step="1" name="cost" value="${it.cost ?? ""}"></label>
        ${item ? `<p class="footnote" style="margin:-4px 4px 14px">Suggested by ${esc(nameOf(it.created_by))}${it.liked_her && it.liked_him ? " · you both love it" : ""}</p>` : ""}
        <p class="error-text" id="place-err" role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">${item ? "Save" : "Add place"}</button>
        ${item ? `<button type="button" class="btn btn-soft btn-block" id="place-choose" style="margin-top:10px">${it.chosen ? "Take it off the route" : "Choose this place"}</button>
          <p style="text-align:center;margin-top:8px"><button type="button" class="btn btn-danger" id="place-del">Delete</button></p>` : ""}
      </form>`);
    const form = dlg.querySelector("#place-form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = form.elements, err = dlg.querySelector("#place-err");
      const title = f.title.value.trim();
      if (!title) { err.textContent = "Type a place first."; return; }
      if (s.items.some((x) => x.kind === "place" && x.id !== it.id && x.title.toLowerCase() === title.toLowerCase())) { err.textContent = "That place is already on the list."; return; }
      const cost = f.cost.value.trim() === "" ? null : Number(f.cost.value);
      if (cost !== null && (!isFinite(cost) || cost < 0)) { err.textContent = "Budget should be a number, like 800."; return; }
      const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
      try {
        const oldTitle = it.title;
        await saveItem({ kind: "place", title, note: f.note.value.trim() || null, cost }, item?.id);
        if (item && oldTitle !== title) await renamePlace(oldTitle, title);
        dlg.close(); toast(item ? "Saved" : "Place added");
      } catch { err.textContent = "Couldn't save. Check your connection."; btn.disabled = false; }
    });
    dlg.querySelector("#place-choose")?.addEventListener("click", async () => {
      dlg.close();
      await setChosen(it, !it.chosen);
    });
    dlg.querySelector("#place-del")?.addEventListener("click", async () => {
      if (!confirm(`Delete ${it.title} from the list?`)) return;
      try { if (it.chosen) await setChosen(it, false); await deleteItem(it.id); dlg.close(); toast("Deleted"); } catch { toast("Couldn't delete"); }
    });
  }

  /** Choosing a place puts it on the route, between the start and the way home. */
  async function setChosen(place, chosen) {
    await patch(place.id, { chosen });
    let stops = [...(s.trip.stops || [])];
    if (chosen) {
      if (!stops.length) stops = [HOME, HOME];
      if (!stops.includes(place.title)) stops.splice(stops.length - 1, 0, place.title);
    } else {
      stops = stops.filter((x) => x !== place.title);
      if (stops.length === 2 && stops[0] === HOME && stops[1] === HOME) stops = [];
    }
    await updateTrip({ stops });
    toast(chosen ? `${place.title} is on the route` : `${place.title} taken off the route`);
  }
  async function renamePlace(from, to) {
    const stops = (s.trip.stops || []).map((x) => (x === from ? to : x));
    if (stops.join() !== (s.trip.stops || []).join()) await updateTrip({ stops });
    for (const x of s.items.filter((i) => i.dest === from)) await patch(x.id, { dest: to });
  }
  async function updateTrip(change) {
    const { error } = await sb().from("trips").update(change).eq("id", s.trip.id);
    if (error) { toast("Couldn't update the route"); return; }
    Object.assign(s.trip, change); rerender();
  }

  function ideasView() {
    const placeNames = s.items.filter((i) => i.kind === "place").map((i) => i.title);
    if (s.destFilter && !placeNames.includes(s.destFilter)) s.destFilter = "";
    const filter = placeNames.length ? `<div class="chips trip-filter" role="radiogroup" aria-label="Show ideas for">
      ${["", ...placeNames].map((n) => `<label class="chip"><input type="radio" name="dfilter" value="${esc(n)}" ${s.destFilter === n ? "checked" : ""}><span>${n ? "📍 " + esc(n) : "All"}</span></label>`).join("")}
    </div>` : "";
    const ideas = s.items.filter((i) => i.kind === "idea" && (!s.destFilter || i.dest === s.destFilter))
      .sort((a, b) => (b.liked_her && b.liked_him) - (a.liked_her && a.liked_him));
    const list = ideas.length ? `<ul class="list">${ideas.map((it) => {
      const both = it.liked_her && it.liked_him;
      const [emoji] = CATS[it.category] || CATS.other;
      const otherLine = likedByOther(it) ? `${nameOf(other)} loves this` : `Added by ${nameOf(it.created_by)}`;
      return `<li><div class="row">
        <button class="grow trip-open" data-item="${it.id}">
          <span class="row-title">${emoji} ${esc(it.title)}</span>
          <span class="row-sub">${both ? "You both love this 💗" : esc(otherLine)}${it.dest ? " · 📍 " + esc(it.dest) : ""}${it.place ? " · " + esc(it.place) : ""}</span>
        </button>
        ${heartBtn(it)}
      </div></li>`;
    }).join("")}</ul>` : `<div class="card">${stateHTML("No ideas yet", "Anything you might want to do, eat or see. Heart each other's ideas, then move the favourites into the plan.")}</div>`;
    return `${filter}${list}<p style="margin-top:12px"><button class="btn btn-soft btn-block" data-add-idea>+ Add an idea${s.destFilter ? " for " + esc(s.destFilter) : ""}</button></p>`;
  }

  function packView() {
    const pack = s.items.filter((i) => i.kind === "pack");
    if (!pack.length) {
      return `<div class="card">${stateHTML("Packing list is empty", "Start with a few basics, then add your own.")}
        <button class="btn btn-soft btn-block" id="pack-starter">Add a starter list</button></div>
        ${["her", "him", "both"].map(packGroup).join("")}`;
    }
    return ["her", "him", "both"].map(packGroup).join("");
  }
  function packGroup(owner) {
    const its = s.items.filter((i) => i.kind === "pack" && i.owner === owner);
    const left = its.filter((i) => !i.done).length;
    return `<h2 class="section-title">${esc(owner === "both" ? "Shared" : nameOf(owner) + "'s bag")}
        ${its.length ? `<span class="trip-day-date">${left ? left + " to pack" : "All packed"}</span>` : ""}</h2>
      ${its.length ? `<ul class="list">${its.map((it) => `<li><div class="row trip-item ${it.done ? "is-done" : ""}">
        <button class="trip-check" data-done="${it.id}" role="checkbox" aria-checked="${it.done}" aria-label="Packed: ${esc(it.title)}"><span aria-hidden="true"></span></button>
        <span class="grow row-title">${esc(it.title)}</span>
        <button class="btn btn-plain trip-del" data-del="${it.id}" aria-label="Remove ${esc(it.title)}">Remove</button>
      </div></li>`).join("")}</ul>` : ""}
      <form class="pack-add" data-owner="${owner}">
        <label class="visually-hidden" for="pack-${owner}">Add to ${esc(owner === "both" ? "shared" : nameOf(owner) + "'s")} list</label>
        <input class="input" id="pack-${owner}" name="title" maxlength="120" placeholder="Add an item">
        <button class="btn btn-soft" type="submit">Add</button>
      </form>`;
  }

  function budgetView() {
    const costed = s.items.filter((i) => (i.kind === "plan" || i.kind === "idea") && i.cost != null);
    const spentTotal = s.spent.reduce((a, e) => a + Number(e.amount), 0);
    const plannedTotal = costed.filter((i) => i.kind === "plan").reduce((a, i) => a + Number(i.cost), 0);
    const actual = spentTotal ? `<section class="trip-total" aria-label="Spent on the trip" style="margin-bottom:14px;background:var(--pink-soft)">
        <span class="trip-total-num">${esc(money.format(spentTotal))}</span>
        <span class="trip-total-lbl">actually spent on the trip${plannedTotal ? ` · ${Math.round((spentTotal / plannedTotal) * 100)}% of the plan` : ""}</span>
        ${plannedTotal ? `<span class="trip-bar-track" aria-hidden="true" style="margin-top:6px"><i style="width:${Math.min(100, (spentTotal / plannedTotal) * 100).toFixed(1)}%"></i></span>` : ""}
        <span class="trip-total-sub">From payments marked as part of the trip in Spending</span>
      </section>` : "";
    if (!costed.length) return actual + `<div class="card">${stateHTML("No costs yet", "Add a cost to any plan item or idea and it adds up here.")}</div>`;
    const planned = costed.filter((i) => i.kind === "plan");
    const total = planned.reduce((a, i) => a + Number(i.cost), 0);
    const booked = planned.filter((i) => i.booked).reduce((a, i) => a + Number(i.cost), 0);
    const ideasTotal = costed.filter((i) => i.kind === "idea").reduce((a, i) => a + Number(i.cost), 0);
    const byCat = Object.keys(CATS).map((c) => [c, planned.filter((i) => i.category === c).reduce((a, i) => a + Number(i.cost), 0)]).filter(([, v]) => v > 0);
    const max = Math.max(1, ...byCat.map(([, v]) => v));
    return `${actual}
      <section class="trip-total" aria-label="Trip total">
        <span class="trip-total-num">${esc(money.format(total))}</span>
        <span class="trip-total-lbl">planned so far · ${esc(money.format(total / 2))} each if you split it</span>
        <span class="trip-total-sub">${esc(money.format(booked))} already booked${ideasTotal ? ` · ${esc(money.format(ideasTotal))} more in ideas` : ""}</span>
      </section>
      ${byCat.length ? `<h2 class="section-title">By type</h2><div class="card">${byCat.map(([c, v]) => `
        <div class="trip-bar"><span class="trip-bar-lbl">${CATS[c][0]} ${CATS[c][1]}</span><span class="trip-bar-val">${esc(money.format(v))}</span>
        <span class="trip-bar-track" aria-hidden="true"><i style="width:${Math.max(4, (v / max) * 100).toFixed(1)}%"></i></span></div>`).join("")}</div>` : ""}
      <h2 class="section-title">Everything with a cost</h2>
      <ul class="list">${costed.sort((a, b) => Number(b.cost) - Number(a.cost)).map((x) => itemRow(x, { showDay: true })).join("")}</ul>`;
  }

  // ---------- sheets ----------
  function openItemSheet(item, defaults = {}) {
    const it = item || { kind: "plan", category: "fun", ...defaults };
    const days = tripDays();
    const dayOpts = `<option value="">No day yet</option>` + days.map((d, i) =>
      `<option value="${d}" ${it.day === d ? "selected" : ""}>Day ${i + 1}, ${esc(fmt.short(d))}</option>`).join("");
    const placeNames = s.items.filter((x) => x.kind === "place").map((x) => x.title);
    if (it.dest && !placeNames.includes(it.dest)) placeNames.push(it.dest);
    const destOpts = `<option value="">Anywhere</option>` + placeNames.map((n) => `<option ${it.dest === n ? "selected" : ""}>${esc(n)}</option>`).join("");
    const cats = Object.entries(CATS).map(([k, [e, l]]) =>
      `<label class="chip"><input type="radio" name="category" value="${k}" ${it.category === k ? "checked" : ""}><span>${e} ${l}</span></label>`).join("");
    const dlg = openSheet(`${sheetHead(item ? "Edit" : it.kind === "idea" ? "New idea" : "Add to plan")}
      <form id="item-form">
        <div class="segmented" role="radiogroup" aria-label="Where it goes">
          <label><input type="radio" name="kind" value="plan" ${it.kind === "plan" ? "checked" : ""}><span>In the plan</span></label>
          <label><input type="radio" name="kind" value="idea" ${it.kind === "idea" ? "checked" : ""}><span>Just an idea</span></label>
        </div>
        <label class="field"><span>What</span><input class="input" name="title" maxlength="120" required value="${esc(it.title || "")}" placeholder="e.g. Ice skating, dinner at Bukit Bintang"></label>
        <div class="trip-two" id="when-row">
          <label class="field"><span>Day</span><select class="input" name="day">${dayOpts}</select></label>
          <label class="field"><span>Time</span><input class="input" type="time" name="at_time" value="${esc(it.at_time || "")}"></label>
        </div>
        <div class="trip-two">
          <label class="field"><span>For which place</span><select class="input" name="dest">${destOpts}</select></label>
          <label class="field"><span>Spot (optional)</span><input class="input" name="place" maxlength="120" value="${esc(it.place || "")}" placeholder="e.g. Jalan Alor"></label>
        </div>
        <fieldset style="border:0;padding:0;margin:0 0 14px"><legend class="field-legend">Type</legend><div class="chips">${cats}</div></fieldset>
        <div class="trip-two">
          <label class="field"><span>Cost in RM (optional)</span><input class="input" type="number" inputmode="decimal" min="0" step="0.01" name="cost" value="${it.cost ?? ""}"></label>
          <label class="field trip-switch-field"><span>Booked</span><input class="switch" type="checkbox" role="switch" name="booked" ${it.booked ? "checked" : ""}></label>
        </div>
        <label class="field"><span>Notes (optional)</span><textarea class="input" name="note" maxlength="1000" style="min-height:80px" placeholder="Booking number, link, what to bring">${esc(it.note || "")}</textarea></label>
        ${item ? `<div class="field"><span class="field-legend" style="display:block">Files (tickets, bookings)</span>
          <div class="trip-files">${s.files.filter((f) => f.trip_item_id === it.id).map((f) =>
            `<button type="button" class="btn btn-soft trip-file" data-file="${f.id}">📎 ${esc(f.title)}</button>`).join("")}
          <label class="btn btn-plain" for="item-attach">+ Attach a file</label></div>
          <input id="item-attach" type="file" accept="image/*,application/pdf" class="visually-hidden">
          <span class="footnote" style="display:block;margin-top:4px">Saved in the Vault's Trip folder and kept on both phones for offline use.</span></div>` : ""}
        ${item ? `<p class="footnote" style="margin:-4px 4px 14px">Added by ${esc(nameOf(it.created_by))}</p>` : ""}
        <p class="error-text" id="item-err" role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">${item ? "Save" : "Add"}</button>
        ${item ? `<p style="text-align:center;margin-top:8px"><button type="button" class="btn btn-danger" id="item-del">Delete</button></p>` : ""}
      </form>`);
    const form = dlg.querySelector("#item-form");
    dlg.querySelectorAll("[data-file]").forEach((b) => b.addEventListener("click", () => {
      const f = s.files.find((x) => String(x.id) === b.dataset.file); if (f) openFile(sb(), f);
    }));
    dlg.querySelector("#item-attach")?.addEventListener("change", async (ev) => {
      const file = ev.target.files[0]; if (!file) return;
      const lbl = dlg.querySelector('label[for="item-attach"]'); lbl.textContent = "Uploading…";
      try {
        const v = await uploadFile(sb(), role, file, { folder: "Trip", title: `${it.title} · ${file.name.replace(/\.\w+$/, "")}`, trip_item_id: it.id });
        s.files.push(v);
        lbl.insertAdjacentHTML("beforebegin", `<button type="button" class="btn btn-soft trip-file" data-file="${v.id}">📎 ${esc(v.title)}</button>`);
        lbl.previousElementSibling.addEventListener("click", () => openFile(sb(), v));
        toast("Attached"); rerender();
      } catch (x) { toast(x?.message === "too-big" ? "That file is over 50 MB" : "Couldn't upload"); }
      lbl.textContent = "+ Attach a file";
    });
    const syncKind = () => { dlg.querySelector("#when-row").hidden = form.elements.kind.value !== "plan"; };
    form.querySelectorAll('input[name="kind"]').forEach((r) => r.addEventListener("change", syncKind));
    syncKind();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = form.elements, err = dlg.querySelector("#item-err");
      const title = f.title.value.trim();
      if (!title) { err.textContent = "Give it a name first."; return; }
      const costRaw = f.cost.value.trim();
      const cost = costRaw === "" ? null : Number(costRaw);
      if (cost !== null && (!isFinite(cost) || cost < 0)) { err.textContent = "Cost should be a number, like 120 or 45.50."; return; }
      const kind = f.kind.value;
      const row = {
        kind, title, category: f.category.value || "fun", cost, booked: f.booked.checked,
        place: f.place.value.trim() || null, note: f.note.value.trim() || null, dest: f.dest.value || null,
        day: kind === "plan" ? f.day.value || null : null,
        at_time: kind === "plan" ? f.at_time.value || null : null,
      };
      const btn = form.querySelector("button[type=submit]"); btn.disabled = true;
      try {
        await saveItem(row, item?.id);
        dlg.close();
        toast(item ? "Saved" : kind === "idea" ? "Idea added" : "Added to the plan");
      } catch { err.textContent = "Couldn't save. Check your connection."; btn.disabled = false; }
    });
    dlg.querySelector("#item-del")?.addEventListener("click", async () => {
      if (!confirm(`Delete "${it.title}"?`)) return;
      try { await deleteItem(it.id); dlg.close(); toast("Deleted"); } catch { toast("Couldn't delete"); }
    });
  }

  function openTripSheet() {
    const t = s.trip;
    const stops = [...(t.stops || [])];
    while (stops.length < 6) stops.push("");
    const dlg = openSheet(`${sheetHead("Route and dates")}
      <form id="trip-form">
        <label class="field"><span>Trip name</span><input class="input" name="title" maxlength="80" required value="${esc(t.title)}"></label>
        <div class="trip-two">
          <label class="field"><span>First day</span><input class="input" type="date" name="start_on" value="${esc(t.start_on || "")}"></label>
          <label class="field"><span>Last day</span><input class="input" type="date" name="end_on" value="${esc(t.end_on || "")}"></label>
        </div>
        <fieldset style="border:0;padding:0;margin:0 0 6px"><legend class="field-legend">Stops, in order</legend>
          ${stops.map((st, i) => `<label class="visually-hidden" for="stop-${i}">Stop ${i + 1}</label>
            <input class="input" id="stop-${i}" name="stop" maxlength="40" value="${esc(st)}" placeholder="Stop ${i + 1}${i > 3 ? " (optional)" : ""}" style="margin-bottom:8px">`).join("")}
        </fieldset>
        <p class="error-text" id="trip-err" role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">Save</button>
      </form>`);
    const form = dlg.querySelector("#trip-form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = form.elements, err = dlg.querySelector("#trip-err");
      const start = f.start_on.value || null, end = f.end_on.value || null;
      if (start && end && diffDays(start, end) < 0) { err.textContent = "The last day can't be before the first day."; return; }
      if (start && end && diffDays(start, end) > 20) { err.textContent = "Keep it to 21 days or fewer."; return; }
      const row = {
        title: f.title.value.trim() || "Our trip", start_on: start, end_on: end,
        stops: [...form.querySelectorAll('input[name="stop"]')].map((x) => x.value.trim()).filter(Boolean),
      };
      const { error } = await sb().from("trips").update(row).eq("id", t.id);
      if (error) { err.textContent = "Couldn't save. Check your connection."; return; }
      Object.assign(s.trip, row); dlg.close(); toast("Saved"); rerender();
    });
  }

  // ---------- writes ----------
  async function saveItem(row, id) {
    if (id) {
      const { data, error } = await sb().from("trip_items").update(row).eq("id", id).select().single();
      if (error) throw error;
      s.items = s.items.map((x) => (x.id === id ? data : x));
    } else {
      const { data, error } = await sb().from("trip_items").insert({ ...row, trip_id: s.trip.id, created_by: role }).select().single();
      if (error) throw error;
      s.items.push(data);
      if (row.kind !== "pack") callNotify(sb(), { action: "trip_update", kind: row.kind, what: row.title }).catch(() => {});
    }
    rerender();
  }
  async function patch(id, change) {
    const it = s.items.find((x) => String(x.id) === String(id));
    if (!it) return;
    const before = { ...it };
    Object.assign(it, change); rerender();
    const { error } = await sb().from("trip_items").update(change).eq("id", it.id);
    if (error) { Object.assign(it, before); rerender(); toast("Couldn't save. Check your connection."); }
  }
  async function deleteItem(id) {
    const { error } = await sb().from("trip_items").delete().eq("id", id);
    if (error) throw error;
    s.items = s.items.filter((x) => x.id !== id); rerender();
  }

  // ---------- events ----------
  function bind(main) {
    $$("[data-trip-retry]", main).forEach((b) => b.addEventListener("click", load));
    $("#trip-create", main)?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      const { data, error } = await sb().from("trips").insert(DEFAULT_TRIP).select().single();
      if (error) { toast("Couldn't create the trip"); e.currentTarget.disabled = false; return; }
      s.trip = data; s.items = []; rerender();
    });
    $("#trip-edit", main)?.addEventListener("click", openTripSheet);
    $$('input[name="ttab"]', main).forEach((r) => r.addEventListener("change", () => {
      s.tab = r.value; rerender(); $(`input[name="ttab"][value="${s.tab}"]`)?.focus();
    }));
    $$("[data-add-plan]", main).forEach((b) => b.addEventListener("click", () => openItemSheet(null, { kind: "plan", day: b.dataset.addPlan || null })));
    $("[data-add-idea]", main)?.addEventListener("click", () => openItemSheet(null, { kind: "idea", dest: s.destFilter || null }));
    $$('input[name="dfilter"]', main).forEach((r) => r.addEventListener("change", () => {
      s.destFilter = r.value; rerender(); $(`input[name="dfilter"][value="${CSS.escape(s.destFilter)}"]`)?.focus();
    }));
    $("[data-add-place]", main)?.addEventListener("click", () => openPlaceSheet(null));
    $$("[data-place]", main).forEach((b) => b.addEventListener("click", () => {
      const it = s.items.find((x) => String(x.id) === b.dataset.place);
      if (it) openPlaceSheet(it);
    }));
    $$("[data-item]", main).forEach((b) => b.addEventListener("click", () => {
      const it = s.items.find((x) => String(x.id) === b.dataset.item);
      if (it) openItemSheet(it);
    }));
    $$("[data-done]", main).forEach((b) => b.addEventListener("click", () => {
      const it = s.items.find((x) => String(x.id) === b.dataset.done);
      if (it) patch(it.id, { done: !it.done });
    }));
    $$("[data-like]", main).forEach((b) => b.addEventListener("click", () => {
      const it = s.items.find((x) => String(x.id) === b.dataset.like);
      if (it) patch(it.id, role === "her" ? { liked_her: !it.liked_her } : { liked_him: !it.liked_him });
    }));
    $$("[data-del]", main).forEach((b) => b.addEventListener("click", async () => {
      try { await deleteItem(Number(b.dataset.del)); } catch { toast("Couldn't remove"); }
    }));
    $$(".pack-add", main).forEach((form) => form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = form.elements.title.value.trim();
      if (!title) return;
      try { await saveItem({ kind: "pack", title, owner: form.dataset.owner }); $(`#pack-${form.dataset.owner}`)?.focus(); }
      catch { toast("Couldn't add. Check your connection."); }
    }));
    $("#pack-starter", main)?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      const rows = STARTER_PACKING.map(([owner, title]) => ({ trip_id: s.trip.id, kind: "pack", owner, title, created_by: role }));
      const { data, error } = await sb().from("trip_items").insert(rows).select();
      if (error) { toast("Couldn't add the list"); e.currentTarget.disabled = false; return; }
      s.items.push(...data); rerender();
    });
  }

  return { view, bind, load, get loaded() { return s.trip !== undefined; } };
}
