// Keeps the save in step with the visitor's account, which Raid Planner on the same site looks after.
// Without an account, or when it cannot be reached, everything stays in this browser as before.
(function (root) {
  "use strict";
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // Nothing in it that would be missed: no progress, no choice of jobs, no gear of their own.
  const isBlank = (save) => save.jobs.every((j) => j.on) && !Object.values(save.tiers).some((t) => Object.keys(t.have || {}).length || t.jobs.some((j) => j.link || (j.set === -1 && Object.keys(j.gear || {}).length)));

  // What to do with this browser's save and the account's. note is what this browser remembers of the last time:
  // the account, the version it had then, and whether something changed here since.
  function decide(local, remote, note) {
    if (!remote.sheet) return "push";
    if (note && note.account === remote.account) {
      if (note.version === remote.version) return note.dirty ? "push" : "nothing";
      if (!note.dirty) return "take";
    }
    if (same(local, remote.sheet)) return "agree";
    if (isBlank(local)) return "take";
    return isBlank(remote.sheet) ? "push" : "ask";
  }

  // app: read() gives the save, take(save) shows another one and returns false if it cannot be used,
  // picture(name) gets the name of the visitor's picture or null,
  // ask() lets the visitor choose "take", "push" or null, status(text) reports "off", "out", "saved", "saving" or "failed".
  function start(app, { url, key, storage, fetch, wait = 1200 }) {
    let timer = 0, busy = false, again = false;
    const note = () => { try { return JSON.parse(storage.getItem(key)); } catch { return null; } };
    const remember = (n) => { try { storage.setItem(key, JSON.stringify(n)); } catch { /* the app already says that saving fails */ } };

    async function push(account, version) {
      const sheet = app.read();
      app.status("saving");
      const res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version, sheet }), signal: AbortSignal.timeout(20000) });
      if (res.status === 401) return app.status("out");
      if (res.status === 409) return settle(await res.json());
      if (!res.ok) throw new Error(`The account answered with ${res.status}`);
      const dirty = !same(sheet, app.read());
      remember({ account, version: (await res.json()).version, dirty });
      if (dirty) again = true;
      app.status("saved");
    }

    async function settle(remote) {
      let step = decide(app.read(), remote, note());
      if (step === "ask") step = await app.ask();
      if (!step) return app.status("failed");
      if (step === "push") return push(remote.account, remote.version);
      if (step === "take" && !app.take(remote.sheet)) return app.status("failed");
      if (step !== "nothing") remember({ account: remote.account, version: remote.version, dirty: false });
      app.status("saved");
    }

    // Looks at the account and brings both sides in step. Only one runs at a time.
    async function sync() {
      clearTimeout(timer);
      if (busy) { again = true; return; }
      busy = true;
      again = false;
      try {
        const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error(`The account answered with ${res.status}`);
        const remote = await res.json();
        if (!remote.account) app.status(remote.available ? "out" : "off");
        else { if (app.picture) app.picture(remote.avatar || null); await settle(remote); }
      } catch {
        app.status("failed");
      } finally {
        busy = false;
      }
      if (again) timer = setTimeout(sync, wait);
    }
    function changed() {
      const n = note();
      if (n && !n.dirty) remember({ ...n, dirty: true });
      again = busy;
      clearTimeout(timer);
      if (!busy) timer = setTimeout(sync, wait);
    }
    return { sync, changed };
  }

  const Sync = { decide, isBlank, start };
  if (typeof module !== "undefined" && module.exports) module.exports = Sync; else root.Sync = Sync;
})(typeof window !== "undefined" ? window : globalThis);
