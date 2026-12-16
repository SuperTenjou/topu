// Cycle visuals shared by her app and the admin portal (when she shares her cycle).
import { diffDays } from "../app/cycle.js";

/** The bead ring: one bead per cycle day, pink = period, butter = window, ringed bead = today. */
export function ringSVG(p) {
  const n = p.status === "none" ? 25 : Math.min(45, Math.max(p.hi + 1, p.cycleDay || 0));
  const cx = 140, cy = 140, R = 118;
  let out = "";
  for (let i = 1; i <= n; i++) {
    const a = -Math.PI / 2 + ((i - 1) / n) * Math.PI * 2;
    const x = (cx + R * Math.cos(a)).toFixed(1), y = (cy + R * Math.sin(a)).toFixed(1);
    let kind = "rest";
    if (p.status !== "none") {
      if (i <= (p.lastEnd ? diffDays(p.lastStart, p.lastEnd) + 1 : p.periodLength)) kind = "period";
      else if (i >= p.lo + 1 && i <= p.hi + 1) kind = "window";
    }
    const when = p.status === "none" ? "future" : i < p.cycleDay ? "past" : "future";
    const isToday = i === p.cycleDay;
    out += `<circle class="bead ${kind} ${when}" cx="${x}" cy="${y}" r="${isToday ? 9 : 6.5}"/>`;
    if (isToday) out += `<circle class="bead-today" cx="${x}" cy="${y}" r="14"/>`;
  }
  return `<svg viewBox="0 0 280 280" aria-hidden="true">${out}</svg>`;
}
