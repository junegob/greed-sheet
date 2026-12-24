# Greed Sheet

A web page that tells FINAL FANTASY XIV raiders which Savage drops to greed for, and what to spend books, tomestones and Sacks of Nuts on, for every job they play.

**Open it at https://junegob.eu/raid-tools/greed-sheet/**

1. On the Gear tab, choose the jobs you gear. All of them are there at first. Best in slot sets are loaded from [The Balance's](https://www.thebalanceffxiv.com) sheets on [xivgear](https://xivgear.app). You can also paste any xivgear link.
2. Drag the jobs into your order of priority.
3. Click the pieces you already have. Each cell shows whether the piece comes from the raid or from tomestones.

The Loot tab then shows who is next for every drop, and what to buy next.

Jobs that wear the same piece share it, so you never farm it twice.

Everything is saved in your browser. With the person icon at the top you can log in, if you like: the sheet is then also saved in your account, the same on every device, and you can share what you need with your group in [Raid Planner](https://junegob.eu/raid-tools/raid-planner/). Without an account, use the **Export** icon at the top for a backup and the **Import** icon to restore it or move it to another browser. The sun or moon icon next to them switches between light and dark mode.

## Development

There is no build step. Start a local server and open http://localhost:8000:

    python3 tools/serve.py

The page never asks xivgear directly. The server does, and keeps a copy, so xivgear sees very little traffic however many people visit. In production, nginx does this in the k8s-gitops repository.

Run the tests:

    node --test tests/*.test.js

The rules are in `web/core.js` and the page in `web/app.js`. Items and prices are in `web/data.js`, which is generated.

## Account

`web/sync.js` keeps the save in step with the visitor's account. Raid Planner stores it and has the login; this page only talks to `../raid-planner/account/sheet`. If that does not answer, the page works as if there were no accounts. When a save changed in two places, the visitor chooses one.

Raid Planner works out who needs what with its own copy of `web/core.js` and `web/data.js`. **After changing either of them, run `node scripts/copy-greed-sheet.js` there and release both.**

## Look

`web/formal` is an unedited copy of the shared stylesheet in `skills/ui/formal` of June's agent-config repository. Change it there, then copy it again. This page's own styles are in `web/style.css`.

## Gear sets

The page loads The Balance's current sheets from xivgear. Healers and Black Mage have none there, because The Balance only links their sets in its guides. `web/sets.js` has a copy of the sets for every job, which the page uses when there is no live sheet. When the healer or Black Mage guides change, update it and release:

    node tools/build_sets.js

## New raid tier

Every tier has its own gear, sets, books, tomestones and progress. Jobs and their priority are shared. With more than one tier, the page shows a menu to switch. Returning visitors are moved to a new tier once and keep the old one.

1. **Before the new tier's sets go up on xivgear**, run `node tools/build_sets.js` one last time. The live sheets will move on, so this copy is all the old tier has left.
2. Add an entry at the end of `TIERS` in `tools/build_data.py`. It only needs names: the word all raid gear shares, the word all tomestone gear shares, the four books, the upgrade materials and the tomestone. Check the prices at the vendors.
3. For a new job, add it to `JOBS`, `PRIORITY` and `ROLES` in the same file.
4. Run it, then get the first sets:

       python3 tools/build_data.py
       node tools/build_sets.js

   The first command stops if any job misses a piece of gear. The second one says which jobs have no sets yet. Until they do, visitors can paste links.
5. Run the tests and release.

## Release

Push a tag such as `v1.0.0`. GitHub Actions tests the page and attaches it to a release. Then set the version and checksum in `apps/greed-sheet/deployment.yaml` of the k8s-gitops repository, which runs it.

## License

The code is licensed under [AGPL-3.0](LICENSE). This does not cover the images in `web/icons` or the game's names and text, which are © SQUARE ENIX and used here non-commercially. The font is Hanken Grotesk, licensed under the [SIL Open Font License](web/formal/OFL.txt).

This is an unofficial fan project, not affiliated with or endorsed by Square Enix, The Balance or xivgear. Item data comes from [XIVAPI](https://v2.xivapi.com).
