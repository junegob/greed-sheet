(function () {
  "use strict";
  const D = window.GREED_DATA, SETS = window.GREED_SETS, C = window.Core, KEY = "greed-sheet";
  const $ = (id) => document.getElementById(id);
  const SOURCE_NAMES = { raid: "Raid", tome: "Tomes, upgraded", base: "Tomes, not upgraded", other: "Something else" };
  const SHORT = { Weapon: "Weapon", Body: "Chest", Legs: "Legs", Head: "Head", Hand: "Gloves", Feet: "Boots", Ears: "Earring", Neck: "Necklace", Wrist: "Bracelet", Ring1: "Ring 1", Ring2: "Ring 2" };
  const fmt = (n) => n.toLocaleString("en-US");
  const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
  const jobName = (id) => D.jobs[id].name;

  let state = C.emptyState(), previous = null, toastTimer = 0, storageWorks = true;
  let imports = 0; // Sets requested before an import must not end up in the imported sheet.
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
  const jobIcon = (id, size = 28) => h("img", { src: `icons/${id}.webp`, alt: jobName(id), title: jobName(id), width: size, height: size });

  // ---- State ----
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); storageWorks = true; } catch { storageWorks = false; }
    $("notice").hidden = storageWorks;
    if (!storageWorks) $("notice").textContent = "This browser is not saving your progress. Use Export before you close the page.";
  }
  function commit(next, message) {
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
  async function loadSheet(id, link) {
    const url = link ? C.sheetUrl(link) : C.balanceUrl(id);
    if (!url) { errors[id] = "That is not a xivgear.app link to a gear sheet."; return render(); }
    const started = imports;
    delete errors[id];
    loading.add(id);
    render();
    try {
      const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20000) });
      // Some jobs have their sets in The Balance's guide only. Those come with this page.
      const shipped = !link && res.status === 404 && SETS[id];
      if (res.status === 404 && !shipped) throw new Error(link ? "xivgear does not know this link." : "The Balance has no current sheet on xivgear for this job. Paste a link from its guide instead.");
      if (!res.ok && !shipped) throw new Error(`xivgear answered with error ${res.status}. Try again later.`);
      const sheet = shipped || C.readSheet(await res.json(), id);
      if (started !== imports) return;
      state = C.useSheet(state, id, sheet, link || "");
      if (previous) previous = C.useSheet(previous, id, sheet, link || ""); // Undo must not undo the download.
      delete drafts[id];
      save();
    } catch (e) {
      if (started !== imports) return;
      errors[id] = e instanceof TypeError || e.name === "TimeoutError" ? "Could not reach xivgear. Check your connection and try again." : e instanceof SyntaxError ? "xivgear returned something unexpected." : e.message;
    } finally {
      if (started === imports) {
        loading.delete(id);
        render();
      }
    }
  }

  // Fetches The Balance's set for every active job that has nothing yet.
  function loadMissing() {
    for (const j of C.active(state)) if (!j.sets.length && !Object.keys(j.gear).length && !loading.has(j.id) && !errors[j.id]) loadSheet(j.id, "");
  }

  // ---- Loot page ----
  const pieceName = (need) => D.names[need.key] || `${jobName(need.jobs[0])} weapon`;
  const slotName = (need) => C.SLOT[need.slot].name;
  const others = (need) => (need.jobs.length > 1 ? `Also worn by ${need.jobs.slice(1).map(jobName).join(", ")}` : "");
  const materialName = (id) => (id === "twine" ? "Twine" : "Glaze");

  function dropRow(drop) {
    const [next, ...later] = drop.list, who = jobName(next.jobs[0]), name = drop.material ? materialName(drop.id) : drop.name;
    const usable = !drop.material || next.have;
    const more = [...new Set(later.map((n) => n.jobs[0]))].filter((id) => id !== next.jobs[0]);
    return h("li", { class: "drop" }, icon(drop.id, 40),
      h("div", { class: "what", title: [pieceName(next), others(next)].filter(Boolean).join(". ") },
        h("b", {}, name), h("span", { class: "who" }, jobIcon(next.jobs[0], 20), drop.material ? `${who} ${slotName(next).toLowerCase()}` : who),
        more.length > 0 && h("span", { class: "then" }, "then ", more.slice(0, 5).map((id) => jobIcon(id, 18)), more.length > 5 && `+${more.length - 5}`)),
      usable ? h("button", { "aria-label": `Got ${name} for ${who}`, onclick: () => commit(C.gain(state, drop.material ? { ...next, material: drop.id } : next), `${who}: ${drop.material ? `${slotName(next).toLowerCase()} upgraded` : `${drop.name.toLowerCase()} obtained`}.`) }, "Got it")
        : h("span", { class: "soft" }, "for later"));
  }

  const buyName = (n) => (n.material ? `${materialName(n.material)} for ${slotName(n).toLowerCase()}` : slotName(n));

  // One currency: how much you have, the next thing to buy, and the full list on request.
  function wallet(id, title, img, budget, unit, extra) {
    const [next] = budget.list, held = h("input", { id: `held-${id}`, type: "number", min: "0", inputmode: "numeric", value: budget.held || "", placeholder: "0", "aria-label": `${title} you have`, onchange: (e) => commit(C.setHeld(state, id, e.target.value)) });
    const can = next && next.afford && (!next.material || next.have);
    return h("div", { class: "wallet" },
      h("label", { class: "held" }, icon(img, 28), h("span", {}, title), held),
      next && h("div", { class: "buy" },
        h("div", { class: "what", title: [pieceName(next), others(next)].filter(Boolean).join(". ") }, h("span", {}, `Next: ${buyName(next).toLowerCase()} (${fmt(next.cost)})`), h("span", { class: "who" }, jobIcon(next.jobs[0], 20), jobName(next.jobs[0]))),
        can ? h("button", { class: "primary", onclick: () => commit(C.spend(state, next, id), `${jobName(next.jobs[0])}: bought ${buyName(next).toLowerCase()} for ${fmt(next.cost)} ${unit}.`) }, "Buy")
          : h("span", { class: "soft" }, next.afford ? "buy the piece first" : `need ${fmt(budget.short)} more`)),
      budget.list.length > 1 && h("details", { "data-key": `all-${id}` }, h("summary", {}, `${budget.list.length} to buy, ${fmt(budget.total)} ${unit}${extra || ""}`),
        h("ol", {}, budget.list.map((n) => h("li", { title: others(n) }, jobIcon(n.jobs[0], 20), h("span", {}, buyName(n)), h("span", { class: "cost" }, fmt(n.cost)))))));
  }

  function renderLoot() {
    if (!C.active(state).length) return [h("div", { class: "empty" }, h("h2", {}, "No jobs yet"), h("p", {}, "Choose the jobs you gear to see what to roll on."), h("a", { class: "button primary", href: "#gear" }, "Choose jobs"))];
    const p = C.plan(state), fresh = state.jobs.every((j) => j.on) && !Object.keys(state.have).length;
    return [
      fresh && h("div", { class: "notice" }, h("span", {}, "This is the plan for all 21 jobs. Pick yours to make it useful."), h("a", { class: "button primary", href: "#gear" }, "Choose jobs")),
      h("div", { class: "fights" }, p.fights.map((f, i) => {
        const need = f.drops.filter((d) => d.list.length), pass = f.drops.filter((d) => !d.list.length);
        return h("section", { class: need.length ? "card" : "card clear" }, h("h2", {}, f.name),
          need.length > 0 && h("ul", {}, need.map(dropRow)),
          pass.length > 0 && h("p", { class: "pass" }, need.length ? `Pass on ${new Intl.ListFormat("en").format(pass.map((d) => (d.material ? materialName(d.id) : d.name).toLowerCase()))}.` : "You need nothing here. Pass on everything."),
          need.length > 0 && wallet(i, "Books", `book${i + 1}`, f.books, "books"));
      })),
      (p.tomes.list.length > 0 || p.nuts.list.length > 0) && h("div", { class: "currencies" },
        p.tomes.list.length > 0 && h("section", { class: "card" }, wallet("tomes", "Tomestones", "tomes", p.tomes, "tomestones", p.tomes.weeks ? `, about ${plural(p.tomes.weeks, "week")}` : "")),
        p.nuts.list.length > 0 && h("section", { class: "card" }, wallet("nuts", "Sacks of Nuts", "nuts", p.nuts, "nuts")))];
  }

  // ---- Gear page ----
  // A cell says what is still needed. Clicking it moves on to the next step.
  function cell(job, p) {
    const label = SHORT[p.field], name = jobName(job.id);
    if (!p.key) return h("td", {}, h("span", { class: "cell none", title: p.source ? "Not from this raid or tomestones" : "No set yet" }, "–"));
    const top = C.goal(p.source), text = p.done ? "✓" : p.have ? "Upgrade" : p.source === "raid" ? "Raid" : "Tomes";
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

  function renderGear() {
    const on = C.active(state), off = state.jobs.filter((j) => !j.on);
    return [
      on.length > 0 && h("div", { class: "intro" }, h("p", {}, "Highest priority first. Click a piece when you get it."), h("button", { class: "quiet", onclick: () => turn(on.map((j) => j.id), false, "All jobs removed. Their progress is kept.") }, "Remove all jobs")),
      on.length > 0 && h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": "Gear by job" }, h("table", {},
        h("thead", {}, h("tr", {}, h("th", { scope: "col", class: "job" }, "Job"), ["Weapon", ...C.GEAR].map((f) => h("th", { scope: "col" }, SHORT[f])), h("th", { scope: "col", class: "set" }, "Set"), h("th", {}, h("span", { class: "hidden" }, "Remove")))),
        h("tbody", {}, on.map((job, i) => h("tr", { "data-row": job.id, "data-index": i },
          h("th", { scope: "row", class: "job" }, h("div", {}, handle(job, i, on.length), icon(job.id, 26), h("span", {}, jobName(job.id)))),
          C.pieces(state, job).map((p) => cell(job, p)),
          h("td", { class: "set" }, h("button", { class: errors[job.id] ? "quiet bad" : "quiet", "data-focus": `${job.id}-set`, title: job.sheet || "Choose a set", "aria-label": `${jobName(job.id)} set`, onclick: () => openJob(job.id) },
            loading.has(job.id) ? "Loading…" : job.set >= 0 ? job.sets[job.set].name : Object.keys(job.gear).length ? "Custom" : "Choose a set")),
          h("td", {}, h("button", { class: "quiet remove", title: `Remove ${jobName(job.id)}`, "aria-label": `Remove ${jobName(job.id)}`, onclick: () => turn([job.id], false, `${jobName(job.id)} removed. Its progress is kept.`) }, "×"))))))),
      off.length > 0 && h("section", { class: "add" }, h("h2", {}, on.length ? "Add a job" : "Which jobs do you gear?"),
        h("div", {}, off.map((j) => h("button", { onclick: () => turn([j.id], true) }, icon(j.id, 26), jobName(j.id)))))];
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
      h("header", {}, icon(id, 40), h("h2", { id: "job-title" }, jobName(id)), h("button", { class: "quiet", onclick: () => $("job-dialog").close() }, "Done")),
      h("label", { class: "field" }, "Best in slot set", picker, job.sheet && h("small", {}, `From ${job.sheet}`)),
      job.set >= 0 && !C.usesTier(job.sets[job.set]) && h("p", { class: "error" }, `Nothing in this set comes from ${D.tier.name}. It is probably from an older tier.`),
      errors[id] && h("p", { class: "error", role: "alert" }, errors[id]),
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
    $("main").replaceChildren(...(page === "gear" ? renderGear() : renderLoot()).filter(Boolean));
    if (open) renderJob();
    for (const d of document.querySelectorAll("details")) d.open = opened.includes(d.dataset.key);
    if (document.querySelector(".scroll")) document.querySelector(".scroll").scrollLeft = left;
    const el = focus && document.querySelector(focus);
    if (el) el.focus({ preventScroll: true });
  }

  // ---- Tools ----
  $("toast-undo").addEventListener("click", () => {
    if (!previous) return;
    state = previous;
    previous = null;
    $("toast").hidden = true;
    save();
    render();
  });
  $("export-button").addEventListener("click", () => {
    const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(state, null, 1)], { type: "application/json" })), download: `greed-sheet-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  });
  $("import-button").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const next = C.normalize(JSON.parse(await file.text()));
      imports++;
      loading.clear();
      commit(next, "Imported.");
      loadMissing();
    } catch (err) { toast(err instanceof SyntaxError ? "This file cannot be read." : err.message, false); }
  });
  addEventListener("hashchange", () => { render(); scrollTo(0, 0); $("main").focus({ preventScroll: true }); });
  // Another tab changed the sheet: show the same thing here instead of overwriting it later.
  addEventListener("storage", (e) => { if (e.key === KEY && e.newValue) { try { state = C.normalize(JSON.parse(e.newValue)); previous = null; render(); } catch { /* keep what we have */ } } });

  let stored = null;
  try { stored = localStorage.getItem(KEY); } catch { storageWorks = false; }
  if (stored) try { state = C.normalize(JSON.parse(stored)); } catch { try { localStorage.setItem(`${KEY}-broken`, stored); } catch { /* nothing to do */ } }
  render();
  loadMissing();
})();
