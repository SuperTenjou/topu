// Cycle prediction. Pure functions, no DOM, so they can be tested.
// periods: [{ start: "YYYY-MM-DD", end: "YYYY-MM-DD" | null }]

const DAY = 86400000;
const d2n = (iso) => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d) / DAY; };
const n2d = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const addDays = (iso, k) => n2d(d2n(iso) + k);
export const diffDays = (a, b) => d2n(b) - d2n(a);

export function sortPeriods(periods) {
  return [...periods].sort((a, b) => d2n(a.start) - d2n(b.start));
}

/** Lengths (days) between consecutive starts, ignoring gaps that look like missed logs. */
export function cycleLengths(periods) {
  const p = sortPeriods(periods);
  const out = [];
  for (let i = 1; i < p.length; i++) {
    const len = diffDays(p[i - 1].start, p[i].start);
    if (len >= 15 && len <= 60) out.push(len);
  }
  return out;
}

export function periodLengths(periods, today) {
  return sortPeriods(periods)
    .filter((p) => p.end && diffDays(p.start, p.end) >= 0 && (!today || diffDays(p.end, today) >= 0))
    .map((p) => diffDays(p.start, p.end) + 1)
    .filter((n) => n >= 1 && n <= 12);
}

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

/**
 * defaults: { min, max, typical, periodLength }
 * Returns everything the Today screen and calendar need.
 */
export function predict(periods, defaults, today) {
  const p = sortPeriods(periods);
  const recent = cycleLengths(p).slice(-6);
  const plens = periodLengths(p, today).slice(-6);
  const periodLength = plens.length ? Math.round(mean(plens)) : defaults.periodLength;

  let lo, hi, avg, basis;
  if (recent.length >= 3) {
    lo = Math.min(...recent);
    hi = Math.max(...recent);
    avg = Math.round(mean(recent));
    basis = "history";
  } else {
    lo = defaults.min;
    hi = defaults.max;
    avg = recent.length ? Math.round(mean([...recent, defaults.typical])) : defaults.typical;
    avg = Math.min(hi, Math.max(lo, avg));
    basis = "usual";
  }

  const stats = recent.length
    ? { count: recent.length, avg: Math.round(mean(recent) * 10) / 10, shortest: Math.min(...recent), longest: Math.max(...recent) }
    : null;

  if (!p.length) return { status: "none", periodLength, lo, hi, avg, basis, stats };

  const last = p[p.length - 1];
  const cycleDay = diffDays(last.start, today) + 1;

  // Is she on her period right now?
  let onPeriod = false, periodDay = 0;
  if (cycleDay >= 1) {
    if (last.end) onPeriod = diffDays(today, last.end) >= 0;
    else onPeriod = cycleDay <= 10; // open period, auto-closes after 10 days
    if (onPeriod) periodDay = cycleDay;
  }

  const expected = addDays(last.start, avg);
  const windowStart = addDays(last.start, lo);
  const windowEnd = addDays(last.start, hi);

  let status, daysUntil = 0, daysLate = 0;
  if (onPeriod) status = "period";
  else if (diffDays(today, windowStart) > 0) { status = "before"; daysUntil = diffDays(today, windowStart); }
  else if (diffDays(today, windowEnd) >= 0) status = "window";
  else { status = "late"; daysLate = diffDays(windowEnd, today); }

  return {
    status, cycleDay, periodDay, periodLength, lo, hi, avg, basis, stats,
    lastStart: last.start, lastEnd: last.end,
    expected, windowStart, windowEnd, daysUntil, daysLate,
  };
}

/** What a calendar day should look like: "period" | "predicted" | "window" | null */
export function dayKind(iso, periods, pred, today) {
  for (const p of periods) {
    const end = p.end ?? (diffDays(p.start, today) >= 0 ? minIso(today, addDays(p.start, pred.periodLength - 1)) : p.start);
    if (diffDays(p.start, iso) >= 0 && diffDays(iso, end) >= 0) return "period";
  }
  // Predictions only for today onwards, and not once she is late.
  if (pred.status === "none" || pred.status === "late" || diffDays(today, iso) < 0) return null;
  // Next cycle, plus 2 more after it (each one average cycle later).
  for (let k = 0; k < 3; k++) {
    const shift = k * pred.avg;
    const exp = addDays(pred.expected, shift);
    if (diffDays(exp, iso) >= 0 && diffDays(iso, addDays(exp, pred.periodLength - 1)) >= 0) return "predicted";
    if (diffDays(addDays(pred.windowStart, shift), iso) >= 0 && diffDays(iso, addDays(pred.windowEnd, shift)) >= 0) return "window";
  }
  return null;
}
const minIso = (a, b) => (d2n(a) <= d2n(b) ? a : b);
