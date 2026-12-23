# Greed Sheet

A web page that tells FINAL FANTASY XIV raiders which Savage drops to greed for, and what to spend books, tomestones and Sacks of Nuts on, for every job they play.

**Open it at https://junegob.eu/greed-sheet/**

1. On the Gear tab, remove the jobs you do not gear. All of them are there at first. Best in slot sets are loaded from [The Balance's](https://www.thebalanceffxiv.com) sheets on [xivgear](https://xivgear.app). You can also paste any xivgear link.
2. Drag the jobs into your order of priority.
3. Click the pieces you already have. Each cell shows whether the piece comes from the raid or from tomestones.

The Loot tab then shows who is next for every drop, and what to buy next.

Jobs that wear the same piece share it, so you never farm it twice.

There are no accounts. Everything is saved in your browser only, so use **Export** for a backup and **Import** to restore it or move it to another browser.

## Development

There is no build step. Start a local server and open http://localhost:8000:

    python3 tools/serve.py

The page never asks xivgear directly. The server does, and keeps a copy, so xivgear sees very little traffic however many people visit. In production, nginx does this in the k8s-gitops repository.

Run the tests:

    node --test tests/*.test.js

The rules are in `web/core.js` and the page in `web/app.js`. Items and prices are in `web/data.js`, which is generated.

## Healers and Black Mage

The Balance links the sets for these jobs in its guides instead of publishing a current sheet on xivgear, so they are in `web/sets.js`. When a guide changes, run this and release:

    node tools/build_sets.js

It keeps only sets made entirely of this tier's raid and tomestone gear, which leaves out prog and Ultimate sets. If a job gets a current sheet on xivgear, the page uses that instead.

## New raid tier

Update `TIER` in `tools/build_data.py` and run it:

    python3 tools/build_data.py
    node tools/build_sets.js

The first one stops if an item range does not match the expected slots and item levels. The tests use the current tier, so update them too. Visitors keep their jobs and priority, and start the new tier with empty gear.

## Release

Push a tag such as `v1.0.0`. GitHub Actions tests the page and attaches it to a release. Then set the version and checksum in `apps/greed-sheet/deployment.yaml` of the k8s-gitops repository, which runs it.

## License

The code is licensed under [AGPL-3.0](LICENSE). This does not cover the images in `web/icons` or the game's names and text, which are © SQUARE ENIX and used here non-commercially. The font is licensed under the [SIL Open Font License](web/fonts/OFL.txt).

This is an unofficial fan project, not affiliated with or endorsed by Square Enix, The Balance or xivgear. Item data comes from [XIVAPI](https://v2.xivapi.com).
