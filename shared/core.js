// Shared helpers for both apps: dates, Supabase, push, sheets, toasts.
import { CONFIG } from "./config.js";

// ---------- dates (all dates are local YYYY-MM-DD strings) ----------
export function toISO(d) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
export function todayISO() { return toISO(new Date()); }
export function parseISO(iso) { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); }
export function addDays(iso, n) { const d = parseISO(iso); d.setDate(d.getDate() + n); return toISO(d); }
export function diffDays(fromIso, toIso) {
  return Math.round((Date.UTC(...ymd(toIso)) - Date.UTC(...ymd(fromIso))) / 86400000);
}
function ymd(iso) { const [y, m, d] = iso.split("-").map(Number); return [y, m - 1, d]; }

const fmtShort = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });
const fmtLong = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const fmtDM = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
export const fmt = {
  short: (iso) => fmtShort.format(parseISO(iso)),
  long: (iso) => fmtLong.format(parseISO(iso)),
  dm: (iso) => fmtDM.format(parseISO(iso)),
  range: (a, b) => {
    const A = parseISO(a), B = parseISO(b);
    if (A.getMonth() === B.getMonth()) return `${A.getDate()} to ${fmtDM.format(B)}`;
    return `${fmtDM.format(A)} to ${fmtDM.format(B)}`;
  },
  time: (ts) => {
    const d = new Date(ts);
    const today = todayISO(), day = toISO(d);
    const t = d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" });
    if (day === today) return `Today, ${t}`;
    if (day === addDays(today, -1)) return `Yesterday, ${t}`;
    return `${fmtDM.format(d)}, ${t}`;
  },
};

// ---------- tiny DOM helpers ----------
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
export function plural(n, word) { return `${n} ${word}${n === 1 ? "" : "s"}`; }

let toastTimer;
export function toast(msg) {
  let el = $("#toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast"; el.className = "toast"; el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite");
    document.body.append(el);
  }
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

export const loadingHTML = `<div class="beads-loading" role="status" aria-label="Loading"><i></i><i></i><i></i></div>`;
export function stateHTML(title, text, action = "") {
  return `<div class="state"><strong>${esc(title)}</strong>${esc(text)}${action}</div>`;
}

// ---------- sheets (native <dialog>: Escape closes it) ----------
export function openSheet(html, { onOpen } = {}) {
  const dlg = document.createElement("dialog");
  dlg.className = "sheet";
  dlg.innerHTML = `<div class="sheet-inner"><div class="sheet-grabber" aria-hidden="true"></div>${html}</div>`;
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); // tap outside
  dlg.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => dlg.close()));
  dlg.showModal();
  onOpen?.(dlg);
  return dlg;
}
export function sheetHead(title) {
  return `<div class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="btn-plain btn" data-close>Done</button></div>`;
}

// ---------- Supabase ----------
export function isConfigured() {
  return !CONFIG.SUPABASE_URL.includes("YOUR-PROJECT") && !CONFIG.SUPABASE_KEY.startsWith("YOUR-");
}
export function makeClient(appKey) {
  if (!isConfigured() || !window.supabase) return null;
  return window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: `topu-auth-${appKey}` },
  });
}
export async function getRole(sb) {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return null;
  const { data, error } = await sb.from("profiles").select("role, display_name").eq("id", user.id).maybeSingle();
  if (error) throw error;
  return data ? { ...data, user } : { role: null, user };
}
export async function callNotify(sb, body) {
  const { data, error } = await sb.functions.invoke("notify", { body });
  if (error) throw error;
  return data;
}

// ---------- push ----------
export function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}
export function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
function b64urlToBytes(s) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
/** Returns "on" | "off" | "denied" | "install" (needs Home Screen) | "unsupported" */
export async function pushStatus() {
  if (!pushSupported()) return isStandalone() ? "unsupported" : "install";
  if (Notification.permission === "denied") return "denied";
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 5000))]);
  if (!reg) return "unsupported";
  const sub = await reg.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}
/** Must be called from a tap (iOS rule). Saves the subscription to Supabase. */
export async function enablePush(sb) {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(perm === "denied" ? "denied" : "dismissed");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: b64urlToBytes(CONFIG.VAPID_PUBLIC_KEY),
    });
  }
  const { data: { user } } = await sb.auth.getUser();
  const json = sub.toJSON();
  const { error } = await sb.from("push_subscriptions").upsert(
    { user_id: user.id, endpoint: json.endpoint, subscription: json },
    { onConflict: "endpoint" },
  );
  if (error) throw error;
}
export async function disablePush(sb) {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}

export function registerSW(path = "./sw.js") {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(path).catch((e) => console.warn("SW failed", e));
  }
}

// ---------- icons (drawn for this app; filled, rounded, matching the bead motif) ----------
export const ICONS = {
  today: `<svg viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-dasharray="3.2 3"/><circle cx="13" cy="13" r="4.5" fill="currentColor"/></svg>`,
  calendar: `<svg viewBox="0 0 26 26" aria-hidden="true"><rect x="3.5" y="5" width="19" height="17" rx="5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M8.5 3v4M17.5 3v4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="9" cy="14" r="1.8" fill="currentColor"/><circle cx="13" cy="14" r="1.8" fill="currentColor"/><circle cx="17" cy="14" r="1.8" fill="currentColor"/><circle cx="9" cy="18" r="1.8" fill="currentColor"/></svg>`,
  letters: `<svg viewBox="0 0 26 26" aria-hidden="true"><rect x="3" y="6" width="20" height="15" rx="5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M5 9l8 5.5L21 9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  me: `<svg viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="9.5" r="4.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M4.5 22c1.2-4.2 4.6-6.5 8.5-6.5s7.3 2.3 8.5 6.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  home: `<svg viewBox="0 0 26 26" aria-hidden="true"><path d="M4 12.5L13 5l9 7.5V20a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 4 20z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><circle cx="13" cy="16" r="2.2" fill="currentColor"/></svg>`,
  note: `<svg viewBox="0 0 26 26" aria-hidden="true"><rect x="5" y="3.5" width="16" height="19" rx="5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M9.5 10h7M9.5 14h7M9.5 18h4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  meet: `<svg viewBox="0 0 26 26" aria-hidden="true"><circle cx="9" cy="13" r="5.5" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="17" cy="13" r="5.5" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>`,
  trip: `<svg viewBox="0 0 26 26" aria-hidden="true"><rect x="4" y="8" width="18" height="13" rx="4.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M10 8V6.5A1.5 1.5 0 0 1 11.5 5h3A1.5 1.5 0 0 1 16 6.5V8" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="9.5" cy="14.5" r="1.7" fill="currentColor"/><circle cx="13" cy="14.5" r="1.7" fill="currentColor"/><circle cx="16.5" cy="14.5" r="1.7" fill="currentColor"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>`,
  prev: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  next: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  chev: `<svg class="chev" viewBox="0 0 8 14" aria-hidden="true"><path d="M1 1l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};
