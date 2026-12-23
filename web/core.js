// All rules live here, without any DOM, so they can be tested with Node.
(function (root) {
  "use strict";
  const FORMAT = "greed-sheet";
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  // The rules for one tier. A state holds the jobs and progress of that tier only.
  function forTier(data, tierId) {
    const tier = data.tiers[tierId];
    const D = { ...tier, jobs: Object.fromEntries(tier.jobs.map((id) => [id, data.jobs[id]])), priority: data.priority.filter((id) => tier.jobs.includes(id)) };
    const SOURCES = ["raid", "tome", "base", "other"];
    const GEAR = D.slots.flatMap((s) => (s.id === "Weapon" ? [] : s.id === "Ring" ? ["Ring1", "Ring2"] : [s.id]));
    const SLOT = Object.fromEntries(D.slots.map((s) => [s.id, s]));
    const XIVGEAR_SLOTS = { Head: "Head", Body: "Body", Hand: "Hand", Legs: "Legs", Feet: "Feet", Ears: "Ears", Neck: "Neck", Wrist: "Wrist", RingLeft: "Ring1", RingRight: "Ring2" };
    const RIGHT_SIDE = new Set(["Ears", "Neck", "Wrist", "Ring"]);

    const slotOf = (field) => (field.startsWith("Ring") ? "Ring" : field);
    const count = (n) => (Number.isFinite(+n) && +n > 0 ? Math.min(Math.floor(+n), 999999) : 0);
    const text = (x, max) => (typeof x === "string" ? x.slice(0, max) : "");

    // jobs holds every job in priority order; only those that are on count. have maps a piece to 1 (obtained) or 2 (obtained and upgraded).
    const emptyState = () => ({ format: FORMAT, version: 1, tier: D.tier.id, jobs: D.priority.map(newJob), have: {}, books: D.fights.map(() => 0), tomes: 0, nuts: 0 });
    const newJob = (id) => ({ id, on: true, link: "", sheet: "", sets: [], set: -1, weapon: "raid", gear: {} });

    function cleanGear(gear) {
      const out = {};
      for (const f of GEAR) if (gear && SOURCES.includes(gear[f])) out[f] = gear[f];
      return out;
    }
    const cleanWeapon = (w) => (w === "other" ? "other" : "raid");

    // Accepts anything (old saves, edited files) and returns a valid state, or throws if it is not one of ours.
    function normalize(raw) {
      if (!raw || typeof raw !== "object" || raw.format !== FORMAT || !Array.isArray(raw.jobs)) throw new Error("This is not a Greed Sheet file.");
      const s = { ...emptyState(), jobs: [] }, sameTier = raw.tier === D.tier.id, seen = new Set();
      for (const j of raw.jobs) {
        if (!j || typeof j.id !== "string" || !own(D.jobs, j.id) || seen.has(j.id)) continue;
        seen.add(j.id);
        const job = newJob(j.id);
        job.on = j.on !== false;
        if (sameTier) {
          job.link = text(j.link, 300);
          job.sheet = text(j.sheet, 200);
          job.weapon = cleanWeapon(j.weapon);
          job.gear = cleanGear(j.gear);
          if (Array.isArray(j.sets)) job.sets = j.sets.slice(0, 100).filter((x) => x && typeof x === "object").map((x) => ({ name: text(x.name, 200), weapon: cleanWeapon(x.weapon), gear: cleanGear(x.gear) }));
          job.set = Number.isInteger(j.set) && j.set >= 0 && j.set < job.sets.length ? j.set : -1;
        }
        s.jobs.push(job);
      }
      for (const id of D.priority) if (!seen.has(id)) s.jobs.push(newJob(id));
      if (!sameTier) return s;
      for (const [k, v] of Object.entries(raw.have || {})) {
        const weapon = /^([A-Z]{3})\/Weapon\/raid$/.exec(k);
        if (!own(D.names, k) && !(weapon && own(D.jobs, weapon[1]))) continue;
        if (v === 1 || (v === 2 && k.endsWith("/tome"))) s.have[k] = v;
      }
      s.books = s.books.map((_, i) => count((raw.books || [])[i]));
      s.tomes = count(raw.tomes);
      s.nuts = count(raw.nuts);
      return s;
    }

    // ---- xivgear ----

    // Both addresses are on our own server, which keeps a shared copy so xivgear is asked as little as possible.
    const balanceUrl = (job) => `xivgear/bis/${job.toLowerCase()}/current.json`;

    // Turns a xivgear.app link into the address of our copy of its data, or null.
    function sheetUrl(link) {
      let url;
      try { url = new URL(/^https?:\/\//i.test(link.trim()) ? link.trim() : `https://${link.trim()}`); } catch { return null; }
      if (!/^(www\.)?xivgear\.app$/i.test(url.hostname)) return null;
      // Older links look like xivgear.app/#/bis/war/current.
      let parts = url.searchParams.has("page") ? url.searchParams.get("page").split("|") : url.hash.replace(/^#\//, "").split("/");
      if (parts[0] === "embed") parts = parts.slice(1);
      const [kind, ...rest] = parts;
      if (kind === "sl" && /^[0-9a-f-]{36}$/i.test(rest[0] || "")) return `xivgear/sl/${rest[0].toLowerCase()}`;
      if (kind === "bis" && rest.length > 1 && rest.every((p) => /^[\w.+-]+$/.test(p) && !/^\.+$/.test(p))) return `xivgear/bis/${rest.map(encodeURIComponent).join("/")}.json`;
      return null;
    }

    // Reads a xivgear sheet (or a single exported set) and works out where each piece comes from.
    function readSheet(json, job) {
      if (!json || typeof json !== "object") throw new Error("xivgear returned something unexpected.");
      const list = Array.isArray(json.sets) ? json.sets : json.items ? [json] : null;
      if (!list) throw new Error("There are no gear sets in this link.");
      if (json.job && json.job !== job && !json.isMultiJob) throw new Error(`This link is for ${own(D.jobs, json.job) ? D.jobs[json.job].name : json.job}, not ${D.jobs[job].name}.`);
      const sets = [];
      for (const s of list) {
        if (!s || s.isSeparator || !s.items || (json.isMultiJob && s.job && s.job !== job)) continue;
        const gear = {};
        for (const [from, to] of Object.entries(XIVGEAR_SLOTS)) {
          const id = s.items[from] && s.items[from].id;
          if (id == null) continue;
          const key = own(D.gear, id) ? D.gear[id].split("/") : null;
          gear[to] = key && key[1] === slotOf(to) ? key[2] : "other";
        }
        if (!Object.keys(gear).length) continue;
        const weapon = s.items.Weapon && s.items.Weapon.id;
        sets.push({ name: text(s.name, 200) || "Unnamed set", weapon: weapon != null && own(D.gear, weapon) ? "raid" : "other", gear });
      }
      if (!sets.length) throw new Error("There are no gear sets in this link.");
      return { name: text(json.name, 200) || "Unnamed sheet", sets };
    }

    const usesTier = (set) => Object.values(set.gear).some((x) => x !== "other");

    // This page is about Savage loot, so prefer the set built around the Savage weapon.
    function defaultSet(sets) {
      const best = sets.findIndex((s) => s.weapon === "raid" && usesTier(s));
      return best >= 0 ? best : Math.max(0, sets.findIndex(usesTier));
    }

    function editJob(state, id, change) {
      const s = copy(state), job = s.jobs.find((j) => j.id === id);
      if (job) change(job, s);
      return s;
    }
    const useSet = (state, id, index) => editJob(state, id, (j) => {
      if (!j.sets[index]) return;
      j.set = index;
      j.gear = copy(j.sets[index].gear);
      j.weapon = j.sets[index].weapon;
    });
    const useSheet = (state, id, sheet, link) => useSet(editJob(state, id, (j) => Object.assign(j, { link, sheet: sheet.name, sets: sheet.sets })), id, defaultSet(sheet.sets));
    const setSource = (state, id, field, source) => editJob(state, id, (j) => {
      if (field === "Weapon") j.weapon = cleanWeapon(source);
      else { j.gear[field] = source; j.set = -1; }
    });
    const copyGear = (state, id, from) => editJob(state, id, (j, s) => {
      const other = s.jobs.find((x) => x.id === from);
      if (other) { j.gear = copy(other.gear); j.set = -1; }
    });
    const setOn = (state, id, on) => editJob(state, id, (j) => { j.on = on; });
    function setAllOn(state, on) {
      const s = copy(state);
      for (const j of s.jobs) j.on = on;
      return s;
    }
    function moveJob(state, id, to) {
      const s = copy(state), from = s.jobs.findIndex((j) => j.id === id);
      if (from < 0) return s;
      const [job] = s.jobs.splice(from, 1);
      s.jobs.splice(Math.max(0, Math.min(to, s.jobs.length)), 0, job);
      return s;
    }

    // ---- Pieces and needs ----

    const keyOf = (job, slot, source) => (slot === "Weapon" ? `${job}/Weapon/raid` : `${RIGHT_SIDE.has(slot) ? D.jobs[job].right : D.jobs[job].left}/${slot}/${source}`);
    const goal = (source) => (source === "tome" ? 2 : 1);

    const active = (state) => state.jobs.filter((j) => j.on);

    // Every slot of a job with its source and progress. key is null when there is nothing to collect.
    function pieces(state, job) {
      const row = (field, source) => {
        const slot = slotOf(field), key = !source || source === "other" ? null : keyOf(job.id, slot, source);
        const have = key ? state.have[key] || 0 : 0;
        return { field, slot, source: source || "", key, have, done: !!key && have >= goal(source) };
      };
      return [row("Weapon", job.weapon), ...GEAR.map((f) => row(f, job.gear[f]))];
    }

    function progress(state, job) {
      const all = pieces(state, job).filter((p) => p.key);
      return { done: all.filter((p) => p.done).length, total: all.length, ready: Object.keys(job.gear).length > 0 };
    }

    // Everything still missing, best first. A piece worn by several jobs appears once, for the highest of them.
    function needs(state) {
      const map = new Map();
      for (const job of active(state)) for (const p of pieces(state, job)) {
        if (!p.key || p.done) continue;
        if (map.has(p.key)) { const n = map.get(p.key); if (!n.jobs.includes(job.id)) n.jobs.push(job.id); }
        else map.set(p.key, { key: p.key, slot: p.slot, source: p.source, have: p.have, jobs: [job.id] });
      }
      return [...map.values()];
    }

    // Marks how far the money goes. It stops at the first thing it cannot pay, because that is what to save for.
    function budget(rows, held) {
      let left = held, open = true;
      const list = rows.map((r) => {
        open = open && r.cost <= left;
        if (open) left -= r.cost;
        return { ...r, afford: open };
      });
      const total = rows.reduce((sum, r) => sum + r.cost, 0);
      return { list, held, total, missing: Math.max(0, total - held), short: list.some((r) => !r.afford) ? list.find((r) => !r.afford).cost - left : 0 };
    }

    function plan(state) {
      const all = needs(state), rank = Object.fromEntries(state.jobs.map((j, i) => [j.id, i]));
      const raid = all.filter((n) => n.source === "raid");
      const buy = all.filter((n) => n.source !== "raid" && !n.have);
      // Pieces you already own can use a material today, so they come first.
      const upgrades = all.filter((n) => n.source === "tome").sort((a, b) => b.have - a.have);
      const forMaterial = (m) => upgrades.filter((n) => SLOT[n.slot].material === m);
      const byRank = (a, b) => (a.later - b.later) || rank[a.jobs[0]] - rank[b.jobs[0]];
      const upgradeRow = (cost) => (n) => ({ ...n, material: SLOT[n.slot].material, later: n.have ? 0 : 1, cost });

      const fights = D.fights.map((f, i) => {
        const drops = D.slots.filter((s) => s.fight === i).map((s) => ({ id: s.id, name: s.name, list: raid.filter((n) => n.slot === s.id) }));
        for (const [id, m] of Object.entries(D.materials)) if (m.fight === i) drops.push({ id, name: m.short, icon: m.icon, material: true, list: forMaterial(id) });
        const rows = raid.filter((n) => SLOT[n.slot].fight === i).map((n) => ({ ...n, later: 0, cost: SLOT[n.slot].book }));
        for (const [id, m] of Object.entries(D.materials)) if (m.fight === i) rows.push(...forMaterial(id).map(upgradeRow(m.book)));
        return { ...f, drops, books: budget(rows.sort(byRank), state.books[i]) };
      });
      const tomes = budget(buy.map((n) => ({ ...n, cost: SLOT[n.slot].tomes })), state.tomes);
      tomes.weeks = Math.ceil(tomes.missing / D.tier.weekly);
      const nuts = budget(Object.entries(D.materials).flatMap(([id, m]) => forMaterial(id).map(upgradeRow(m.nuts))).sort(byRank), state.nuts);
      return { fights, tomes, nuts, raid: raid.length, upgrades: upgrades.length };
    }

    // Records one step for a need: obtaining the piece, or upgrading it when it has a material.
    function gain(state, need) {
      const s = copy(state);
      s.have[need.key] = need.material ? 2 : Math.max(1, s.have[need.key] || 0);
      return s;
    }
    // wallet is "tomes", "nuts" or the index of a book.
    function spend(state, need, wallet) {
      const s = gain(state, need);
      if (typeof wallet === "number") s.books[wallet] = Math.max(0, s.books[wallet] - need.cost);
      else s[wallet] = Math.max(0, s[wallet] - need.cost);
      return s;
    }
    function setHave(state, key, value) {
      const s = copy(state);
      if (value) s.have[key] = value; else delete s.have[key];
      return s;
    }
    function setHeld(state, wallet, value) {
      const s = copy(state);
      if (typeof wallet === "number") s.books[wallet] = count(value); else s[wallet] = count(value);
      return s;
    }

    return { D, GEAR, SLOT, SOURCES, emptyState, normalize, balanceUrl, sheetUrl, readSheet, usesTier, defaultSet, useSheet, useSet, setSource, copyGear, setOn, setAllOn, moveJob, active, slotOf, keyOf, goal, pieces, progress, needs, plan, gain, spend, setHave, setHeld };
  }

  // ---- Everything a visitor has: one job order for all tiers, and separate gear and progress for each ----
  function createStore(data) {
    const cores = Object.fromEntries(Object.keys(data.tiers).map((id) => [id, forTier(data, id)]));
    const isObject = (x) => !!x && typeof x === "object" && !Array.isArray(x);
    const empty = () => ({ format: FORMAT, version: 2, tier: data.current, latest: data.current, jobs: data.priority.map((id) => ({ id, on: true })), tiers: {} });

    // Accepts any save of ours, also from before there were several tiers, or throws.
    function read(raw) {
      if (!isObject(raw) || raw.format !== FORMAT || !Array.isArray(raw.jobs)) throw new Error("This is not a Greed Sheet file.");
      if (raw.version > 2) throw new Error("This file comes from a newer version of Greed Sheet. Reload the page and try again.");
      const store = { ...empty(), jobs: [] }, seen = new Set(), old = raw.version !== 2;
      for (const j of raw.jobs) {
        if (!isObject(j) || typeof j.id !== "string" || !own(data.jobs, j.id) || seen.has(j.id)) continue;
        seen.add(j.id);
        store.jobs.push({ id: j.id, on: j.on !== false });
      }
      // Jobs the save does not know yet start off for people who made a choice.
      const chose = store.jobs.some((j) => !j.on);
      for (const id of data.priority) if (!seen.has(id)) store.jobs.push({ id, on: !chose });
      const tiers = old ? { [raw.tier]: raw } : isObject(raw.tiers) ? raw.tiers : {};
      for (const id of Object.keys(cores)) if (own(tiers, id) && isObject(tiers[id])) store.tiers[id] = cores[id].normalize({ ...tiers[id], format: FORMAT, tier: id });
      // Someone who was here before this tier came out moves to it once. After that their own choice counts.
      const latest = old ? raw.tier : raw.latest;
      store.tier = latest === data.current && own(cores, raw.tier) ? raw.tier : data.current;
      return store;
    }

    // The state of the tier on screen, in the shared job order.
    function open(store) {
      const core = cores[store.tier], state = store.tiers[store.tier] ? copy(store.tiers[store.tier]) : core.emptyState();
      const byId = Object.fromEntries(state.jobs.map((j) => [j.id, j]));
      state.jobs = store.jobs.filter((j) => own(byId, j.id)).map((j) => ({ ...byId[j.id], on: j.on }));
      return state;
    }

    // Puts a changed state back. Jobs that do not exist in its tier keep their place.
    function put(store, state) {
      const order = state.jobs.map((j) => ({ id: j.id, on: j.on })), here = new Set(order.map((j) => j.id));
      return { ...store, jobs: store.jobs.map((j) => (here.has(j.id) ? order.shift() : j)), tiers: { ...store.tiers, [state.tier]: state } };
    }
    return { cores, empty, read, open, put, show: (store, id) => ({ ...store, tier: own(cores, id) ? id : store.tier }) };
  }

  const Core = { forTier, createStore };
  if (typeof module !== "undefined" && module.exports) module.exports = Core; else root.Core = Core;
})(typeof window !== "undefined" ? window : globalThis);
