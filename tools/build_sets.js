#!/usr/bin/env node
// Saves The Balance's best in slot sets for the current tier in web/sets.js. Sets of older tiers in that file are kept.
//
// The page loads live sheets from xivgear for the current tier and uses these when there is none. Once a new tier
// is out, the live sheets move on and this file is all the old tier has. So run it once more just before adding a tier:
//   node tools/build_sets.js
const fs = require("node:fs"), path = require("node:path");
const WEB = path.join(__dirname, "..", "web");
globalThis.window = {};
require(path.join(WEB, "data.js"));
globalThis.GREED_DATA = window.GREED_DATA;
delete globalThis.window;
const DATA = globalThis.GREED_DATA, Core = require(path.join(WEB, "core.js")).forTier(DATA, DATA.current);
const FILE = path.join(WEB, "sets.js");

// Jobs whose sets are only linked in their guide, not published as "current" on xivgear.
const GUIDES = { WHM: "healers/white-mage", SCH: "healers/scholar", AST: "healers/astrologian", SGE: "healers/sage", BLM: "casters/black-mage" };
const HEADERS = { "User-Agent": "greed-sheet-data/1.0" };

async function get(url) {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res;
}
const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const itemIds = (set) => Object.entries(set.items).map(([slot, x]) => `${slot}:${x.id}`).sort().join();

async function guide(job, page) {
  const html = await (await get(`https://www.thebalanceffxiv.com/jobs/${page}/best-in-slot/`)).text();
  const links = new Map();
  let heading = "";
  for (const m of html.matchAll(/<h[1-6][^>]*>(.*?)<\/h[1-6]>|(?:src|href)="?(https:\/\/xivgear\.app\/[^" >]+)/gs)) {
    if (m[1] !== undefined) { heading = plain(m[1]).replace(/:$/, ""); continue; }
    const url = new URL(m[2].replace(/&amp;/g, "&")), id = /(?:^|\|)sl\|([0-9a-f-]{36})$/i.exec(url.searchParams.get("page") || "");
    if (!id) continue;
    const link = links.get(id[1]) || { id: id[1], heading, only: new Set(), whole: false }, index = url.searchParams.get("onlySetIndex");
    if (index === null) link.whole = true; else link.only.add(+index);
    links.set(id[1], link);
  }

  const found = [];
  for (const link of links.values()) {
    const sheet = await (await get(`https://api.xivgear.app/shortlink/${link.id}`)).json(), single = !Array.isArray(sheet.sets);
    (single ? [sheet] : sheet.sets).forEach((set, i) => {
      if (set.isSeparator || !set.items || !Object.keys(set.items).length || !(link.whole || link.only.has(i))) return;
      const read = Core.readSheet({ job: sheet.job, name: "", items: set.items }, job).sets[0];
      // Prog and Ultimate sets use other gear. A finished set comes from this tier in every slot.
      if (!Core.GEAR.every((f) => read.gear[f] && read.gear[f] !== "other")) return;
      found.push({ ...read, name: plain(single ? link.heading : set.name), single, ids: itemIds(set), weaponId: set.items.Weapon && set.items.Weapon.id });
    });
  }
  // Guides often show one set of a linked sheet again on its own.
  const inSheets = new Set(found.filter((s) => !s.single).map((s) => s.ids));
  const sets = found.filter((s) => !s.single || !inSheets.has(s.ids));
  if (!sets.length) throw new Error(`${job}: no finished sets in the guide`);
  for (const s of sets) s.label = s.name;
  for (const s of sets) if (sets.some((x) => x !== s && x.name === s.name && x.weaponId !== s.weaponId)) {
    s.label = `${s.name}, ${s.weapon === "raid" ? "Savage weapon" : (await (await get(`https://v2.xivapi.com/api/sheet/Item/${s.weaponId}?fields=Name`)).json()).fields.Name}`;
  }
  const updated = /Last Updated:\s*([^<]{6,20})/i.exec(html);
  return { name: `The Balance's guide${updated ? `, ${updated[1].trim()}` : ""}`, sets: sets.map((s) => ({ name: s.label, weapon: s.weapon, gear: s.gear })) };
}

async function published(job) {
  const res = await fetch(`https://staticbis.xivgear.app/${job.toLowerCase()}/current.json`, { headers: HEADERS, signal: AbortSignal.timeout(30000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${job}: ${res.status}`);
  const sheet = Core.readSheet(await res.json(), job), sets = sheet.sets.filter(Core.usesTier);
  return sets.length ? { name: sheet.name, sets } : null;
}

(async () => {
  const all = {};
  if (fs.existsSync(FILE)) { const w = {}; new Function("window", fs.readFileSync(FILE, "utf8"))(w); Object.assign(all, w.GREED_SETS); }
  const out = {}, missing = [];
  await Promise.all(Object.keys(Core.D.jobs).map(async (job) => {
    const found = (await published(job)) || (GUIDES[job] && (await guide(job, GUIDES[job]).catch((e) => { console.error(e.message); return null; })));
    if (found) out[job] = found; else missing.push(job);
  }));
  // Never lose sets we already had because a page is down or changed.
  const before = all[DATA.current] || {};
  for (const job of missing) if (before[job]) { out[job] = before[job]; console.error(`${job}: nothing found, kept the saved sets`); } else console.error(`${job}: no sets yet`);
  all[DATA.current] = Object.fromEntries(Object.keys(Core.D.jobs).filter((j) => out[j]).map((j) => [j, out[j]]));
  fs.writeFileSync(FILE, `// Generated by tools/build_sets.js\nwindow.GREED_SETS = ${JSON.stringify(all)};\n`);
  for (const [job, s] of Object.entries(all[DATA.current])) console.log(`${DATA.current} ${job}: ${s.sets.length} sets from ${s.name}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
