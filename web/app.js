(function () {
  "use strict";
  const DATA = window.GREED_DATA, SETS = window.GREED_SETS, Store = window.Core.createStore(DATA), KEY = "greed-sheet";
  const $ = (id) => document.getElementById(id);
  const SOURCE_NAMES = { raid: "Raid", tome: "Tomes, upgraded", base: "Tomes, not upgraded", other: "Something else" };
  const SHORT = { Weapon: "Weapon", Body: "Chest", Legs: "Legs", Head: "Head", Hand: "Gloves", Feet: "Boots", Ears: "Earring", Neck: "Necklace", Wrist: "Bracelet", Ring1: "Ring 1", Ring2: "Ring 2" };
  const fmt = (n) => n.toLocaleString("en-US");
  const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
  const jobName = (id) => DATA.jobs[id].name;

  // store is everything that is saved. state, C and D belong to the tier on screen.
  let store = Store.empty(), C, D, state;
  function openStore(next) {
    store = next;
    C = Store.cores[store.tier];
    D = C.D;
    state = Store.open(store);
  }
  openStore(store);
  let previous = null, toastTimer = 0, storageWorks = true;
  let replaced = null; // What an import replaced, for Undo.
  let session = 0; // Changes on import and when switching tier, so sets that were still loading are dropped.
  const loading = new Set(), errors = {}, drafts = {};

  // ---- DOM helper: text always goes in as text, never as HTML ----
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat(Infinity)) if (c != null && c !== false) el.append(c);
    return el;
  }
  const icon = (name, size, alt = "") => h("img", { src: `icons/${name}.webp`, alt, width: size, height: size });
  // Line icons, drawn with paths because the page's security policy allows no inline styles.
  function draw(d) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(svg.namespaceURI, "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  }
  const CHECK = "M5 12.500l4.500 4.500L19 7.500", CROSS = "M6 6l12 12M18 6 6 18";
  const jobIcon = (id, size = 28) => h("img", { src: `icons/${id}.webp`, alt: jobName(id), title: jobName(id), width: size, height: size });

  // ---- Account ----
  const PLANNER = "../raid-planner/account";
  const STATUS = { out: "Log in to use this sheet on every device", saving: "Account: saving", saved: "Account: saved", failed: "Account: not saved, trying again later" };
  let taking = false; // While the account's sheet is put on screen, which is not a change to send back.
  const sync = window.Sync.start({
    read: () => JSON.parse(JSON.stringify(Store.put(store, state))),
    take(sheet) {
      let next;
      try { next = Store.read(sheet); } catch { return false; }
      taking = true;
      try { replaceStore(next, false); } finally { taking = false; }
      return true;
    },
    ask: () => new Promise((resolve) => {
      const dialog = $("sync-dialog");
      dialog.returnValue = "";
      dialog.addEventListener("close", () => resolve(dialog.returnValue || null), { once: true });
      dialog.showModal();
    }),
    // The person icon becomes the visitor's picture, once that has loaded.
    picture(name) {
      const link = $("account"), old = link.querySelector("img"), src = name && `${PLANNER}/avatar?v=${name}`;
      if (old && old.getAttribute("src") === src) return;
      if (old) old.remove();
      link.classList.remove("pictured");
      if (!src) return;
      const img = h("img", { src, alt: "", width: 28, height: 28, onload: () => link.classList.add("pictured"), onerror: () => img.remove() });
      link.prepend(img);
    },
    status(now) {
      if (now === "out") this.picture(null);
      const link = $("account");
      link.hidden = !STATUS[now] || (now === "failed" && link.hidden); // Without an account there is nothing to fail.
      const out = now === "out";
      $("account-text").hidden = !out;
      link.classList.toggle("icon", !out);
      link.classList.toggle("on", now === "saved" || now === "saving");
      link.classList.toggle("bad", now === "failed");
      link.href = `${PLANNER}?to=${encodeURIComponent(location.pathname)}`;
      link.title = STATUS[now] || "";
      if (out) link.removeAttribute("aria-label"); else link.setAttribute("aria-label", link.title);
    },
  }, { url: `${PLANNER}/sheet`, key: `${KEY}-account`, storage: localStorageOrNone(), fetch: (...a) => fetch(...a) });
  function localStorageOrNone() {
    try { return window.localStorage; } catch { return { getItem: () => null, setItem() {} }; }
  }
  addEventListener("visibilitychange", () => { if (!$("sync-dialog").open) sync.sync(); });

  // ---- State ----
  function save() {
    try { store = Store.put(store, state); localStorage.setItem(KEY, JSON.stringify(store)); storageWorks = true; } catch { storageWorks = false; }
    if (!taking) sync.changed();
    $("notice").hidden = storageWorks;
    if (!storageWorks) $("notice").textContent = "This browser is not saving your progress. Use Export before you close the page.";
  }
  function commit(next, message) {
    replaced = null;
    previous = state;
    state = next;
    save();
    render();
    if (message) toast(message, true); else $("toast").hidden = true; // An old Undo would now undo the wrong thing.
  }
  function toast(message, undo) {
    clearTimeout(toastTimer);
    $("toast-text").textContent = message;
    $("toast-undo").hidden = !undo;
    $("toast").hidden = false;
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 8000);
  }

  const route = () => (location.hash === "#gear" ? "gear" : "loot");

  // ---- xivgear ----
  const usable = (sheet) => sheet.sets.some(C.usesTier);

  // Without a link this is The Balance's sheet: the live one for the current tier, else the copy that comes with the page.
  // Older tiers only have the copy, because the live sheet moves on with the game.
  async function fetchSheet(id, link, url) {
    const shipped = !link && SETS[store.tier] && SETS[store.tier][id], none = "The Balance has no sheet for this job and tier yet. Paste a link from its guide instead.";
    if (!link && store.tier !== DATA.current) { if (shipped) return shipped; throw new Error(none); }
    try {
      const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20000) });
      if (res.status === 404) throw new Error(link ? "xivgear does not know this link." : none);
      if (!res.ok) throw new Error(`xivgear answered with error ${res.status}. Try again later.`);
      const sheet = C.readSheet(await res.json(), id);
      // Right after a new tier comes out, the live sheet can still be the old one.
      if (!link && !usable(sheet)) throw new Error(none);
      return sheet;
    } catch (e) {
      if (shipped) return shipped;
      throw e;
    }
  }

  async function loadSheet(id, link) {
    const url = link ? C.sheetUrl(link) : C.balanceUrl(id);
    if (!url) { errors[id] = "That is not a xivgear.app link to a gear sheet."; return render(); }
    const started = session;
    delete errors[id];
    loading.add(id);
    render();
    try {
      const sheet = await fetchSheet(id, link, url);
      if (started !== session) return;
      state = C.useSheet(state, id, sheet, link || "");
      if (previous) previous = C.useSheet(previous, id, sheet, link || ""); // Undo must not undo the download.
      delete drafts[id];
      save();
    } catch (e) {
      if (started !== session) return;
      errors[id] = e instanceof TypeError || e.name === "TimeoutError" ? "Could not reach xivgear. Check your connection and try again." : e instanceof SyntaxError ? "xivgear returned something unexpected." : e.message;
    } finally {
      if (started === session) {
        loading.delete(id);
        render();
      }
    }
  }

  // Jobs whose set is still on its way, so nothing can be said about them yet.
  let starting = true; // Until the account has answered, see the end of this file.
  const isEmpty = (j) => !j.sets.length && !Object.keys(j.gear).length;
  const pending = () => C.active(state).some((j) => isEmpty(j) && !errors[j.id] && (starting || loading.has(j.id)));

  // Fetches The Balance's set for every active job that has nothing yet.
  function loadMissing() {
    for (const j of C.active(state)) if (isEmpty(j) && !loading.has(j.id) && !errors[j.id]) loadSheet(j.id, "");
  }

  // ---- Loot page ----
  const pieceName = (need) => D.names[need.key] || `${jobName(need.jobs[0])} weapon`;
  const slotName = (need) => C.SLOT[need.slot].name;
  const others = (need) => (need.jobs.length > 1 ? `Also worn by ${need.jobs.slice(1).map(jobName).join(", ")}` : "");
  const materialName = (id) => D.materials[id].short;

  function dropRow(drop) {
    const [next, ...later] = drop.list, who = jobName(next.jobs[0]), name = drop.material ? materialName(drop.id) : drop.name;
    const usable = !drop.material || next.have;
    const more = [...new Set(later.map((n) => n.jobs[0]))].filter((id) => id !== next.jobs[0]);
    return h("li", { class: "drop" }, icon(drop.icon || drop.id, 40),
      h("div", { class: "what", title: [pieceName(next), others(next)].filter(Boolean).join(". ") },
        h("b", {}, name), h("span", { class: "who" }, jobIcon(next.jobs[0], 20), drop.material ? `${who} ${slotName(next).toLowerCase()}` : who),
        more.length > 0 && h("span", { class: "then" }, "then ", more.slice(0, 5).map((id) => jobIcon(id, 18)), more.length > 5 && `+${more.length - 5}`)),
      usable ? h("button", { class: "icon", title: "Got it", "aria-label": `Got ${name} for ${who}`, onclick: () => commit(C.gain(state, drop.material ? { ...next, material: drop.id } : next), `${who}: ${drop.material ? `${slotName(next).toLowerCase()} upgraded` : `${drop.name.toLowerCase()} obtained`}.`) }, draw(CHECK))
        : h("span", { class: "soft" }, "for later"));
  }

  const buyName = (n) => (n.material ? `${materialName(n.material)} for ${slotName(n).toLowerCase()}` : slotName(n));

  // One currency: how much you have, the next thing to buy, and the full list on request.
  function wallet(id, title, img, budget, unit, extra) {
    const [next] = budget.list, held = h("input", { id: `held-${id}`, type: "number", min: "0", inputmode: "numeric", value: budget.held || "", placeholder: "0", "aria-label": `${title} you have`, onchange: (e) => commit(C.setHeld(state, id, e.target.value)) });
    const can = next && next.afford && (!next.material || next.have);
    return h("div", { class: "wallet" },
      h("label", { class: "held" }, icon(img, 40), h("span", {}, title), held),
      next && h("div", { class: "buy" },
        h("div", { class: "what", title: [pieceName(next), others(next)].filter(Boolean).join(". ") }, h("span", {}, `Next: ${buyName(next).toLowerCase()}${can ? ` (${fmt(next.cost)})` : ""}`), h("span", { class: "who" }, jobIcon(next.jobs[0], 20), jobName(next.jobs[0]))),
        can ? h("button", { class: "primary", onclick: () => commit(C.spend(state, next, id), `${jobName(next.jobs[0])}: bought ${buyName(next).toLowerCase()} for ${fmt(next.cost)} ${unit}.`) }, "Buy")
          : h("span", { class: "soft" }, next.afford ? "buy the piece first" : `${fmt(next.cost - budget.short)} of ${fmt(next.cost)}`)),
      budget.list.length > 1 && h("details", { "data-key": `all-${id}` }, h("summary", {}, `${budget.list.length} to buy, ${fmt(budget.total)} ${unit}${extra || ""}`),
        h("ol", {}, budget.list.map((n) => h("li", { title: others(n) }, jobIcon(n.jobs[0], 20), h("span", {}, buyName(n)), h("span", { class: "cost" }, fmt(n.cost)))))));
  }

  function renderLoot() {
    if (!C.active(state).length) return [h("div", { class: "empty" }, h("h2", {}, "No jobs yet"), h("p", {}, "Choose the jobs you gear to see what to roll on."), h("a", { class: "button primary", href: "#gear" }, "Choose jobs"))];
    const p = C.plan(state), fresh = isFresh(), wait = pending();
    return [
      fresh && h("div", { class: "notice" }, h("span", {}, "This is the plan for every job. Pick yours to make it useful."), h("a", { class: "button primary", href: "#gear" }, "Choose jobs")),
      h("div", { class: "fights" }, p.fights.map((f, i) => {
        const need = f.drops.filter((d) => d.list.length), pass = f.drops.filter((d) => !d.list.length);
        return h("section", { class: need.length ? "card" : "card clear" }, h("h2", {}, f.name),
          need.length > 0 && h("ul", {}, need.map(dropRow)),
          wait ? h("p", { class: "pass" }, "Loading…") : pass.length > 0 && h("p", { class: "pass" }, need.length ? `Pass on ${new Intl.ListFormat("en").format(pass.map((d) => (d.material ? materialName(d.id) : d.name).toLowerCase()))}.` : "You need nothing here. Pass on everything."),
          need.length > 0 && wallet(i, "Books", f.icon, f.books, "books"));
      })),
      (p.tomes.list.length > 0 || p.nuts.list.length > 0) && h("div", { class: "currencies" },
        p.tomes.list.length > 0 && h("section", { class: "card" }, wallet("tomes", "Tomestones", D.currency.tomes.icon, p.tomes, "tomestones", p.tomes.weeks ? `, about ${plural(p.tomes.weeks, "week")}` : "")),
        p.nuts.list.length > 0 && h("section", { class: "card" }, wallet("nuts", "Sacks of Nuts", D.currency.nuts.icon, p.nuts, "nuts")))];
  }

  // ---- Gear page ----
  // A cell says what is still needed. Clicking it moves on to the next step.
  function cell(job, p) {
    const label = SHORT[p.field], name = jobName(job.id);
    if (!p.key) return h("td", {}, h("span", { class: "cell none", title: p.source ? "Not from this raid or tomestones" : "No set yet" }, "–"));
    const top = C.goal(p.source), text = p.done ? draw(CHECK) : p.have ? "Upgrade" : p.source === "raid" ? "Raid" : "Tomes";
    const now = p.done ? "done" : p.have ? "needs its upgrade" : `needs ${p.source === "raid" ? "the raid piece" : "tomestones"}`;
    return h("td", {}, h("button", { class: `cell ${p.done ? "done" : p.source === "raid" ? "raid" : p.have ? "half" : "tome"}`, "data-focus": `${job.id}-${p.field}`, title: `${D.names[p.key] || "Savage weapon"}: ${now}`, "aria-label": `${name} ${label}: ${now}`, onclick: () => commit(C.setHave(state, p.key, p.have >= top ? 0 : p.have + 1)) }, text));
  }

  function handle(job, i, n) {
    const name = jobName(job.id);
    const rowAt = (y) => [...document.querySelectorAll("tr[data-row]")].find((r) => { const b = r.getBoundingClientRect(); return y >= b.top && y < b.bottom; });
    const clear = () => document.querySelectorAll("tr.over, tr.dragging").forEach((r) => r.classList.remove("over", "dragging"));
    let target = null;
    return h("button", {
      class: "handle", "data-focus": `${job.id}-handle`, title: "Drag to change priority", "aria-label": `${name}, priority ${i + 1}. Use the arrow keys to move it.`,
      onkeydown: (e) => { const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : -1; if (to >= 0 && to < n) { e.preventDefault(); reorder(job.id, to); } },
      onpointerdown: (e) => { target = null; e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.closest("tr").classList.add("dragging"); },
      onpointermove: (e) => { if (!e.currentTarget.hasPointerCapture(e.pointerId)) return; const r = rowAt(e.clientY); document.querySelectorAll("tr.over").forEach((x) => x.classList.remove("over")); target = r && r.dataset.row !== job.id ? r : null; if (target) target.classList.add("over"); },
      onpointerup: () => { const to = target && +target.dataset.index; clear(); if (target) reorder(job.id, to); target = null; },
      onpointercancel: clear,
    }, h("span", { "aria-hidden": "true" }, "⠿"), i + 1);
  }
  // to counts active jobs only, because the others are not in the table.
  const reorder = (id, to) => commit(C.moveJob(state, id, state.jobs.indexOf(C.active(state)[to])));

  function turn(ids, on, message) {
    commit(ids.reduce((s, id) => C.setOn(s, id, on), state), message);
    loadMissing();
  }

  let pickerOpen = null; // null until the visitor opens or closes it
  const isFresh = () => state.jobs.every((j) => j.on) && !Object.keys(state.have).length;

  function renderPicker(on) {
    const chosen = new Set(on.map((j) => j.id));
    const toggle = (id) => { pickerOpen = true; turn([id], !chosen.has(id)); };
    return h("section", { class: "picker card", "aria-label": "Choose jobs" },
      h("div", { class: "roles" }, DATA.roles.map(([role, ids]) => h("div", { role: "group", "aria-label": role }, h("h3", {}, role),
        ids.filter((id) => D.jobs[id]).map((id) => h("button", { class: "pick", "data-focus": `pick-${id}`, "aria-pressed": String(chosen.has(id)), onclick: () => toggle(id) }, icon(id, 28), jobName(id)))))),
      h("p", {}, h("span", {}, `${chosen.size} of ${state.jobs.length} chosen. Progress is kept when you remove a job.`),
        on.length > 0 && h("button", { class: "quiet", onclick: () => { pickerOpen = true; turn([...chosen], false, "All jobs removed. Their progress is kept."); } }, "Remove all")));
  }

  function renderGear() {
    const on = C.active(state), picking = !on.length || (pickerOpen ?? isFresh());
    return [
      on.length > 0 && h("div", { class: "intro" }, h("p", {}, "Highest priority first. Click a piece when you get it."),
        h("button", { "data-focus": "choose", "aria-expanded": String(picking), onclick: () => { pickerOpen = !picking; render(); } }, picking ? "Done choosing" : "Choose jobs")),
      picking && renderPicker(on),
      on.length > 0 && h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "Gear by job" }, h("table", {},
        h("thead", {}, h("tr", {}, h("th", { scope: "col", class: "job" }, "Job"), ["Weapon", ...C.GEAR].map((f) => h("th", { scope: "col" }, SHORT[f])), h("th", { scope: "col", class: "set" }, "Set"), h("th", {}, h("span", { class: "visually-hidden" }, "Remove")))),
        h("tbody", {}, on.map((job, i) => h("tr", { "data-row": job.id, "data-index": i },
          h("th", { scope: "row", class: "job" }, h("div", {}, handle(job, i, on.length), icon(job.id, 26), h("span", {}, jobName(job.id)))),
          C.pieces(state, job).map((p) => cell(job, p)),
          h("td", { class: "set" }, h("button", { class: errors[job.id] ? "quiet bad" : "quiet", "data-focus": `${job.id}-set`, title: job.sheet || "Choose a set", "aria-label": `${jobName(job.id)} set`, onclick: () => openJob(job.id) },
            loading.has(job.id) ? "Loading…" : job.set >= 0 ? job.sets[job.set].name : Object.keys(job.gear).length ? "Custom" : "Choose a set")),
          h("td", {}, h("button", { class: "icon quiet", title: `Remove ${jobName(job.id)}`, "aria-label": `Remove ${jobName(job.id)}`, onclick: () => turn([job.id], false, `${jobName(job.id)} removed. Its progress is kept.`) }, draw(CROSS))))))))];
  }

  // ---- Set dialog ----
  let open = "";
  function openJob(id) { open = id; renderJob(); $("job-dialog").showModal(); }
  $("job-dialog").addEventListener("close", () => { delete errors[open]; delete drafts[open]; open = ""; render(); });
  $("job-dialog").addEventListener("click", (e) => { if (e.target === $("job-dialog")) $("job-dialog").close(); });

  function renderJob() {
    const id = open, job = state.jobs.find((j) => j.id === id), busy = loading.has(id);
    const alike = state.jobs.filter((j) => j.id !== id && D.jobs[j.id].left === D.jobs[id].left && Object.keys(j.gear).length);
    const link = h("input", { type: "url", id: "link", placeholder: "Paste a xivgear link", "aria-label": "xivgear link", autocomplete: "off", spellcheck: "false", value: drafts[id] ?? job.link, oninput: (e) => { drafts[id] = e.target.value; } });
    const picker = h("select", { id: "set", disabled: !job.sets.length, onchange: (e) => commit(C.useSet(state, id, +e.target.value)) },
      job.set < 0 && h("option", { value: "-1" }, job.sets.length ? "Custom" : "None loaded"), job.sets.map((s, i) => h("option", { value: i }, s.name)));
    picker.value = String(job.set);
    const source = (p) => {
      const options = p.slot === "Weapon" ? [["raid", "Raid"], ["other", "Something else"]] : [...(p.source ? [] : [["", "Not set"]]), ...Object.entries(SOURCE_NAMES)];
      const el = h("select", { "data-focus": `source-${p.field}`, onchange: (e) => commit(C.setSource(state, id, p.field, e.target.value)) }, options.map(([v, t]) => h("option", { value: v }, t)));
      el.value = p.source;
      return h("label", {}, SHORT[p.field], el);
    };
    $("job-body").replaceChildren(...[
      h("header", {}, icon(id, 40), h("h2", { id: "job-title" }, jobName(id)), h("button", { class: "icon quiet", title: "Close", "aria-label": "Close", onclick: () => $("job-dialog").close() }, draw(CROSS))),
      h("label", { class: "field" }, "Best in slot set", picker, job.sheet && h("small", {}, `From ${job.sheet}`)),
      job.set >= 0 && !C.usesTier(job.sets[job.set]) && h("p", { class: "notice error" }, `Nothing in this set comes from ${D.tier.name}. It is probably for another tier.`),
      errors[id] && h("p", { class: "notice error", role: "alert" }, errors[id]),
      h("form", { class: "row", novalidate: true, onsubmit: (e) => { e.preventDefault(); if (link.value.trim()) loadSheet(id, link.value.trim()); } }, link, h("button", { disabled: busy }, "Load")),
      h("div", { class: "row wrap" }, h("button", { disabled: busy, onclick: () => loadSheet(id, "") }, busy ? "Loading…" : "Use The Balance's sets"),
        alike.length > 0 && h("select", { "aria-label": "Copy gear from another job", id: "copy", onchange: (e) => commit(C.copyGear(state, id, e.target.value)) }, h("option", { value: "" }, "Copy gear from…"), alike.map((j) => h("option", { value: j.id }, jobName(j.id))))),
      h("details", { "data-key": "sources" }, h("summary", {}, "Change single pieces"), h("div", { class: "sources" }, C.pieces(state, job).map(source))),
    ].filter(Boolean));
  }

  function render() {
    const page = route(), active = document.activeElement;
    const focus = active && active.dataset.focus ? `[data-focus="${active.dataset.focus}"]` : active && active.id && (active.closest("main") || active.closest("dialog")) ? `#${active.id}` : "";
    const opened = [...document.querySelectorAll("details[open]")].map((d) => d.dataset.key), scroller = document.querySelector(".scroll"), left = scroller ? scroller.scrollLeft : 0;
    for (const t of ["loot", "gear"]) if (t === page) $(`tab-${t}`).setAttribute("aria-current", "page"); else $(`tab-${t}`).removeAttribute("aria-current");
    $("main").className = page;
    $("tier").value = store.tier;
    $("main").replaceChildren(...(page === "gear" ? renderGear() : renderLoot()).filter(Boolean));
    if (open) renderJob();
    for (const d of document.querySelectorAll("details")) d.open = opened.includes(d.dataset.key);
    if (document.querySelector(".scroll")) document.querySelector(".scroll").scrollLeft = left;
    const el = focus && document.querySelector(focus);
    if (el) el.focus({ preventScroll: true });
  }

  // ---- Tools ----
  // Shows another store: an imported one, or the same one on another tier.
  function replaceStore(next, undo = true) {
    const before = Store.put(store, state);
    session++;
    loading.clear();
    for (const k of [...Object.keys(errors), ...Object.keys(drafts)]) { delete errors[k]; delete drafts[k]; }
    openStore(next);
    previous = null;
    replaced = undo ? before : null;
    $("toast").hidden = true;
    save();
    render();
    loadMissing();
  }
  const tierIds = Object.keys(DATA.tiers).reverse();
  $("tier").replaceChildren(...tierIds.map((id) => h("option", { value: id }, `${id} ${DATA.tiers[id].tier.name}`)));
  $("tier").hidden = tierIds.length < 2;
  $("tier").addEventListener("change", (e) => replaceStore(Store.show(Store.put(store, state), e.target.value), false));
  $("toast-undo").addEventListener("click", () => {
    if (!previous && !replaced) return;
    if (replaced) { session++; loading.clear(); openStore(replaced); replaced = null; } else state = previous;
    previous = null;
    $("toast").hidden = true;
    save();
    render();
  });
  $("export-button").addEventListener("click", () => {
    const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(Store.put(store, state), null, 1)], { type: "application/json" })), download: `greed-sheet-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
  $("import-button").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      replaceStore(Store.read(JSON.parse(await file.text())));
      toast("Imported.", true);
    } catch (err) { toast(err instanceof SyntaxError ? "This file cannot be read." : err.message, false); }
  });
  addEventListener("hashchange", () => { render(); scrollTo(0, 0); $("main").focus({ preventScroll: true }); });
  // Another tab changed the sheet: show the same thing here instead of overwriting it later.
  addEventListener("storage", (e) => { if (e.key === KEY && e.newValue) { try { session++; loading.clear(); openStore(Store.read(JSON.parse(e.newValue))); previous = null; $("toast").hidden = true; render(); } catch { /* keep what we have */ } } });

  let stored = null;
  try { stored = localStorage.getItem(KEY); } catch { storageWorks = false; }
  if (stored) try { openStore(Store.read(JSON.parse(stored))); } catch { try { localStorage.setItem(`${KEY}-broken`, stored); } catch { /* nothing to do */ } }
  render();
  // An account may already have the sets, so ask it before loading them.
  sync.sync().finally(() => { starting = false; loadMissing(); });
})();
