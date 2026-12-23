// Run with: node --test tests/*.test.js
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
globalThis.window = {};
require("../web/data.js");
require("../web/sets.js");
const ALL_SETS = window.GREED_SETS, SETS = ALL_SETS["7.4"];
globalThis.GREED_DATA = window.GREED_DATA;
delete globalThis.window;
const Rules = require("../web/core.js"), DATA = globalThis.GREED_DATA, TIER = "7.4", Core = Rules.forTier(DATA, TIER);
const fixture = (id) => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", `${id.toLowerCase()}.json`)));
// A state where only these jobs are on, in this order.
const only = (...ids) => ids.reduceRight((s, id) => Core.setOn(Core.moveJob(s, id, 0), id, true), Core.setAllOn(Core.emptyState(), false));
const load = (s, id) => Core.useSheet(s, id, Core.readSheet(fixture(id), id), "");
const job = (s, id) => s.jobs.find((j) => j.id === id);
// Same column order as the spreadsheet.
const ORDER = ["Head", "Body", "Hand", "Legs", "Feet", "Ears", "Neck", "Wrist", "Ring1", "Ring2"];
const letters = (gear) => ORDER.map((f) => ({ raid: "R", tome: "T", base: "t", other: "?" })[gear[f]]).join("");
const same = (gear, want) => letters(gear).slice(0, 8) === want.slice(0, 8) && [...letters(gear).slice(8)].sort().join() === [...want.slice(8)].sort().join();

// The gear sources the spreadsheet had typed in by hand in December 2026.
const SHEET = { WAR: "RTRRTRTTTR", SGE: "RTTRRTRTTt", NIN: "RTTRTRRTTR", VPR: "RTTRTRRTTR", DNC: "TRRTTTRTTR", SMN: "RRRTTRTTTR", PCT: "RRRTTRTTTR" };
// Same jobs, priority and progress as that spreadsheet.
function sheet() {
  const ids = ["NIN", "VPR", "DNC", "SMN", "SGE", "PCT", "WHM", "WAR"];
  let s = only(...ids);
  for (const id of ids) s = load(s, id);
  s = Core.copyGear(s, "WHM", "SGE");
  for (const j of Core.active(s)) for (const p of Core.pieces(s, j)) {
    const missing = p.slot === "Weapon" ? ["SMN", "WHM", "WAR"].includes(j.id) : j.id === "WAR" && ["Head", "Hand", "Legs"].includes(p.slot);
    if (!missing) s.have[p.key] = Core.goal(p.source);
  }
  return s;
}

for (const [id, want] of Object.entries(SHEET)) test(`${id}: gear sources match the spreadsheet`, () => {
  const s = load(only(id), id);
  assert.ok(same(job(s, id).gear, want), `${letters(job(s, id).gear)} is not ${want}`);
  assert.equal(job(s, id).weapon, "raid");
});

test("the plan matches the spreadsheet", () => {
  const p = Core.plan(sheet());
  assert.deepEqual(p.fights.map((f) => f.drops.filter((d) => !d.material).reduce((n, d) => n + d.list.length, 0)), [0, 2, 1, 3]);
  const next = Object.fromEntries(p.fights.flatMap((f) => f.drops).map((d) => [d.id, d.list[0] ? d.list[0].jobs[0] : "-"]));
  assert.deepEqual(next, { Weapon: "SMN", Body: "-", Legs: "WAR", Head: "WAR", Hand: "WAR", Feet: "-", Ears: "-", Neck: "-", Wrist: "-", Ring: "-", glaze: "-", twine: "-" });
  assert.equal(p.tomes.total, 0);
  assert.equal(p.tomes.weeks, 0);
  assert.equal(p.nuts.total, 0);
});

test("tome, book and hunt prices add up", () => {
  const p = Core.plan(load(only("WAR"), "WAR"));
  // Chest, boots, necklace, bracelet and ring from tomes.
  assert.equal(p.tomes.total, 825 + 495 + 3 * 375);
  assert.equal(p.tomes.weeks, Math.ceil(2445 / 450));
  assert.equal(p.nuts.total, 2 * 3000 + 3 * 2000);
  // Earring and ring; head and gloves plus three glazes; legs plus two twines; weapon.
  assert.deepEqual(p.fights.map((f) => f.books.total), [6, 8 + 9, 6 + 8, 8]);
});

test("accessories are shared across armour types, armour is not", () => {
  let s = load(load(only("NIN", "DNC"), "NIN"), "DNC");
  s = Core.setHave(s, "Aiming/Neck/raid", 1);
  const has = (id, slot) => Core.pieces(s, job(s, id)).find((p) => p.slot === slot).done;
  assert.ok(has("NIN", "Neck") && has("DNC", "Neck"));
  s = Core.setHave(s, "Aiming/Hand/raid", 1);
  assert.ok(has("DNC", "Hand") && !has("NIN", "Hand"));
  const ring = Core.needs(s).find((n) => n.key === "Aiming/Ring/raid");
  assert.deepEqual(ring.jobs, ["NIN", "DNC"]);
});

test("priority decides who is next", () => {
  let s = load(load(only("WAR", "SMN"), "WAR"), "SMN");
  const weapon = () => Core.plan(s).fights[3].drops[0].list.map((n) => n.jobs[0]);
  assert.deepEqual(weapon(), ["WAR", "SMN"]);
  s = Core.moveJob(s, "SMN", 0);
  assert.deepEqual(weapon(), ["SMN", "WAR"]);
});

test("a second tome ring that stays unupgraded needs tomes but no glaze", () => {
  const s = load(only("SGE"), "SGE");
  const rings = Core.pieces(s, s.jobs[0]).filter((p) => p.slot === "Ring");
  assert.deepEqual(rings.map((p) => p.source).sort(), ["base", "tome"]);
  const p = Core.plan(s);
  assert.equal(p.tomes.list.filter((n) => n.slot === "Ring").length, 2);
  assert.equal(p.nuts.list.filter((n) => n.slot === "Ring").length, 1);
  assert.equal(Core.pieces(Core.setHave(s, "Healing/Ring/base", 1), s.jobs[0]).find((x) => x.source === "base").done, true);
});

test("the budget stops at the first thing it cannot pay", () => {
  let s = Core.setHeld(load(only("WAR"), "WAR"), "tomes", 1000);
  const { list, short } = Core.plan(s).tomes;
  assert.deepEqual(list.map((n) => [n.slot, n.afford]).slice(0, 3), [["Body", true], ["Feet", false], ["Neck", false]]);
  assert.equal(short, 495 - 175);
  s = Core.spend(s, list[0], "tomes");
  assert.equal(s.tomes, 175);
  assert.equal(s.have["Fending/Body/tome"], 1);
});

test("materials go to pieces you already own first", () => {
  let s = Core.setHave(load(only("WAR"), "WAR"), "Fending/Feet/tome", 1);
  const twine = () => Core.plan(s).fights[2].drops.find((d) => d.id === "twine").list;
  assert.deepEqual(twine().map((n) => [n.slot, n.have]), [["Feet", 1], ["Body", 0]]);
  s = Core.setHeld(s, "nuts", 3500);
  const row = Core.plan(s).nuts.list[0];
  assert.ok(row.afford && row.slot === "Feet");
  s = Core.spend(s, row, "nuts");
  assert.equal(s.nuts, 500);
  assert.equal(s.have["Fending/Feet/tome"], 2);
  assert.equal(twine().length, 1);
});

test("links are recognised and everything else is refused", () => {
  const id = "d49924f7-11b8-4901-b088-92565ca3c298";
  assert.equal(Core.sheetUrl(`https://xivgear.app/?page=sl%7C${id}`), `xivgear/sl/${id}`);
  assert.equal(Core.sheetUrl(`xivgear.app/?page=embed|sl|${id}`), `xivgear/sl/${id}`);
  assert.equal(Core.sheetUrl("https://xivgear.app/?page=bis%7Cwar%7Ccurrent"), Core.balanceUrl("WAR"));
  assert.equal(Core.sheetUrl("https://xivgear.app/?page=bis|war|ultimate|dmu"), "xivgear/bis/war/ultimate/dmu.json");
  assert.equal(Core.sheetUrl("https://xivgear.app/#/bis/war/ultimate/fru"), "xivgear/bis/war/ultimate/fru.json");
  assert.equal(Core.sheetUrl(`https://xivgear.app/#/sl/${id}`), `xivgear/sl/${id}`);
  for (const bad of ["", "https://xivgear.app/", "https://xivgear.app/#/bis/../x", "hello", "https://etro.gg/gearset/1", "https://xivgear.app.evil.com/?page=bis|war|current", "https://xivgear.app/?page=bis|..|x", "https://xivgear.app/?page=sl|nope", "javascript:alert(1)"]) assert.equal(Core.sheetUrl(bad), null, bad);
});

test("sheets for another job, or without sets, are refused", () => {
  assert.throws(() => Core.readSheet(fixture("WAR"), "PLD"), /for Warrior, not Paladin/);
  assert.throws(() => Core.readSheet({ sets: [{ name: "x", isSeparator: true, items: {} }] }, "WAR"), /no gear sets/);
  assert.throws(() => Core.readSheet(null, "WAR"));
});

test("gear from outside this tier is not something to farm", () => {
  const sheet = Core.readSheet({ job: "WAR", name: "Old", items: { Head: { id: 5 }, Body: { id: 49604 }, Weapon: { id: 51002 } } }, "WAR");
  assert.deepEqual(sheet.sets[0].gear, { Head: "other", Body: "tome" });
  assert.equal(sheet.sets[0].weapon, "other");
});

test("saves survive a round trip and bad input is cleaned", () => {
  const s = sheet();
  assert.deepEqual(Core.normalize(JSON.parse(JSON.stringify(s))), s);
  assert.throws(() => Core.normalize({ format: "relic-tracker", jobs: [] }));
  const dirty = Core.normalize({ format: "greed-sheet", tier: TIER, jobs: [{ id: "WAR", gear: { Head: "bogus", Body: "tome" } }, { id: "WAR" }, { id: "__proto__" }, null],
    have: { "Fending/Head/raid": 2, "Fending/Body/tome": 2, "x/y/z": 1, "ZZZ/Weapon/raid": 1, "WAR/Weapon/raid": 1 }, books: [-1, "3", null], tomes: "x" });
  assert.deepEqual(dirty.jobs.slice(0, 1).map((j) => [j.id, j.gear]), [["WAR", { Body: "tome" }]]);
  assert.equal(dirty.jobs.length, 21);
  assert.deepEqual(dirty.have, { "Fending/Body/tome": 2, "WAR/Weapon/raid": 1 });
  assert.deepEqual([dirty.books, dirty.tomes], [[0, 3, 0, 0], 0]);
});

test("a new tier keeps jobs and priority and drops old gear", () => {
  const s = Core.normalize({ ...sheet(), tier: "7.2" });
  assert.deepEqual(s.jobs.map((j) => j.id), sheet().jobs.map((j) => j.id));
  assert.deepEqual([s.have, s.jobs[0].gear, s.tier], [{}, {}, TIER]);
});

test("every job starts on, and turning one off removes it from the plan only", () => {
  let s = Core.emptyState();
  assert.deepEqual([s.jobs.length, Core.active(s).length], [21, 21]);
  s = Core.setHave(load(load(only("NIN", "DNC"), "NIN"), "DNC"), "Aiming/Neck/raid", 1);
  const off = Core.setOn(s, "NIN", false);
  assert.ok(Core.needs(s).some((n) => n.jobs.includes("NIN")));
  assert.ok(!Core.needs(off).some((n) => n.jobs.includes("NIN")));
  assert.deepEqual(off.have, s.have);
  assert.deepEqual(Core.setOn(off, "NIN", true), s);
  assert.deepEqual(Core.normalize(JSON.parse(JSON.stringify(off))), off);
  assert.equal(Core.plan(Core.setAllOn(s, false)).raid, 0);
});

test("sets that come with the page are complete and from this tier", () => {
  assert.deepEqual(Object.keys(SETS).sort(), Object.keys(Core.D.jobs).sort());
  for (const [id, sheet] of Object.entries(SETS)) {
    assert.ok(sheet.sets.some((s) => s.weapon === "raid"), id);
    for (const s of sheet.sets) assert.ok(s.name && Core.usesTier(s), `${id}: ${s.name}`);
    const j = job(Core.useSheet(only(id), id, sheet, ""), id);
    assert.equal(j.weapon, "raid");
  }
  // The spreadsheet's Sage gear is the guide's first choice.
  assert.ok(same(SETS.SGE.sets[Core.defaultSet(SETS.SGE.sets)].gear, SHEET.SGE));
});

// ---- Several tiers. "9.9" is a made-up later tier with one job that did not exist before. ----
function later() {
  const d = JSON.parse(JSON.stringify(DATA)), t = JSON.parse(JSON.stringify(d.tiers[TIER]));
  t.tier = { id: "9.9", name: "Later (Savage)", weekly: 450 };
  t.gear = Object.fromEntries(Object.entries(t.gear).map(([id, k]) => [+id + 1e6, k]));
  t.jobs = [...t.jobs, "NEW"];
  d.jobs.NEW = { name: "New Job", left: "Casting", right: "Casting" };
  d.priority = ["NEW", ...d.priority];
  d.tiers["9.9"] = t;
  d.current = "9.9";
  return Rules.createStore(d);
}
const now = () => Rules.createStore(DATA);

test("every tier has data and sets, and the current one is a known tier", () => {
  assert.ok(DATA.tiers[DATA.current]);
  for (const [id, t] of Object.entries(DATA.tiers)) {
    assert.equal(t.tier.id, id);
    assert.ok(id === DATA.current || t.jobs.every((j) => ALL_SETS[id][j]), `${id} is no longer current, so it needs saved sets for every job`);
  }
});

test("saves from before there were tiers keep everything", () => {
  const S = now(), old = sheet(), store = S.read(JSON.parse(JSON.stringify(old)));
  assert.equal(store.version, 2);
  assert.deepEqual(S.open(store), old);
  assert.deepEqual(S.open(S.read(JSON.parse(JSON.stringify(S.put(store, old))))), old);
});

test("a new tier opens once for returning visitors, with their jobs and the old tier intact", () => {
  const S = later();
  for (const save of [sheet(), now().put(now().read(sheet()), sheet())]) {
    let store = S.read(JSON.parse(JSON.stringify(save)));
    assert.equal(store.tier, "9.9");
    const fresh = S.open(store);
    assert.deepEqual(fresh.have, {});
    assert.deepEqual(fresh.jobs.filter((j) => j.on).map((j) => j.id), ["NIN", "VPR", "DNC", "SMN", "SGE", "PCT", "WHM", "WAR"]);
    assert.equal(fresh.jobs.find((j) => j.id === "NEW").on, false); // They chose their jobs, so a new one does not join by itself.
    assert.ok(fresh.jobs.every((j) => !j.sets.length));
    store = S.show(S.put(store, fresh), TIER);
    assert.deepEqual(S.open(store), sheet());
    assert.equal(S.read(JSON.parse(JSON.stringify(store))).tier, TIER); // Going back to the old tier is remembered.
  }
  assert.equal(S.open(S.empty()).jobs.length, 22);
});

test("job order is shared between tiers and jobs missing from one keep their place", () => {
  const S = later();
  let store = S.show(S.empty(), TIER), s = S.open(store);
  assert.ok(!s.jobs.some((j) => j.id === "NEW"));
  store = S.put(store, S.cores[TIER].moveJob(s, "SGE", 0));
  assert.deepEqual(store.jobs.slice(0, 3).map((j) => j.id), ["NEW", "SGE", "MNK"]);
  assert.equal(S.open(S.show(store, "9.9")).jobs[1].id, "SGE");
});

test("progress in one tier does not touch another", () => {
  const S = later(), C = S.cores["9.9"];
  let store = S.read(sheet());
  store = S.put(store, C.setHave(S.open(store), "WAR/Weapon/raid", 1));
  assert.equal(S.open(S.show(store, TIER)).have["WAR/Weapon/raid"], undefined);
  assert.throws(() => S.read({ format: "greed-sheet", version: 3, jobs: [] }), /newer version/);
});
