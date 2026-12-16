// Her cycle, as she sees it. Only visible while she has "Let Efey see my cycle" switched on.
import { CONFIG } from "../shared/config.js";
import { $, $$, esc, plural, fmt, todayISO, parseISO, toISO, loadingHTML, stateHTML, ICONS } from "../shared/core.js";
import { predict, dayKind } from "../app/cycle.js";
import { ringSVG } from "../shared/cycleview.js";

const FLOW = { light: "Light flow", medium: "Medium flow", heavy: "Heavy flow" };

export function createHerCycle({ sb, rerender, sendNote }) {
  const HER = CONFIG.HER_NAME;
  const s = { row: undefined, error: false, month: todayISO().slice(0, 7), sending: false };

  async function load() {
    s.error = false;
    const { data, error } = await sb().from("cycle_forecast").select("*").maybeSingle();
    if (error) s.error = true; else s.row = data && data.share_full && data.shared ? data : null;
    rerender();
  }

  function prediction() {
    const sh = s.row.shared;
    const min = sh.min || CONFIG.CYCLE_MIN, max = Math.max(min, sh.max || CONFIG.CYCLE_MAX);
    return predict(sh.periods || [], { min, max, typical: Math.min(max, Math.max(min, CONFIG.CYCLE_TYPICAL)), periodLength: sh.periodLength || CONFIG.PERIOD_LENGTH }, todayISO());
  }

  function sub() {
    if (!s.row) return "";
    const p = prediction();
    if (p.status === "period") return `day ${p.periodDay} of her period`;
    if (p.status === "before") return `${plural(p.daysUntil, "day")} to her window`;
    if (p.status === "window") return "her window is here";
    if (p.status === "late") return "a bit late";
    return "";
  }

  function view() {
    const head = `<h1 class="large-title">${esc(HER)}'s cycle</h1>`;
    if (s.row === undefined) return head + (s.error ? stateHTML("Couldn't load", "Check your connection.", `<button class="btn btn-soft" data-hc-retry>Try again</button>`) : loadingHTML);
    if (s.row === null) {
      return `${head}<p class="subtitle">Shared by ${esc(HER)}, only if she wants to</p>
        <div class="card">${stateHTML(`${HER} hasn't shared her cycle`, `She can turn it on in her app: You, then "Let ${CONFIG.HIS_NAME} see my cycle". It's her choice, and she can turn it off any time.`)}</div>`;
    }
    const p = prediction();
    let big, label, main = "", sub2 = "";
    if (p.status === "none") { big = `<span class="ring-big words">Not yet</span>`; label = "she hasn't logged a period"; }
    else if (p.status === "period") { big = `<span class="ring-big">Day ${p.periodDay}</span>`; label = "of her period"; main = `Next one around ${fmt.short(p.expected)}`; sub2 = `Window ${fmt.range(p.windowStart, p.windowEnd)}`; }
    else if (p.status === "before") { big = `<span class="ring-big">${p.daysUntil}</span>`; label = `${p.daysUntil === 1 ? "day" : "days"} until her window`; main = `Most likely around ${fmt.short(p.expected)}`; sub2 = `Window ${fmt.range(p.windowStart, p.windowEnd)}`; }
    else if (p.status === "window") { big = `<span class="ring-big words">Any day</span>`; label = "her window is here"; main = `Most likely around ${fmt.short(p.expected)}`; sub2 = `Window ends ${fmt.short(p.windowEnd)}`; }
    else { big = `<span class="ring-big">${p.daysLate}</span>`; label = `${p.daysLate === 1 ? "day" : "days"} past her usual window`; main = "A bit later than usual"; sub2 = "Be gentle, stress and travel can shift it."; }

    return `${head}<p class="subtitle">Shared by ${esc(HER)} · updated ${esc(fmt.time(s.row.updated_at))}</p>
      <section class="hero" aria-label="Her cycle">
        <div class="ring-wrap">${ringSVG(p)}<div class="ring-center">${big}<span class="ring-label">${esc(label)}</span></div></div>
        <div class="hero-lines" style="margin-bottom:0">
          ${main ? `<p class="hero-main">${esc(main)}</p>` : ""}${sub2 ? `<p class="hero-sub">${esc(sub2)}</p>` : ""}
        </div>
      </section>
      ${careHTML(p)}
      ${feelHTML()}
      ${calendarHTML(p)}`;
  }

  /** Ready-made notes for the days she needs looking after. One tap sends it to her. */
  function careHTML(p) {
    let title, picks;
    if (p.status === "period") {
      title = "Look after her today";
      picks = ["Don't forget pads and painkillers today, sayang 💗", "Drink warm water and rest when you can, okay?", "Want me to order you something warm to eat?", "Proud of you for getting through today 💗"];
    } else if (p.status === "window" || p.status === "late" || (p.status === "before" && p.daysUntil <= 3)) {
      title = "It could start soon";
      picks = ["It might start soon. Bring pads to work just in case 💗", "Keep some painkillers in your bag these few days, okay?", "Tell me if you start cramping, I'll be here."];
    } else return "";
    return `<h2 class="section-title">${title}</h2>
      <div class="card hc-care"><p class="footnote" style="margin:0 2px 10px">Tap one to send it to her now as a note.</p>
        ${picks.map((t) => `<button class="btn btn-soft hc-pick" data-send="${esc(t)}" ${s.sending ? "disabled" : ""}>${esc(t)}</button>`).join("")}
        <a class="btn btn-plain" href="#home">Write your own</a></div>`;
  }

  function feelHTML() {
    const logs = s.row.shared.logs;
    if (!logs) return `<p class="footnote" style="margin-top:14px">${esc(HER)} keeps her flow and feelings private.</p>`;
    const days = Object.keys(logs).sort().reverse().slice(0, 7);
    if (!days.length) return `<h2 class="section-title">How she feels</h2><div class="card">${stateHTML("Nothing logged lately", "When she logs flow or symptoms, they show up here.")}</div>`;
    return `<h2 class="section-title">How she feels</h2><ul class="list">${days.map((d) => {
      const l = logs[d];
      const bits = [FLOW[l.flow], ...(l.symptoms || [])].filter(Boolean).join(", ");
      return `<li><div class="row"><span class="grow"><span class="row-title">${d === todayISO() ? "Today" : esc(fmt.short(d))}</span><span class="row-sub">${esc(bits)}</span></span></div></li>`;
    }).join("")}</ul>`;
  }

  function calendarHTML(p) {
    const today = todayISO(), periods = s.row.shared.periods || [], logs = s.row.shared.logs || {};
    const first = parseISO(s.month + "-01");
    const name = first.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    const lead = (first.getDay() + 6) % 7, daysIn = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    let cells = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<div class="cal-dow" aria-hidden="true">${d}</div>`).join("");
    for (let i = 0; i < lead; i++) cells += `<span class="day empty" aria-hidden="true"></span>`;
    for (let d = 1; d <= daysIn; d++) {
      const iso = `${s.month}-${String(d).padStart(2, "0")}`;
      const kind = dayKind(iso, periods, p, today);
      const has = logs[iso];
      const words = [fmt.long(iso), kind === "period" ? "period" : kind === "predicted" ? "predicted period" : kind === "window" ? "in her window" : "", iso === today ? "today" : ""].filter(Boolean).join(", ");
      cells += `<span class="day ${kind || ""} ${iso === today ? "today" : ""}" role="img" aria-label="${esc(words)}">${d}${has ? '<i class="dot" aria-hidden="true"></i>' : ""}</span>`;
    }
    return `<h2 class="section-title">Calendar</h2>
      <div class="cal-head"><h3 style="margin:0;font-size:18px" aria-live="polite">${esc(name)}</h3>
        <div class="nav"><button class="icon-btn" data-hc-month="-1" aria-label="Previous month">${ICONS.prev}</button>
        <button class="icon-btn" data-hc-month="1" aria-label="Next month">${ICONS.next}</button></div></div>
      <div class="cal"><div class="cal-grid">${cells}</div></div>
      <div class="legend"><span><i class="l-period"></i>Period</span><span><i class="l-pred"></i>Predicted</span><span><i class="l-window"></i>Her window</span></div>`;
  }

  function bind(main) {
    $$("[data-hc-retry]", main).forEach((b) => b.addEventListener("click", load));
    $$("[data-hc-month]", main).forEach((b) => b.addEventListener("click", () => {
      const d = parseISO(s.month + "-01"); d.setMonth(d.getMonth() + Number(b.dataset.hcMonth)); s.month = toISO(d).slice(0, 7); rerender();
    }));
    $$("[data-send]", main).forEach((b) => b.addEventListener("click", async () => {
      s.sending = true; rerender();
      try { await sendNote(b.dataset.send); } catch { /* sendNote shows its own message */ }
      s.sending = false; rerender();
    }));
  }

  return { view, bind, load, sub };
}
