#!/usr/bin/env python3
"""Regenerates web/data.js and web/icons from XIVAPI.

For a new Savage tier, edit TIER below and run:  python3 tools/build_data.py
Browsers that still hold progress from the old tier keep their jobs and priority and start with new gear.
"""
import json, pathlib, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

WEB = pathlib.Path(__file__).resolve().parent.parent / "web"
XIVAPI = "https://v2.xivapi.com/api"

# Item id ranges are inclusive. Prices come from the game's exchange shops (SpecialShop sheet).
TIER = dict(
    id="7.4", name="AAC Heavyweight (Savage)", weekly=450,
    raid=(49680, 49734), weapons=(49658, 49679), base=(49526, 49580), tome=(49603, 49657),
    raid_level=790, base_level=780, tome_level=790,
    fights=["M9S", "M10S", "M11S", "M12S"], books=[49760, 49761, 49762, 49763],
    # fight: index of the fight whose chest and book give it. book: price in that book. nuts: price at the hunt vendor.
    materials=dict(glaze=dict(item=49759, fight=1, book=3, nuts=2000), twine=dict(item=49758, fight=2, book=4, nuts=3000)),
)
TOMESTONE, NUTS = 49, 26533  # Allagan Tomestone of Mnemonics, Sack of Nuts

# In the order they should be bought for one job. equip: EquipSlotCategory row ids.
SLOTS = [
    dict(id="Weapon", name="Weapon", coffer=26557, equip=(1, 2, 13), fight=3, book=8),
    dict(id="Body", name="Chest", coffer=26559, equip=(4,), fight=2, book=6, tomes=825, material="twine"),
    dict(id="Legs", name="Legs", coffer=26561, equip=(7,), fight=2, book=6, tomes=825, material="twine"),
    dict(id="Head", name="Head", coffer=26558, equip=(3,), fight=1, book=4, tomes=495, material="twine"),
    dict(id="Hand", name="Gloves", coffer=26560, equip=(5,), fight=1, book=4, tomes=495, material="twine"),
    dict(id="Feet", name="Boots", coffer=26562, equip=(8,), fight=1, book=4, tomes=495, material="twine"),
    dict(id="Ears", name="Earring", coffer=26564, equip=(9,), fight=0, book=3, tomes=375, material="glaze"),
    dict(id="Neck", name="Necklace", coffer=26565, equip=(10,), fight=0, book=3, tomes=375, material="glaze"),
    dict(id="Wrist", name="Bracelet", coffer=26566, equip=(11,), fight=0, book=3, tomes=375, material="glaze"),
    dict(id="Ring", name="Ring", coffer=26567, equip=(12,), fight=0, book=3, tomes=375, material="glaze"),
]

# Order in which new visitors see the jobs: damage dealers, then tanks, then healers.
PRIORITY = "MNK DRG NIN SAM RPR VPR BRD MCH DNC BLM SMN RDM PCT PLD WAR DRK GNB WHM SCH AST SGE".split()

# id: (ClassJob row, name, left side, right side)
JOBS = dict(
    PLD=(19, "Paladin", "Fending", "Fending"), WAR=(21, "Warrior", "Fending", "Fending"),
    DRK=(32, "Dark Knight", "Fending", "Fending"), GNB=(37, "Gunbreaker", "Fending", "Fending"),
    WHM=(24, "White Mage", "Healing", "Healing"), SCH=(28, "Scholar", "Healing", "Healing"),
    AST=(33, "Astrologian", "Healing", "Healing"), SGE=(40, "Sage", "Healing", "Healing"),
    MNK=(20, "Monk", "Striking", "Slaying"), DRG=(22, "Dragoon", "Maiming", "Slaying"),
    NIN=(30, "Ninja", "Scouting", "Aiming"), SAM=(34, "Samurai", "Striking", "Slaying"),
    RPR=(39, "Reaper", "Maiming", "Slaying"), VPR=(41, "Viper", "Scouting", "Aiming"),
    BRD=(23, "Bard", "Aiming", "Aiming"), MCH=(31, "Machinist", "Aiming", "Aiming"), DNC=(38, "Dancer", "Aiming", "Aiming"),
    BLM=(25, "Black Mage", "Casting", "Casting"), SMN=(27, "Summoner", "Casting", "Casting"),
    RDM=(35, "Red Mage", "Casting", "Casting"), PCT=(42, "Pictomancer", "Casting", "Casting"),
)


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "greed-sheet-data/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def icon(icon_id, name):
    target = WEB / "icons" / f"{name}.webp"
    if not target.exists():
        path = f"ui/icon/{icon_id // 1000 * 1000:06d}/{icon_id:06d}_hr1.tex"
        target.write_bytes(get(f"{XIVAPI}/asset?format=webp&path={urllib.parse.quote(path, safe='')}"))


def items(ids):
    ids, out = sorted(ids), {}
    for i in range(0, len(ids), 100):
        q = ",".join(map(str, ids[i:i + 100]))
        fields = "Name,Icon,LevelItem@as(raw),EquipSlotCategory@as(raw)"
        for r in json.loads(get(f"{XIVAPI}/sheet/Item?rows={q}&fields={fields}"))["rows"]:
            f = r["fields"]
            out[r["row_id"]] = dict(name=f["Name"], icon=f["Icon"]["id"], level=f["LevelItem@as(raw)"], equip=f["EquipSlotCategory@as(raw)"])
    return out


def main():
    (WEB / "icons").mkdir(parents=True, exist_ok=True)
    span = lambda r: range(r[0], r[1] + 1)
    materials = TIER["materials"]
    rows = items({i for k in ("raid", "weapons", "base", "tome") for i in span(TIER[k])} | set(TIER["books"])
                 | {m["item"] for m in materials.values()} | {TOMESTONE, NUTS})
    slot_of = {e: s["id"] for s in SLOTS for e in s["equip"]}

    # A piece is identified by "<gear type>/<slot>/<source>", so jobs that wear the same item share it.
    gear, names = {i: "Weapon/raid" for i in span(TIER["weapons"])}, {}
    for source in ("raid", "base", "tome"):
        for i in span(TIER[source]):
            row = rows[i]
            assert row["level"] == TIER[f"{source}_level"], (i, row)
            key = f"{row['name'].rsplit(' of ', 1)[1]}/{slot_of[row['equip']]}/{source}"
            assert key not in names, key
            gear[i], names[key] = key, row["name"]
    assert sorted(PRIORITY) == sorted(JOBS)
    types = {t for j in JOBS.values() for t in j[2:]}
    assert {k.split("/")[0] for k in names} == types and len(names) == 3 * 55
    assert all(slot_of[rows[i]["equip"]] == "Weapon" for i in span(TIER["weapons"]))

    wanted = [(62100 + j[0], k) for k, j in JOBS.items()] + [(s["coffer"], s["id"]) for s in SLOTS]
    wanted += [(rows[b]["icon"], f"book{n + 1}") for n, b in enumerate(TIER["books"])]
    wanted += [(rows[m["item"]]["icon"], k) for k, m in materials.items()] + [(rows[TOMESTONE]["icon"], "tomes"), (rows[NUTS]["icon"], "nuts")]
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda w: icon(*w), wanted))

    data = dict(
        tier=dict(id=TIER["id"], name=TIER["name"], weekly=TIER["weekly"]),
        currency=dict(tomes=rows[TOMESTONE]["name"], nuts=rows[NUTS]["name"]),
        fights=[dict(name=f, book=rows[b]["name"]) for f, b in zip(TIER["fights"], TIER["books"])],
        materials={k: dict(name=rows[m["item"]]["name"], fight=m["fight"], book=m["book"], nuts=m["nuts"]) for k, m in materials.items()},
        slots=[{k: v for k, v in s.items() if k not in ("coffer", "equip")} for s in SLOTS],
        jobs={k: dict(name=j[1], left=j[2], right=j[3]) for k, j in JOBS.items()},
        priority=PRIORITY, gear=gear, names=names)
    (WEB / "data.js").write_text("// Generated by tools/build_data.py\nwindow.GREED_DATA = "
                                 + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    print(f"{TIER['name']}: {len(names)} pieces, {len(wanted)} icons")


if __name__ == "__main__":
    main()
