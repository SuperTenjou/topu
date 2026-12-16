// "Page drop" navigation: the whole page swings down to reveal the sections
// underneath. Picking one sends the page up and drops the new one in from above.
import { $, esc } from "./core.js";

/**
 * @param {object} o
 * @param {{id: string, label: string, sub?: () => string, badge?: () => boolean}[]} o.sections
 * @param {() => string} o.current  current section id
 * @param {string} o.foot           small line at the bottom of the menu
 */
export function createNav({ sections, current, foot = "" }) {
  const menu = $("#menu"), list = $("#menu-list"), page = $("#page"), btn = $("#menu-btn"), catcher = $("#menu-catch");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  let isOpen = false, busy = false;
  $("#menu-foot").textContent = foot;

  function renderList() {
    const cur = current();
    list.innerHTML = sections.map((s, i) => {
      const sub = s.sub?.() || "";
      const dot = s.badge?.() ? `<i class="menu-dot" aria-hidden="true"></i><span class="visually-hidden">, something new</span>` : "";
      return `<li style="--i:${i}"><button class="menu-item ${s.id === cur ? "is-current" : ""}" data-go="${s.id}" ${s.id === cur ? 'aria-current="page"' : ""}>
        <span class="menu-label">${esc(s.label)}${dot}</span>${sub ? `<span class="menu-sub">${esc(sub)}</span>` : ""}</button></li>`;
    }).join("");
    list.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
    btn.classList.toggle("has-dot", sections.some((s) => s.badge?.() && s.id !== cur));
  }

  function open() {
    if (isOpen || busy) return;
    renderList();
    isOpen = true;
    document.body.classList.add("nav-open");
    menu.inert = false; menu.removeAttribute("aria-hidden");
    $("#main").inert = true;
    btn.setAttribute("aria-expanded", "true"); btn.setAttribute("aria-label", "Close menu");
    catcher.hidden = false;
    setTimeout(() => list.querySelector(".is-current, .menu-item")?.focus({ preventScroll: true }), reduce.matches ? 0 : 250);
  }
  function close({ focus = true } = {}) {
    if (!isOpen) return;
    isOpen = false;
    document.body.classList.remove("nav-open");
    menu.inert = true; menu.setAttribute("aria-hidden", "true");
    $("#main").inert = false;
    btn.setAttribute("aria-expanded", "false"); btn.setAttribute("aria-label", "Open menu");
    catcher.hidden = true;
    if (focus) btn.focus({ preventScroll: true });
  }

  function go(id) {
    if (id === current()) return close();
    if (reduce.matches) { location.hash = id; page.scrollTop = 0; close({ focus: false }); $("#main").focus({ preventScroll: true }); return; }
    busy = true;
    document.body.classList.add("nav-swap");            // page flies up and away
    setTimeout(() => {
      location.hash = id;                                // app renders the new section
      page.scrollTop = 0;
      document.body.classList.remove("nav-swap");
      page.classList.add("drop-in");                     // new page starts above the screen…
      void page.offsetHeight;
      close({ focus: false });
      page.classList.remove("drop-in");                  // …and drops into place
      $("#main").focus({ preventScroll: true });
      setTimeout(() => { busy = false; }, 550);
    }, 300);
  }

  btn.addEventListener("click", () => (isOpen ? close() : open()));
  catcher.addEventListener("click", () => close());
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen && !document.querySelector("dialog[open]")) close(); });
  menu.inert = true;

  return { open, close, refresh: renderList, get isOpen() { return isOpen; } };
}
