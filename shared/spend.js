// Spending tracker, shared by both. Every payment you key in adds up here:
// where it went (ranked by category), day by day, and the running total.
import {
  $, $$, esc, plural, toast, fmt, todayISO, addDays, diffDays, parseISO,
  openSheet, sheetHead, loadingHTML, stateHTML,
} from "./core.js";
import { uploadFile, openFile } from "./vault.js";

export const SPEND_CATS = {
  food: ["🍜", "Food"], activities: ["🎡", "Activities"], fuel: ["⛽", "Fuel"], hotel: ["🏨", "Hotel"],
  flight: ["✈️", "Flights"], transport: ["🚆", "Transport"], shopping: ["🛍️", "Shopping"], other: ["✨", "Other"],
};
const money = new Intl.NumberFormat("en-MY", { style: "currency", currency: "MYR" });
const monthKey = (iso) => iso.slice(0, 7);
const monthName = (key) => parseISO(key + "-01").toLocaleDateString("en-GB", { month: "short", year: "2-digit" });

export function createSpend({ sb, role, names, rerender }) {
  const s = { rows: null, trip: null, error: false, period: "week", cat: "", pick: null };
  const nameOf = (r) => (r === "her" ? names.her : names.him);

  async function load() {
    s.error = false; if (s.rows === null) rerender();
    try {
      const [e, t] = await Promise.all([
        sb().from("expenses").select("*").order("spent_on", { ascending: false }).order("created_at", { ascending: false }).limit(3000),
        sb().from("trips").select("id, title, start_on, end_on").order("created_at", { ascending: true }).limit(1),
      ]);
      if (e.error) throw e.error;
      s.rows = e.data; s.trip = t.data?.[0] ?? null;
    } catch (x) { console.warn(x); s.error = true; }
    rerender();
  }

  // ---------- period maths ----------
  function range(period) {
    const today = todayISO();
    if (period === "today") return { from: today, to: today };
    if (period === "week") return { from: addDays(today, -6), to: today };
    if (period === "month") return { from: today.slice(0, 8) + "01", to: today };
    if (period === "trip") return s.trip?.start_on ? { from: s.trip.start_on, to: s.trip.end_on || today } : null;
    const all = s.rows || [];
    return all.length ? { from: all[all.length - 1].spent_on, to: today } : { from: today, to: today };
  }
  function inPeriod(period) {
    const rows = s.rows || [];
    if (period === "trip") return s.trip ? rows.filter((r) => r.trip_id === s.trip.id) : [];
    const r = range(period);
    return rows.filter((x) => x.spent_on >= r.from && x.spent_on <= r.to);
  }
  function previous(period) {
    const rows = s.rows || [], today = todayISO();
    if (period === "week") { const from = addDays(today, -13), to = addDays(today, -7); return { label: "the 7 days before", rows: rows.filter((x) => x.spent_on >= from && x.spent_on <= to) }; }
    if (period === "month") {
      const d = parseISO(today); const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1);
      const key = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
      const sameDay = `${key}-${String(Math.min(d.getDate(), new Date(prev.getFullYear(), prev.getMonth() + 1, 0).getDate())).padStart(2, "0")}`;
      return { label: "this point last month", rows: rows.filter((x) => x.spent_on >= key + "-01" && x.spent_on <= sameDay) };
    }
    if (period === "today") { const y = addDays(today, -1); return { label: "yesterday", rows: rows.filter((x) => x.spent_on === y) }; }
    return null;
  }
  const sum = (rows) => rows.reduce((a, r) => a + Number(r.amount), 0);

  // ---------- view ----------
  function view() {
    const head = `<h1 class="large-title">Spending</h1><p class="subtitle">Everything you both pay for, in one place</p>`;
    if (s.rows === null) return head + (s.error ? stateHTML("Couldn't load spending", "Check your connection.", `<button class="btn btn-soft" data-spend-retry>Try again</button>`) : loadingHTML);
    if (s.period === "trip" && !s.trip) s.period = "week";
    const periods = [["today", "Today"], ["week", "7 days"], ["month", "Month"], ...(s.trip ? [["trip", "Trip"]] : []), ["all", "All"]];
    const seg = `<div class="segmented" role="radiogroup" aria-label="Period">${periods.map(([v, l]) =>
      `<label><input type="radio" name="speriod" value="${v}" ${s.period === v ? "checked" : ""}><span>${l}</span></label>`).join("")}</div>`;
    const rows = inPeriod(s.period);
    const add = `<div class="fab-wrap"><button class="btn btn-primary fab" data-spend-add>+ Add payment</button></div>`;
    if (!rows.length) {
      const msg = s.period === "trip" ? "Payments you mark as part of the trip add up here." : "Every time you pay for something, key it in. The totals and charts build themselves.";
      return `${head}${seg}<div class="card">${stateHTML(s.rows.length ? "Nothing in this period" : "No payments yet", msg)}</div>${add}`;
    }
    return `${head}${seg}${heroHTML(rows)}${whereHTML(rows)}${overTimeHTML(rows)}${highlightsHTML(rows)}${listHTML(rows)}${add}`;
  }

  function heroHTML(rows) {
    const total = sum(rows), r = range(s.period);
    const days = s.period === "today" ? 1 : Math.max(1, diffDays(r.from, r.to < todayISO() ? r.to : todayISO()) + 1);
    const prev = previous(s.period);
    let cmp = "";
    if (prev && prev.rows.length) {
      const d = total - sum(prev.rows);
      cmp = Math.abs(d) < 0.5 ? `About the same as ${prev.label}` : `${money.format(Math.abs(d))} ${d > 0 ? "more" : "less"} than ${prev.label}`;
    }
    return `<section class="spend-hero" aria-label="Total">
      <span class="spend-total">${esc(money.format(total))}</span>
      <span class="spend-hero-sub">${plural(rows.length, "payment")}${s.period !== "today" ? ` · ${esc(money.format(total / days))} a day on average` : ""}</span>
      ${cmp ? `<span class="spend-hero-cmp">${esc(cmp)}</span>` : ""}
    </section>`;
  }

  // Ranked bars: comparing categories by length on one baseline reads more exactly than pie slices.
  function whereHTML(rows) {
    const total = sum(rows);
    const byCat = Object.keys(SPEND_CATS).map((c) => {
      const its = rows.filter((r) => r.category === c);
      return { c, amt: sum(its), n: its.length };
    }).filter((x) => x.amt > 0).sort((a, b) => b.amt - a.amt);
    const max = byCat[0].amt;
    return `<h2 class="section-title">Where it went</h2>
      <ul class="list spend-cats">${byCat.map(({ c, amt, n }) => {
        const pct = Math.round((amt / total) * 100);
        return `<li><button class="spend-cat ${s.cat === c ? "is-on" : ""}" data-cat="${c}" aria-pressed="${s.cat === c}">
          <span class="spend-cat-name">${SPEND_CATS[c][0]} ${SPEND_CATS[c][1]} <span class="spend-cat-n">${plural(n, "payment")}</span></span>
          <span class="spend-cat-amt">${esc(money.format(amt))} <span class="spend-cat-pct">${pct}%</span></span>
          <span class="spend-track" aria-hidden="true"><i style="width:${Math.max(2, (amt / max) * 100).toFixed(1)}%"></i></span>
        </button></li>`;
      }).join("")}</ul>
      <p class="footnote">${s.cat ? `Showing only ${esc(SPEND_CATS[s.cat][1])} in the payments below. Tap it again to show all.` : "Tap a category to see just those payments."}</p>`;
  }

  /** Day by day (or month by month for All), then the running total as its own chart. */
  function overTimeHTML(rows) {
    if (s.period === "today") return "";
    const r = range(s.period);
    const monthly = s.period === "all" && diffDays(r.from, r.to) > 62;
    let buckets = [];
    if (monthly) {
      let k = monthKey(r.from);
      while (k <= monthKey(r.to)) {
        buckets.push({ key: k, label: monthName(k), amt: sum(rows.filter((x) => monthKey(x.spent_on) === k)) });
        const d = parseISO(k + "-01"); d.setMonth(d.getMonth() + 1);
        k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      }
    } else {
      const to = r.to > todayISO() && s.period !== "trip" ? todayISO() : r.to;
      for (let d = r.from; d <= to && buckets.length < 92; d = addDays(d, 1)) {
        buckets.push({ key: d, label: fmt.dm(d), amt: sum(rows.filter((x) => x.spent_on === d)) });
      }
    }
    if (buckets.length < 2) return "";
    const W = 340, H = 150, padL = 4, padB = 22, padT = 12;
    const max = Math.max(...buckets.map((b) => b.amt), 1);
    const n = buckets.length, slot = (W - padL * 2) / n, bw = Math.max(3, Math.min(26, slot - 2));
    const y = (v) => padT + (H - padT - padB) * (1 - v / max);
    const pick = s.pick && buckets.find((b) => b.key === s.pick);
    const bars = buckets.map((b, i) => {
      const x = padL + i * slot + (slot - bw) / 2, top = y(b.amt), h = Math.max(b.amt ? 3 : 0, H - padB - top);
      const r4 = Math.min(4, bw / 2, h);
      const path = h ? `M${x},${H - padB} V${H - padB - h + r4} Q${x},${H - padB - h} ${x + r4},${H - padB - h} H${x + bw - r4} Q${x + bw},${H - padB - h} ${x + bw},${H - padB - h + r4} V${H - padB} Z` : "";
      const on = pick ? pick.key === b.key : true;
      return `<g class="spend-bar ${on ? "" : "is-dim"}">${path ? `<path d="${path}"/>` : ""}
        <rect class="spend-hit" x="${(padL + i * slot).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${H}" data-pick="${b.key}" tabindex="0" role="button" aria-label="${esc(b.label)}: ${esc(money.format(b.amt))}"/></g>`;
    }).join("");
    const ticks = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i)
      .map((i) => `<text class="spend-axis" x="${(padL + i * slot + slot / 2).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}">${esc(buckets[i].label)}</text>`).join("");
    const readout = pick ? `${pick.label}: <b>${esc(money.format(pick.amt))}</b>` : `Highest: ${esc(buckets.reduce((a, b) => (b.amt > a.amt ? b : a)).label)}, <b>${esc(money.format(max))}</b>. Tap a bar for its total.`;

    // running total
    let run = 0;
    const pts = buckets.map((b, i) => { run += b.amt; return { x: padL + i * slot + slot / 2, v: run }; });
    const maxRun = run || 1;
    const yr = (v) => padT + (H - padT - padB) * (1 - v / maxRun);
    const line = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${yr(p.v).toFixed(1)}`).join(" ");
    const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${H - padB} L${pts[0].x.toFixed(1)},${H - padB} Z`;
    const last = pts[pts.length - 1];
    const pickIdx = pick ? buckets.indexOf(pick) : -1;
    const marker = pickIdx >= 0 ? `<circle class="spend-dot" cx="${pts[pickIdx].x.toFixed(1)}" cy="${yr(pts[pickIdx].v).toFixed(1)}" r="5"/>` : `<circle class="spend-dot" cx="${last.x.toFixed(1)}" cy="${yr(last.v).toFixed(1)}" r="5"/>`;
    const runRead = pickIdx >= 0 ? `By ${buckets[pickIdx].label}: <b>${esc(money.format(pts[pickIdx].v))}</b>` : `<b>${esc(money.format(run))}</b> in total`;

    return `<h2 class="section-title">${monthly ? "Month by month" : "Day by day"}</h2>
      <div class="card spend-chart">
        <p class="spend-readout" aria-live="polite">${readout}</p>
        <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${monthly ? "Spending per month" : "Spending per day"}, highest ${esc(money.format(max))}">
          <line class="spend-base" x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}"/>${bars}${ticks}</svg>
      </div>
      <h2 class="section-title">Adding up</h2>
      <div class="card spend-chart">
        <p class="spend-readout">${runRead}</p>
        <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Running total, reaching ${esc(money.format(run))}">
          <line class="spend-base" x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}"/>
          <path class="spend-area" d="${area}"/><path class="spend-line" d="${line}"/>${marker}${ticks}</svg>
      </div>`;
  }

  function highlightsHTML(rows) {
    if (rows.length < 2) return "";
    const big = rows.reduce((a, b) => (Number(b.amount) > Number(a.amount) ? b : a));
    const counts = {}; rows.forEach((r) => { counts[r.category] = (counts[r.category] || 0) + 1; });
    const [oftenCat, oftenN] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    const byDay = {}; rows.forEach((r) => { byDay[r.spent_on] = (byDay[r.spent_on] || 0) + Number(r.amount); });
    const [busyDay, busyAmt] = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
    const tile = (k, v, sub) => `<div class="spend-tile"><span class="spend-tile-k">${k}</span><b>${v}</b><span class="spend-tile-sub">${sub}</span></div>`;
    return `<h2 class="section-title">Highlights</h2><div class="spend-tiles">
      ${tile("Biggest payment", esc(money.format(big.amount)), `${SPEND_CATS[big.category][0]} ${esc(big.note || SPEND_CATS[big.category][1])}`)}
      ${tile("Most often", `${SPEND_CATS[oftenCat][0]} ${esc(SPEND_CATS[oftenCat][1])}`, `${plural(oftenN, "payment")}`)}
      ${s.period !== "today" ? tile("Biggest day", esc(money.format(busyAmt)), esc(fmt.short(busyDay))) : ""}
    </div>`;
  }

  function listHTML(rows) {
    const shown = s.cat ? rows.filter((r) => r.category === s.cat) : rows;
    const days = [...new Set(shown.map((r) => r.spent_on))];
    return `<h2 class="section-title">Payments${s.cat ? ` · ${esc(SPEND_CATS[s.cat][1])}` : ""}</h2>
      ${days.slice(0, 60).map((d) => {
        const its = shown.filter((r) => r.spent_on === d);
        return `<div class="spend-day"><p class="spend-day-head"><span>${d === todayISO() ? "Today" : esc(fmt.short(d))}</span><span>${esc(money.format(sum(its)))}</span></p>
          <ul class="list">${its.map((r) => `<li><button class="row" data-exp="${r.id}">
            <span class="spend-emoji" aria-hidden="true">${SPEND_CATS[r.category][0]}</span>
            <span class="grow"><span class="row-title">${esc(r.note || SPEND_CATS[r.category][1])}</span>
              <span class="row-sub">${esc(SPEND_CATS[r.category][1])} · ${esc(nameOf(r.created_by))}${r.receipt_id ? " · 🧾 receipt" : ""}${s.trip && r.trip_id === s.trip.id ? " · trip" : ""}</span></span>
            <span class="spend-amt">${esc(money.format(r.amount))}</span></button></li>`).join("")}</ul></div>`;
      }).join("")}`;
  }

  // ---------- add / edit ----------
  function openExpense(r) {
    const e = r || { category: "food", spent_on: todayISO() };
    const tripOn = (d) => !!(s.trip?.start_on && d >= s.trip.start_on && d <= (s.trip.end_on || s.trip.start_on));
    const tripDefault = r ? r.trip_id === s.trip?.id : tripOn(e.spent_on);
    const cats = Object.entries(SPEND_CATS).map(([k, [em, l]]) =>
      `<label class="spend-pick"><input type="radio" name="category" value="${k}" ${e.category === k ? "checked" : ""}><span><span class="spend-pick-em" aria-hidden="true">${em}</span>${l}</span></label>`).join("");
    const dlg = openSheet(`${sheetHead(r ? "Payment" : "Add a payment")}
      <form id="exp-form" novalidate>
        <label class="spend-amount-field"><span class="visually-hidden">Amount in RM</span><span class="spend-rm" aria-hidden="true">RM</span>
          <input name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${r ? Number(r.amount).toFixed(2) : ""}"></label>
        <fieldset style="border:0;padding:0;margin:0 0 14px"><legend class="field-legend">What for</legend><div class="spend-picks">${cats}</div></fieldset>
        <label class="field"><span>Note (optional)</span><input class="input" name="note" maxlength="200" value="${esc(e.note || "")}" placeholder="Nasi lemak, Petronas, Grab to KLCC"></label>
        <div class="trip-two">
          <label class="field"><span>Date</span><input class="input" type="date" name="spent_on" value="${esc(e.spent_on)}" max="${todayISO()}"></label>
          ${s.trip ? `<label class="field trip-switch-field"><span>Part of the trip</span><input class="switch" type="checkbox" role="switch" name="trip" ${tripDefault ? "checked" : ""}></label>` : ""}
        </div>
        <div class="field"><span class="field-legend" style="display:block">Receipt (optional)</span>
          ${r?.receipt_id ? `<button type="button" class="btn btn-soft" id="exp-view-receipt">View receipt</button>` : ""}
          <label class="btn btn-soft" for="exp-receipt" id="exp-receipt-label">${r?.receipt_id ? "Replace receipt" : "Add a photo or PDF"}</label>
          <input id="exp-receipt" type="file" accept="image/*,application/pdf" class="visually-hidden">
          <span class="footnote" id="exp-receipt-name" style="display:block"></span></div>
        ${r ? `<p class="footnote" style="margin:-4px 4px 14px">Added by ${esc(nameOf(r.created_by))} · ${esc(fmt.time(r.created_at))}</p>` : ""}
        <p class="error-text" id="exp-err" role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">${r ? "Save" : "Add payment"}</button>
        ${r ? `<p style="text-align:center;margin-top:8px"><button type="button" class="btn btn-danger" id="exp-del">Delete payment</button></p>` : ""}
      </form>`);
    const form = dlg.querySelector("#exp-form");
    if (!r) setTimeout(() => form.elements.amount.focus(), 350);
    let receipt = null;
    dlg.querySelector("#exp-receipt").addEventListener("change", (ev) => {
      receipt = ev.target.files[0] || null;
      dlg.querySelector("#exp-receipt-name").textContent = receipt ? receipt.name : "";
    });
    dlg.querySelector("#exp-view-receipt")?.addEventListener("click", async () => {
      const { data } = await sb().from("vault_items").select("*").eq("id", r.receipt_id).maybeSingle();
      if (data) openFile(sb(), data); else toast("Receipt not found");
    });
    form.elements.spent_on.addEventListener("change", () => { if (!r && form.elements.trip) form.elements.trip.checked = tripOn(form.elements.spent_on.value); });
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const f = form.elements, err = dlg.querySelector("#exp-err");
      const amount = Number(String(f.amount.value).replace(/[^0-9.]/g, ""));
      if (!amount || amount <= 0) { err.textContent = "Enter how much you paid, like 12.50."; f.amount.focus(); return; }
      if (amount >= 1000000) { err.textContent = "That's a lot. Check the amount."; return; }
      if (!f.spent_on.value) { err.textContent = "Pick the date."; return; }
      const btn = form.querySelector("button[type=submit]"); btn.disabled = true; btn.textContent = "Saving…";
      try {
        const row = {
          amount: Math.round(amount * 100) / 100, category: f.category.value, note: f.note.value.trim() || null,
          spent_on: f.spent_on.value, trip_id: f.trip?.checked && s.trip ? s.trip.id : null,
        };
        if (receipt) {
          const v = await uploadFile(sb(), role, receipt, {
            folder: "Receipts", title: `Receipt · ${row.note || SPEND_CATS[row.category][1]} · ${money.format(row.amount)}`,
          });
          row.receipt_id = v.id;
        }
        const q = r ? sb().from("expenses").update(row).eq("id", r.id).select().single()
          : sb().from("expenses").insert({ ...row, created_by: role }).select().single();
        const { data, error } = await q;
        if (error) throw error;
        s.rows = r ? s.rows.map((x) => (x.id === r.id ? data : x)) : [data, ...s.rows];
        s.rows.sort((a, b) => b.spent_on.localeCompare(a.spent_on) || b.created_at.localeCompare(a.created_at));
        dlg.close(); toast(r ? "Saved" : `${money.format(row.amount)} added`); rerender();
      } catch (x) {
        err.textContent = x?.message === "too-big" ? "That receipt is over 50 MB." : "Couldn't save. Check your connection.";
        btn.disabled = false; btn.textContent = r ? "Save" : "Add payment";
      }
    });
    dlg.querySelector("#exp-del")?.addEventListener("click", async () => {
      if (!confirm(`Delete this ${money.format(r.amount)} payment?`)) return;
      const { error } = await sb().from("expenses").delete().eq("id", r.id);
      if (error) return toast("Couldn't delete");
      s.rows = s.rows.filter((x) => x.id !== r.id); dlg.close(); toast("Deleted"); rerender();
    });
  }

  function bind(main) {
    $$("[data-spend-retry]", main).forEach((b) => b.addEventListener("click", load));
    $("[data-spend-add]", main)?.addEventListener("click", () => openExpense(null));
    $$('input[name="speriod"]', main).forEach((x) => x.addEventListener("change", () => {
      s.period = x.value; s.pick = null; s.cat = ""; rerender(); $(`input[name="speriod"][value="${s.period}"]`)?.focus();
    }));
    $$("[data-cat]", main).forEach((b) => b.addEventListener("click", () => { s.cat = s.cat === b.dataset.cat ? "" : b.dataset.cat; rerender(); }));
    $$("[data-pick]", main).forEach((b) => {
      const pickIt = (refocus) => { const k = b.dataset.pick; s.pick = s.pick === k ? null : k; rerender(); if (refocus) $(`[data-pick="${k}"]`)?.focus(); };
      b.addEventListener("click", () => pickIt(false));
      b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickIt(true); } });
    });
    $$("[data-exp]", main).forEach((b) => b.addEventListener("click", () => {
      const r = s.rows.find((x) => String(x.id) === b.dataset.exp); if (r) openExpense(r);
    }));
  }

  return {
    view, bind, load,
    todayTotal() { const t = todayISO(); return (s.rows || []).filter((r) => r.spent_on === t).reduce((a, r) => a + Number(r.amount), 0); },
    get loaded() { return s.rows !== null; },
  };
}
export { money };
