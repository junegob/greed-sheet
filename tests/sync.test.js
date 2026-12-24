const test = require("node:test"), assert = require("node:assert");
const { decide, start } = require("../web/sync.js");

const save = (have = {}, on = true) => ({ jobs: [{ id: "WAR", on }], tiers: { 7.4: { jobs: [{ id: "WAR" }], have } } });
const mine = save({ a: 1 }), theirs = save({ b: 1 });

test("decides which save counts", () => {
  const remote = (sheet, version = 2) => ({ account: "me", version, sheet }), note = (version, dirty, account = "me") => ({ account, version, dirty });
  assert.equal(decide(mine, remote(null, 0), null), "push");
  assert.equal(decide(mine, remote(theirs), note(2, false)), "nothing");
  assert.equal(decide(mine, remote(theirs), note(2, true)), "push");
  assert.equal(decide(mine, remote(theirs), note(1, false)), "take");
  assert.equal(decide(mine, remote(theirs), note(1, true)), "ask");
  assert.equal(decide(mine, remote(theirs), note(2, false, "someone else")), "ask");
  assert.equal(decide(mine, remote(theirs), null), "ask");
  assert.equal(decide(mine, remote(save({ a: 1 })), null), "agree");
  assert.equal(decide(save(), remote(theirs), null), "take");
  assert.equal(decide(mine, remote(save()), null), "push");
});

// Two browsers and one account, without a network.
function world() {
  const server = { account: "me", version: 0, sheet: null, down: false };
  const answer = (status, body) => ({ status, ok: status < 300, json: async () => JSON.parse(JSON.stringify(body)) });
  const fetch = async (_, init) => {
    if (server.down) throw new TypeError("offline");
    if (init.method !== "PUT") return answer(200, { available: true, ...server });
    const body = JSON.parse(init.body);
    if (body.version !== server.version) return answer(409, server);
    server.sheet = body.sheet;
    server.version++;
    return answer(200, server);
  };
  const browser = (sheet, choice = null) => {
    const kept = {}, b = { sheet, status: "", asked: 0 };
    const s = start({ read: () => b.sheet, take: (x) => { b.sheet = x; return true; }, ask: async () => { b.asked++; return choice; }, status: (x) => { b.status = x; } },
      { url: "x", key: "k", storage: { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } }, fetch, wait: 1e6 });
    b.sync = s.sync;
    b.change = (x) => { b.sheet = x; s.changed(); return s.sync(); };
    return b;
  };
  return { server, browser };
}

test("a change reaches the other browser", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { server, browser } = world(), a = browser(mine), b = browser(save());
  await a.sync();
  await b.sync();
  assert.deepEqual(b.sheet, mine);
  await b.change(theirs);
  await a.sync();
  assert.deepEqual([a.sheet, server.version, a.status, a.asked], [theirs, 2, "saved", 0]);
});

test("changes in two places are not lost without asking", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { server, browser } = world(), a = browser(mine), b = browser(save(), "push"), third = save({ c: 1 });
  await a.sync();
  await b.sync();
  server.down = true;
  await b.change(third);
  assert.equal(b.status, "failed");
  server.down = false;
  await a.change(theirs);
  await b.sync();
  assert.deepEqual([b.asked, server.sheet], [1, third]);
});

test("someone who does not choose keeps both saves", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { server, browser } = world(), a = browser(mine), b = browser(theirs);
  await a.sync();
  await b.sync();
  assert.deepEqual([b.sheet, server.sheet, b.status], [theirs, mine, "failed"]);
});
