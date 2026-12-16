// Vault: files (photos, PDFs, receipts) and notes with checklists, shared by both.
// Files live in the private 'vault' storage bucket. Anything in the Trip folder,
// or attached to a trip plan item, is also saved on the phone for offline use.
import {
  $, $$, esc, plural, toast, fmt, todayISO, diffDays,
  openSheet, sheetHead, loadingHTML, stateHTML,
} from "./core.js";

export const DEFAULT_FOLDERS = ["Trip", "Receipts", "Important", "Memories", "Notes"];
const BUCKET = "vault";
const OFFLINE_CACHE = "topu-vault-v1";
const MAX_BYTES = 50 * 1024 * 1024;
const QUOTA = 1024 * 1024 * 1024;

const isImage = (t) => /^image\//.test(t || "");
const isPdf = (t) => t === "application/pdf";
export const fileSize = (n) => (n == null ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const offlineWanted = (v) => v.kind === "file" && (v.folder === "Trip" || v.trip_item_id != null);

// ---------- upload (shared with Spending and Trip) ----------

/** Shrinks photos to max 1800px JPEG before upload. PDFs and other files are kept as they are. */
async function shrink(file) {
  if (!isImage(file.type) || file.type === "image/gif") return file;
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const scale = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch { return file; }
}

/** Uploads a file and creates its vault row. Returns the row. */
export async function uploadFile(sb, role, rawFile, { title, folder = "Important", expires_on = null, trip_item_id = null } = {}) {
  const file = await shrink(rawFile);
  if (file.size > MAX_BYTES) throw new Error("too-big");
  const safe = file.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "").slice(-60) || "file";
  const path = `${crypto.randomUUID()}/${safe}`;
  const { error: upErr } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
  if (upErr) throw upErr;
  const row = {
    kind: "file", title: (title || rawFile.name || "File").slice(0, 120), folder, file_path: path,
    file_type: file.type || null, file_size: file.size, expires_on, trip_item_id, created_by: role,
  };
  const { data, error } = await sb.from("vault_items").insert(row).select().single();
  if (error) { await sb.storage.from(BUCKET).remove([path]); throw error; }
  if (offlineWanted(data)) saveOffline(data, file).catch(() => {});
  return data;
}

// ---------- offline copies ----------
const cacheKey = (path) => new URL(`./__vault/${path}`, location.href).href;
async function saveOffline(row, blob) {
  if (!("caches" in window)) return;
  const c = await caches.open(OFFLINE_CACHE);
  await c.put(cacheKey(row.file_path), new Response(blob, { headers: { "Content-Type": row.file_type || "application/octet-stream" } }));
}
async function readOffline(row) {
  if (!("caches" in window)) return null;
  const r = await (await caches.open(OFFLINE_CACHE)).match(cacheKey(row.file_path));
  return r ? r.blob() : null;
}
async function isOffline(row) {
  if (!("caches" in window)) return false;
  return !!(await (await caches.open(OFFLINE_CACHE)).match(cacheKey(row.file_path)));
}
/** Downloads any Trip files that aren't on this phone yet. */
export async function syncOffline(sb, rows) {
  for (const r of rows.filter(offlineWanted)) {
    if (await isOffline(r)) continue;
    const { data } = await sb.storage.from(BUCKET).createSignedUrl(r.file_path, 600);
    if (!data?.signedUrl) continue;
    try { const res = await fetch(data.signedUrl); if (res.ok) await saveOffline(r, await res.blob()); } catch { /* try next time */ }
  }
}

/** Opens a file: photos in a sheet, PDFs in the phone's viewer. Works offline for saved files. */
export async function openFile(sb, row) {
  let blob = await readOffline(row);
  let url = null;
  if (!blob) {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(row.file_path, 3600);
    if (error || !data) return toast(navigator.onLine ? "Couldn't open the file" : "You're offline and this file isn't saved on the phone");
    url = data.signedUrl;
  }
  if (isImage(row.file_type)) {
    const src = blob ? URL.createObjectURL(blob) : url;
    openSheet(`${sheetHead(row.title)}<img class="vault-photo" src="${esc(src)}" alt="${esc(row.title)}">`);
    return;
  }
  if (url && !blob) { window.open(url, "_blank", "noopener"); return; }
  const a = document.createElement("a");          // offline: hand the saved copy to iOS's viewer
  a.href = URL.createObjectURL(blob); a.download = row.file_path.split("/").pop(); a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export async function deleteVaultItem(sb, row) {
  if (row.file_path) {
    await sb.storage.from(BUCKET).remove([row.file_path]);
    if ("caches" in window) (await caches.open(OFFLINE_CACHE)).delete(cacheKey(row.file_path));
  }
  const { error } = await sb.from("vault_items").delete().eq("id", row.id);
  if (error) throw error;
}

// ---------- the Vault screen ----------
export function createVault({ sb, role, names, rerender }) {
  const s = { rows: null, error: false, folder: "", q: "", thumbs: {}, offline: new Set(), planItems: [] };
  const nameOf = (r) => (r === "her" ? names.her : names.him);

  async function load() {
    s.error = false; if (s.rows === null) rerender();
    try {
      const [v, p] = await Promise.all([
        sb().from("vault_items").select("*").order("updated_at", { ascending: false }),
        sb().from("trip_items").select("id, title, day").eq("kind", "plan").order("day", { ascending: true }),
      ]);
      if (v.error) throw v.error;
      s.rows = v.data; s.planItems = p.data || [];
      const imgs = s.rows.filter((r) => r.kind === "file" && isImage(r.file_type)).map((r) => r.file_path);
      if (imgs.length) {
        const { data } = await sb().storage.from(BUCKET).createSignedUrls(imgs, 3600);
        (data || []).forEach((d) => { if (d.signedUrl) s.thumbs[d.path] = d.signedUrl; });
      }
      rerender();
      syncOffline(sb(), s.rows).then(markOffline);
    } catch (e) { console.warn(e); s.error = true; rerender(); }
  }
  async function markOffline() {
    const set = new Set();
    for (const r of (s.rows || []).filter(offlineWanted)) if (await isOffline(r)) set.add(r.id);
    s.offline = set; rerender();
  }

  function view() {
    const head = `<div class="fab-row"><h1 class="large-title">Vault</h1></div><p class="subtitle">Files and notes for both of you</p>`;
    if (s.rows === null) return head + (s.error ? stateHTML("Couldn't load the Vault", "Check your connection.", `<button class="btn btn-soft" data-vault-retry>Try again</button>`) : loadingHTML);
    const used = s.rows.reduce((a, r) => a + (r.file_size || 0), 0);
    const today = todayISO();
    const soon = s.rows.filter((r) => r.expires_on && diffDays(today, r.expires_on) <= 60).sort((a, b) => a.expires_on.localeCompare(b.expires_on));
    const folders = [...new Set([...DEFAULT_FOLDERS, ...s.rows.map((r) => r.folder)])];
    const counts = Object.fromEntries(folders.map((f) => [f, s.rows.filter((r) => r.folder === f).length]));
    const q = s.q.trim().toLowerCase();
    const list = s.rows.filter((r) => (!s.folder || r.folder === s.folder) &&
      (!q || [r.title, r.body, r.folder, ...(r.checklist || []).map((c) => c.t)].join(" ").toLowerCase().includes(q)));

    const soonHTML = soon.length ? `<section class="vault-soon" aria-label="Expiring soon"><strong>Expiring soon</strong>
      ${soon.map((r) => {
        const d = diffDays(today, r.expires_on);
        return `<button class="vault-soon-row" data-open="${r.id}"><span>${esc(r.title)}</span><span class="${d <= 7 ? "is-urgent" : ""}">${d < 0 ? `expired ${plural(-d, "day")} ago` : d === 0 ? "expires today" : `in ${plural(d, "day")}`}</span></button>`;
      }).join("")}</section>` : "";

    const chips = `<div class="chips vault-folders" role="radiogroup" aria-label="Folder">
      ${["", ...folders].map((f) => `<label class="chip"><input type="radio" name="vfolder" value="${esc(f)}" ${s.folder === f ? "checked" : ""}><span>${f ? esc(f) : "All"}${f && counts[f] ? ` · ${counts[f]}` : ""}</span></label>`).join("")}
    </div>`;

    const grid = list.length ? `<ul class="vault-grid">${list.map(card).join("")}</ul>`
      : s.rows.length ? `<div class="card">${stateHTML("Nothing here", q ? "No match for that search." : "This folder is empty.")}</div>`
      : `<div class="card">${stateHTML("Your Vault is empty", "Add tickets, receipts, IC copies or a packing note. Anything in the Trip folder also works offline.")}</div>`;

    return `${head}
      <div class="vault-meter" aria-label="Storage used"><span class="vault-meter-track"><i style="width:${Math.min(100, Math.max(1, (used / QUOTA) * 100)).toFixed(1)}%"></i></span>
        <span class="footnote" style="margin:0">${fileSize(used) || "0 KB"} of 1 GB used</span></div>
      ${soonHTML}
      <label class="visually-hidden" for="vault-q">Search the Vault</label>
      <input class="input vault-search" id="vault-q" type="search" placeholder="Search files and notes" value="${esc(s.q)}">
      ${chips}
      ${grid}
      <div class="fab-wrap"><button class="btn btn-primary fab" data-vault-add>+ Add</button></div>`;
  }

  function card(r) {
    const off = s.offline.has(r.id) ? `<span class="vault-badge">Offline</span>` : "";
    const meta = `${esc(r.folder)} · ${esc(fmt.dm(r.created_at.slice(0, 10)))}`;
    if (r.kind === "note") {
      const done = (r.checklist || []).filter((c) => c.done).length, total = (r.checklist || []).length;
      const preview = total ? `${done} of ${total} done` : (r.body || "").slice(0, 90);
      return `<li><button class="vault-card is-note" data-open="${r.id}">
        <span class="vault-note-icon" aria-hidden="true">✎</span>
        <span class="vault-title">${esc(r.title)}</span><span class="vault-prev">${esc(preview)}</span><span class="vault-meta">${meta}</span></button></li>`;
    }
    const thumb = isImage(r.file_type) && s.thumbs[r.file_path]
      ? `<img class="vault-thumb" src="${esc(s.thumbs[r.file_path])}" alt="" loading="lazy">`
      : `<span class="vault-doc" aria-hidden="true">${isPdf(r.file_type) ? "PDF" : "FILE"}</span>`;
    return `<li><button class="vault-card" data-open="${r.id}">${thumb}${off}
      <span class="vault-title">${esc(r.title)}</span><span class="vault-meta">${meta}${r.file_size ? " · " + fileSize(r.file_size) : ""}</span></button></li>`;
  }

  // ---------- sheets ----------
  function folderField(value) {
    const folders = [...new Set([...DEFAULT_FOLDERS, ...(s.rows || []).map((r) => r.folder)])];
    return `<label class="field"><span>Folder</span><input class="input" name="folder" list="vault-folder-list" maxlength="40" required value="${esc(value || s.folder || "Important")}">
      <datalist id="vault-folder-list">${folders.map((f) => `<option value="${esc(f)}">`).join("")}</datalist></label>`;
  }
  function attachField(value) {
    if (!s.planItems.length) return "";
    return `<label class="field"><span>Attach to a trip plan item (optional)</span><select class="input" name="trip_item_id">
      <option value="">None</option>${s.planItems.map((p) => `<option value="${p.id}" ${String(value) === String(p.id) ? "selected" : ""}>${esc(p.title)}${p.day ? " · " + esc(fmt.dm(p.day)) : ""}</option>`).join("")}</select></label>`;
  }

  function openAdd() {
    const dlg = openSheet(`${sheetHead("Add to the Vault")}
      <div class="vault-add-choice">
        <label class="btn btn-primary btn-block" for="vault-file">Upload a photo or file</label>
        <input id="vault-file" type="file" accept="image/*,application/pdf" class="visually-hidden">
        <button class="btn btn-soft btn-block" id="vault-new-note">Write a note or checklist</button>
      </div>`);
    dlg.querySelector("#vault-new-note").addEventListener("click", () => { dlg.close(); openNote(null); });
    dlg.querySelector("#vault-file").addEventListener("change", (e) => { const f = e.target.files[0]; dlg.close(); if (f) openUpload(f); });
  }

  function openUpload(file) {
    const dlg = openSheet(`${sheetHead("Upload")}
      <form id="up-form">
        <p class="footnote" style="margin:0 4px 14px">${esc(file.name)} · ${fileSize(file.size)}${isImage(file.type) ? " · photos are shrunk to save space" : ""}</p>
        <label class="field"><span>Name</span><input class="input" name="title" maxlength="120" required value="${esc(file.name.replace(/\.\w+$/, ""))}"></label>
        ${folderField()}
        <label class="field"><span>Expires on (optional)</span><input class="input" type="date" name="expires_on"></label>
        <p class="footnote" style="margin:-8px 4px 14px">You both get a reminder 30 and 7 days before.</p>
        ${attachField()}
        <p class="error-text" id="up-err" role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">Upload</button>
      </form>`);
    const form = dlg.querySelector("#up-form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = form.elements, err = dlg.querySelector("#up-err"), btn = form.querySelector("button[type=submit]");
      if (!f.title.value.trim() || !f.folder.value.trim()) { err.textContent = "Give it a name and a folder."; return; }
      btn.disabled = true; btn.textContent = "Uploading…"; err.textContent = "";
      try {
        const row = await uploadFile(sb(), role, file, {
          title: f.title.value.trim(), folder: f.folder.value.trim(), expires_on: f.expires_on.value || null,
          trip_item_id: f.trip_item_id?.value ? Number(f.trip_item_id.value) : null,
        });
        s.rows = [row, ...(s.rows || [])];
        if (isImage(row.file_type)) { const { data } = await sb().storage.from(BUCKET).createSignedUrl(row.file_path, 3600); if (data) s.thumbs[row.file_path] = data.signedUrl; }
        dlg.close(); toast("Uploaded"); rerender(); markOffline();
      } catch (ex) {
        err.textContent = ex.message === "too-big" ? "That file is over 50 MB, the free plan's limit." : "Couldn't upload. Check your connection.";
        btn.disabled = false; btn.textContent = "Upload";
      }
    });
  }

  function openFileSheet(r) {
    const dlg = openSheet(`${sheetHead(r.title)}
      <button class="btn btn-primary btn-block" id="vf-open">${isImage(r.file_type) ? "View photo" : isPdf(r.file_type) ? "Open PDF" : "Open file"}</button>
      <p class="footnote" style="margin:10px 4px 16px">Added by ${esc(nameOf(r.created_by))} · ${esc(fmt.time(r.created_at))}${r.file_size ? " · " + fileSize(r.file_size) : ""}${s.offline.has(r.id) ? " · saved on this phone" : ""}</p>
      <form id="vf-form">
        <label class="field"><span>Name</span><input class="input" name="title" maxlength="120" required value="${esc(r.title)}"></label>
        ${folderField(r.folder)}
        <label class="field"><span>Expires on (optional)</span><input class="input" type="date" name="expires_on" value="${esc(r.expires_on || "")}"></label>
        ${attachField(r.trip_item_id)}
        <p class="error-text" id="vf-err" role="alert"></p>
        <button class="btn btn-soft btn-block" type="submit">Save changes</button>
        <p style="text-align:center;margin-top:8px"><button type="button" class="btn btn-danger" id="vf-del">Delete</button></p>
      </form>`);
    dlg.querySelector("#vf-open").addEventListener("click", () => openFile(sb(), r));
    const form = dlg.querySelector("#vf-form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = form.elements;
      const change = { title: f.title.value.trim(), folder: f.folder.value.trim(), expires_on: f.expires_on.value || null,
        trip_item_id: f.trip_item_id ? (f.trip_item_id.value ? Number(f.trip_item_id.value) : null) : r.trip_item_id, updated_at: new Date().toISOString() };
      if (!change.title || !change.folder) { dlg.querySelector("#vf-err").textContent = "Name and folder can't be empty."; return; }
      const { error } = await sb().from("vault_items").update(change).eq("id", r.id);
      if (error) { dlg.querySelector("#vf-err").textContent = "Couldn't save. Check your connection."; return; }
      Object.assign(r, change); dlg.close(); toast("Saved"); rerender(); syncOffline(sb(), [r]).then(markOffline);
    });
    dlg.querySelector("#vf-del").addEventListener("click", async () => {
      if (!confirm(`Delete "${r.title}"? It's removed for both of you.`)) return;
      try { await deleteVaultItem(sb(), r); s.rows = s.rows.filter((x) => x.id !== r.id); dlg.close(); toast("Deleted"); rerender(); }
      catch { toast("Couldn't delete"); }
    });
  }

  function openNote(r) {
    const n = r || { title: "", body: "", checklist: [], folder: s.folder || "Notes" };
    const items = [...(n.checklist || [])];
    const dlg = openSheet(`${sheetHead(r ? "Note" : "New note")}
      <form id="note-form">
        <label class="field"><span>Title</span><input class="input" name="title" maxlength="120" required value="${esc(n.title)}" placeholder="Things to buy in KL"></label>
        ${folderField(n.folder)}
        <label class="field"><span>Note (optional)</span><textarea class="input" name="body" maxlength="10000" style="min-height:100px">${esc(n.body || "")}</textarea></label>
        <fieldset style="border:0;padding:0;margin:0 0 14px"><legend class="field-legend">Checklist</legend>
          <ul class="list vault-check" id="check-list"></ul>
          <div class="pack-add"><label class="visually-hidden" for="check-new">New checklist item</label>
            <input class="input" id="check-new" maxlength="120" placeholder="Add an item"><button class="btn btn-soft" type="button" id="check-add">Add</button></div>
        </fieldset>
        ${r ? `<p class="footnote" style="margin:-4px 4px 14px">By ${esc(nameOf(r.created_by))} · updated ${esc(fmt.time(r.updated_at))}</p>` : ""}
        <p class="error-text" id="note-err" role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">Save</button>
        ${r ? `<p style="text-align:center;margin-top:8px"><button type="button" class="btn btn-danger" id="note-del">Delete note</button></p>` : ""}
      </form>`);
    const ul = dlg.querySelector("#check-list");
    const draw = () => {
      ul.hidden = !items.length;
      ul.innerHTML = items.map((c, i) => `<li><div class="row trip-item ${c.done ? "is-done" : ""}">
        <button type="button" class="trip-check" data-ci="${i}" role="checkbox" aria-checked="${!!c.done}" aria-label="Done: ${esc(c.t)}"><span aria-hidden="true"></span></button>
        <span class="grow row-title">${esc(c.t)}</span>
        <button type="button" class="btn btn-plain trip-del" data-cx="${i}" aria-label="Remove ${esc(c.t)}">Remove</button></div></li>`).join("");
      ul.querySelectorAll("[data-ci]").forEach((b) => b.addEventListener("click", () => { items[b.dataset.ci].done = !items[b.dataset.ci].done; draw(); }));
      ul.querySelectorAll("[data-cx]").forEach((b) => b.addEventListener("click", () => { items.splice(b.dataset.cx, 1); draw(); }));
    };
    draw();
    const add = () => { const inp = dlg.querySelector("#check-new"); const t = inp.value.trim(); if (!t) return; items.push({ t, done: false }); inp.value = ""; draw(); inp.focus(); };
    dlg.querySelector("#check-add").addEventListener("click", add);
    dlg.querySelector("#check-new").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
    const form = dlg.querySelector("#note-form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = form.elements, err = dlg.querySelector("#note-err");
      const row = { kind: "note", title: f.title.value.trim(), folder: f.folder.value.trim(), body: f.body.value.trim() || null, checklist: items, updated_at: new Date().toISOString() };
      if (!row.title || !row.folder) { err.textContent = "Give it a title and a folder."; return; }
      const q = r ? sb().from("vault_items").update(row).eq("id", r.id).select().single()
        : sb().from("vault_items").insert({ ...row, created_by: role }).select().single();
      const { data, error } = await q;
      if (error) { err.textContent = "Couldn't save. Check your connection."; return; }
      s.rows = r ? s.rows.map((x) => (x.id === r.id ? data : x)) : [data, ...s.rows];
      dlg.close(); toast("Saved"); rerender();
    });
    dlg.querySelector("#note-del")?.addEventListener("click", async () => {
      if (!confirm(`Delete "${r.title}"?`)) return;
      try { await deleteVaultItem(sb(), r); s.rows = s.rows.filter((x) => x.id !== r.id); dlg.close(); toast("Deleted"); rerender(); }
      catch { toast("Couldn't delete"); }
    });
  }

  function bind(main) {
    $$("[data-vault-retry]", main).forEach((b) => b.addEventListener("click", load));
    $("[data-vault-add]", main)?.addEventListener("click", openAdd);
    $$("[data-open]", main).forEach((b) => b.addEventListener("click", () => {
      const r = s.rows.find((x) => String(x.id) === b.dataset.open);
      if (r) (r.kind === "note" ? openNote(r) : openFileSheet(r));
    }));
    $$('input[name="vfolder"]', main).forEach((x) => x.addEventListener("change", () => {
      s.folder = x.value; rerender(); $(`input[name="vfolder"][value="${CSS.escape(s.folder)}"]`)?.focus();
    }));
    const q = $("#vault-q", main);
    q?.addEventListener("input", () => {
      s.q = q.value; const pos = q.selectionStart; rerender();
      const nq = $("#vault-q"); nq?.focus(); nq?.setSelectionRange(pos, pos);
    });
  }

  return { view, bind, load, get soonCount() { const t = todayISO(); return (s.rows || []).filter((r) => r.expires_on && diffDays(t, r.expires_on) <= 30 && diffDays(t, r.expires_on) >= 0).length; } };
}
