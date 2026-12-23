(function () {
  "use strict";
  const D = window.GREED_DATA, C = window.Core, KEY = "greed-sheet";
  const $ = (id) => document.getElementById(id);
  const SOURCE_NAMES = { raid: "Raid", tome: "Tomes, upgraded", base: "Tomes, not upgraded", other: "Something else" };
  const fmt = (n) => n.toLocaleString("en-US");
  const plural = (n, one, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
  const jobName = (id) => D.jobs[id].name;

  let state = C.emptyState(), previous = null, toastTimer = 0, storageWorks = true;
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
    if (message) toast(message, true);
  }
  function toast(message, undo) {
    clearTimeout(toastTimer);
    $("toast-text").textContent = message;
    $("toast-undo").hidden = !undo;
    $("toast").hidden = false;
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 8000);
  }

  // ---- Routing: "#war" is a job page, anything else is the plan ----
  const route = () => { const id = location.hash.slice(1).toUpperCase(); return state.jobs.some((j) => j.id === id) ? id : ""; };

  // ---- xivgear ----
  async function loadSheet(id, link) {
    const url = link ? C.sheetUrl(link) : C.balanceUrl(id);
    if (!url) { errors[id] = "That is not a xivgear.app link to a gear sheet."; return render(); }
    delete errors[id];
    loading.add(id);
    render();
    try {
      const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(20000) });
      if (res.status === 404) throw new Error(link ? "xivgear does not know this link." : "The Balance has no current sheet on xivgear for this job. Paste a link from its guide instead.");
      if (!res.ok) throw new Error(`xivgear answered with error ${res.status}. Try again later.`);
      const sheet = C.readSheet(await res.json(), id);
      state = C.useSheet(state, id, sheet, link || "");
      if (previous) previous = C.useSheet(previous, id, sheet, link || ""); // Undo must not undo the download.
      delete drafts[id];
      save();
    } catch (e) {
      errors[id] = e instanceof TypeError || e.name === "TimeoutError" ? "Could not reach xivgear. Check your connection and try again." : e instanceof SyntaxError ? "xivgear returned something unexpected." : e.message;
    } finally {
      loading.delete(id);
      render();
    }
  }

  // Fetches The Balance's set for every active job that has nothing yet.
  function loadMissing() {
    for (const j of C.active(state)) if (!j.sets.length && !Object.keys(j.gear).length && !loading.has(j.id) && !errors[j.id]) loadSheet(j.id, "");
  }

  // ---- Sidebar ----
  let dragged = null;
  function renderSide() {
    const current = route();
    const left = C.plan(state).raid, anyOn = C.active(state).length > 0;
    $("plan-count").textContent = anyOn ? fmt(left) : "";
    $("plan-count").title = plural(left, "raid piece") + " missing";
    if (current) $("plan-tab").removeAttribute("aria-current"); else $("plan-tab").setAttribute("aria-current", "page");
    $("jobs").replaceChildren(...state.jobs.map((job, i) => {
      const { done, total, ready } = C.progress(state, job), name = jobName(job.id);
      const move = (to, dir) => { commit(C.moveJob(state, job.id, to)); const b = document.querySelector(`[data-move="${job.id}-${dir}"]`); if (b && !b.disabled) b.focus(); else document.querySelector(`#jobs a[href="#${job.id.toLowerCase()}"]`).focus(); };
      return h("li", {
        draggable: "true", class: job.on ? "job" : "job off",
        ondragstart: (e) => { dragged = job.id; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", name); e.currentTarget.classList.add("dragging"); },
        ondragend: () => { dragged = null; renderSide(); },
        ondragover: (e) => { if (dragged && dragged !== job.id) { e.preventDefault(); e.currentTarget.classList.add("over"); } },
        ondragleave: (e) => e.currentTarget.classList.remove("over"),
        ondrop: (e) => { e.preventDefault(); if (dragged) commit(C.moveJob(state, dragged, i)); },
      },
      h("a", { href: `#${job.id.toLowerCase()}`, class: "tab", "aria-current": current === job.id && "page", draggable: "false" },
        h("span", { class: "rank" }, i + 1), icon(job.id, 26), h("span", { class: "tab-name" }, name),
        h("span", { class: "tab-count" }, !job.on ? "" : loading.has(job.id) ? "…" : !ready ? "no set" : `${done}/${total}`)),
      h("span", { class: "movers" },
        h("button", { "data-move": `${job.id}-up`, "aria-label": `Move ${name} up`, disabled: i === 0, onclick: () => move(i - 1, "up") }, "↑"),
        h("button", { "data-move": `${job.id}-down`, "aria-label": `Move ${name} down`, disabled: i === state.jobs.length - 1, onclick: () => move(i + 1, "down") }, "↓")),
      h("input", { type: "checkbox", class: "switch", role: "switch", id: `on-${job.id}`, checked: job.on, "aria-label": `Gear ${name}`, title: job.on ? `Stop gearing ${name}` : `Gear ${name}`, onchange: (e) => { commit(C.setOn(state, job.id, e.target.checked)); $(`on-${job.id}`).focus(); loadMissing(); } }));
    }));
    $("all-button").textContent = anyOn ? "Turn all off" : "Turn all on";
  }

  // ---- Plan page ----
  const jobList = (need) => need.jobs.map(jobName).join(", ");
  const pieceName = (need) => D.names[need.key] || `${jobName(need.jobs[0])} weapon`;
  const slotName = (need) => C.SLOT[need.slot].name;

  function dropRow(drop) {
    const [next, ...later] = drop.list;
    if (!next) return h("li", { class: "drop pass" }, icon(drop.id, 36), h("div", { class: "drop-text" }, h("b", {}, drop.name), h("span", {}, "Pass")));
    const obtained = drop.material ? !!next.have : true;
    const label = drop.material ? `Mark ${jobName(next.jobs[0])} ${slotName(next)} as upgraded` : `Mark ${drop.name} for ${jobName(next.jobs[0])} as obtained`;
    return h("li", { class: "drop" }, icon(drop.id, 36),
      h("div", { class: "drop-text" },
        h("b", {}, drop.name, drop.list.length > 1 && h("span", { class: "times" }, ` ×${drop.list.length}`)),
        h("span", { class: "next", title: `${pieceName(next)}: ${jobList(next)}` }, jobIcon(next.jobs[0], 22), jobName(next.jobs[0]), drop.material && ` ${slotName(next).toLowerCase()}`),
        !obtained && h("span", { class: "hint" }, "Keep it until you buy the piece"),
        later.length > 0 && h("span", { class: "later" }, "then ", later.slice(0, 6).map((n) => jobIcon(n.jobs[0], 20)), later.length > 6 && ` +${later.length - 6}`)),
      obtained && h("button", { "aria-label": label, title: label, onclick: () => commit(C.gain(state, drop.material ? { ...next, material: drop.id } : next), `${jobName(next.jobs[0])}: ${drop.material ? `${slotName(next)} upgraded` : `${drop.name} obtained`}.`) }, "Got it"));
  }

  function wallet({ title, img, id, budget, unit, note, empty }) {
    const row = (n) => {
      const what = n.material ? `${D.materials[n.material].name.replace(/^\S+ /, "")} for ${slotName(n).toLowerCase()}` : slotName(n);
      const blocked = n.material && !n.have;
      return h("li", { class: n.afford && !blocked ? "buy can" : "buy" }, jobIcon(n.jobs[0], 28),
        h("span", { class: "buy-text", title: `${pieceName(n)}: ${jobList(n)}` }, h("b", {}, what), h("span", {}, jobName(n.jobs[0]), n.jobs.length > 1 && ` +${n.jobs.length - 1}`)),
        h("span", { class: "cost" }, fmt(n.cost)),
        n.afford && !blocked && h("button", { class: "primary", "aria-label": `Buy ${what} for ${jobName(n.jobs[0])}`, onclick: () => commit(C.spend(state, n, id), `${jobName(n.jobs[0])}: bought ${what.toLowerCase()} for ${fmt(n.cost)} ${unit}.`) }, "Buy"));
    };
    const shown = 5, rest = budget.list.slice(shown);
    return h("section", { class: "wallet" },
      h("header", {}, icon(img, 36), h("h3", {}, title),
        h("label", {}, h("span", {}, "You have"), h("input", { id: `held-${id}`, type: "number", min: "0", inputmode: "numeric", value: budget.held || "", placeholder: "0", "aria-label": `${title}: how many you have`, onchange: (e) => commit(C.setHeld(state, id, e.target.value)) }))),
      budget.list.length
        ? [h("p", { class: "hint" }, note), h("ol", {}, budget.list.slice(0, shown).map(row)),
          rest.length > 0 && h("details", { "data-key": `rest-${id}` }, h("summary", {}, `${rest.length} more`), h("ol", {}, rest.map(row)))]
        : h("p", { class: "hint" }, empty));
  }

  function renderPlan() {
    const p = C.plan(state), unset = C.active(state).filter((j) => !C.progress(state, j).ready && !loading.has(j.id));
    const jobsButton = () => h("button", { class: "to-jobs", onclick: () => document.querySelector(".priority").scrollIntoView() }, "Choose jobs");
    if (!C.active(state).length) return [
      h("div", { class: "heading" }, h("h2", {}, "What to greed"), jobsButton()),
      h("p", { class: "notice" }, "All jobs are off. Turn on the jobs you gear to see which drops to roll on and what to buy.")];
    const fresh = state.jobs.every((j) => j.on) && !Object.keys(state.have).length;
    const save4 = (b, unit) => b.short ? `${fmt(b.total)} in total. ${plural(b.short, unit)} short of the next buy.` : `${fmt(b.total)} in total. You can buy all of it.`;
    return [
      h("div", { class: "heading" }, h("h2", {}, "What to greed"), jobsButton(),
        h("p", { class: "facts" }, h("span", {}, D.tier.name), h("span", {}, p.raid ? `${plural(p.raid, "raid piece")} missing` : "No raid pieces missing"), h("span", {}, p.upgrades ? `${plural(p.upgrades, "upgrade")} missing` : "No upgrades missing"))),
      fresh && h("p", { class: "notice" }, "Every job is on. Turn off the ones you do not gear, drag the rest into your order of priority, then open each job and mark what you already have."),
      unset.length > 0 && h("p", { class: "notice" }, "No set yet for ", unset.map((j, i) => [i > 0 && ", ", h("a", { href: `#${j.id.toLowerCase()}` }, jobName(j.id))]), ". The Balance may not have a current one. Open the job to paste a link, or turn it off."),
      h("div", { class: "fights" }, p.fights.map((f) => h("section", { class: "fight" }, h("h3", {}, f.name), h("ul", {}, f.drops.map(dropRow))))),
      h("h2", { class: "section" }, "What to spend"),
      h("div", { class: "wallets" },
        wallet({ title: "Tomestones", img: "tomes", id: "tomes", budget: p.tomes, unit: "tomestones", empty: "Nothing left to buy.", note: p.tomes.weeks ? `${fmt(p.tomes.total)} in total. ${plural(p.tomes.weeks, "more week")} at ${D.tier.weekly} a week.` : `${fmt(p.tomes.total)} in total. You can buy all of it.` }),
        p.fights.map((f, i) => wallet({ title: `${f.name} books`, img: `book${i + 1}`, id: i, budget: f.books, unit: "books", empty: "Nothing left to buy.", note: save4(f.books, "book") })),
        wallet({ title: "Sacks of Nuts", img: "nuts", id: "nuts", budget: p.nuts, unit: "nuts", empty: "Nothing left to upgrade.", note: save4(p.nuts, "nut") }))];
  }

  // ---- Job page ----
  function renderJob(id) {
    const job = state.jobs.find((j) => j.id === id), name = jobName(id), busy = loading.has(id), { done, total, ready } = C.progress(state, job);
    const others = state.jobs.filter((j) => j.id !== id && D.jobs[j.id].left === D.jobs[id].left && Object.keys(j.gear).length);
    const wearers = (p) => C.active(state).filter((j) => j.id !== id && p.slot !== "Weapon" && p.key && C.pieces(state, j).some((q) => q.key === p.key));
    const outdated = job.set >= 0 && !C.usesTier(job.sets[job.set]);

    const status = (p) => {
      if (!p.key) return h("span", { class: "hint" }, p.source ? "Not tracked" : "Choose a source");
      const options = p.source === "tome" ? ["Missing", "Obtained", "Upgraded"] : ["Missing", "Obtained"];
      return h("div", { class: "segments", role: "group", "aria-label": `${C.SLOT[p.slot].name} progress` }, options.map((o, v) =>
        h("button", { "data-focus": `${p.field}-${v}`, "aria-pressed": String(p.have === v), onclick: () => commit(C.setHave(state, p.key, v)) }, o)));
    };
    const rows = C.pieces(state, job).map((p) => {
      const label = p.field === "Ring1" ? "Ring 1" : p.field === "Ring2" ? "Ring 2" : C.SLOT[p.slot].name, shared = wearers(p);
      const options = p.slot === "Weapon" ? [["raid", "Raid"], ["other", "Something else"]] : [...(p.source ? [] : [["", "Not set"]]), ...Object.entries(SOURCE_NAMES)];
      const select = h("select", { "data-focus": `${p.field}-source`, "aria-label": `${label} source`, onchange: (e) => commit(C.setSource(state, id, p.field, e.target.value)) }, options.map(([v, t]) => h("option", { value: v }, t)));
      select.value = p.source;
      return h("li", { class: p.done ? "piece done" : "piece" }, icon(p.slot, 40),
        h("div", { class: "piece-text" }, h("b", {}, label), h("span", {}, D.names[p.key] || (p.slot === "Weapon" ? (p.key ? "Savage weapon" : "Relic, Ultimate or other weapon") : "")),
          shared.length > 0 && h("span", { class: "shared" }, "Shared with ", shared.map((j) => jobIcon(j.id, 20)))),
        select, status(p));
    });

    const link = h("input", { type: "url", id: "link", placeholder: "https://xivgear.app/?page=…", autocomplete: "off", spellcheck: "false", value: drafts[id] ?? job.link, oninput: (e) => { drafts[id] = e.target.value; } });
    const picker = h("select", { id: "set", disabled: !job.sets.length, onchange: (e) => commit(C.useSet(state, id, +e.target.value)) },
      job.set < 0 && h("option", { value: "-1" }, job.sets.length ? "Custom" : "No sheet loaded"), job.sets.map((s, i) => h("option", { value: i }, s.name)));
    picker.value = String(job.set);
    return [
      h("div", { class: "heading job-heading" }, icon(id, 64), h("div", {}, h("h2", {}, name), h("p", { class: "facts" }, h("span", {}, ready ? `${done} of ${total} pieces done` : "No set yet"), !job.on && h("span", {}, "Turned off, so it is not in your plan")))),
      h("section", { class: "source", "aria-busy": String(busy) },
        h("div", { class: "field" }, h("label", { for: "set" }, job.sheet ? `Set from “${job.sheet}”` : "Set"), picker),
        h("form", { class: "field grow", novalidate: true, onsubmit: (e) => { e.preventDefault(); if (link.value.trim()) loadSheet(id, link.value.trim()); } },
          h("label", { for: "link" }, "xivgear link"), h("div", { class: "row" }, link, h("button", { disabled: busy }, "Load link"))),
        h("div", { class: "field" }, h("span", { class: "label" }, "The Balance"), h("button", { disabled: busy, onclick: () => loadSheet(id, "") }, busy ? "Loading…" : job.sets.length && !job.link ? "Reload current set" : "Load current set")),
        others.length > 0 && h("div", { class: "field" }, h("label", { for: "copy" }, "Copy gear from"),
          h("select", { id: "copy", onchange: (e) => commit(C.copyGear(state, id, e.target.value), `${name} now uses the same gear as ${jobName(e.target.value)}.`) }, h("option", { value: "" }, "Choose a job"), others.map((j) => h("option", { value: j.id }, jobName(j.id)))))),
      errors[id] && h("p", { class: "error", role: "alert" }, errors[id]),
      outdated && h("p", { class: "error" }, `Nothing in this set comes from ${D.tier.name}. It is probably from an older tier.`),
      h("ul", { class: "pieces" }, rows)];
  }

  function render() {
    const id = route(), active = document.activeElement;
    const focus = active && active.dataset.focus ? `[data-focus="${active.dataset.focus}"]` : active && active.id && $("main").contains(active) ? `#${active.id}` : "";
    const open = [...document.querySelectorAll("details[open]")].map((d) => d.dataset.key);
    renderSide();
    $("main").replaceChildren(...(id ? renderJob(id) : renderPlan()).flat().filter(Boolean));
    for (const d of document.querySelectorAll("details")) d.open = open.includes(d.dataset.key);
    document.title = id ? `${jobName(id)} · Greed Sheet` : "Greed Sheet";
    const el = focus && $("main").querySelector(focus);
    if (el) el.focus({ preventScroll: true });
  }

  // ---- Tools ----
  $("plan-tab").addEventListener("click", () => { location.hash = ""; });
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
    try { commit(C.normalize(JSON.parse(await file.text())), "Imported."); } catch (err) { toast(err instanceof SyntaxError ? "This file cannot be read." : err.message, false); }
  });
  $("all-button").addEventListener("click", () => {
    const on = !C.active(state).length;
    commit(C.setAllOn(state, on), on ? "All jobs are on." : "All jobs are off. Turn on the ones you gear.");
    loadMissing();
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
