#!/usr/bin/env python3
"""Regenerates web/data.js and web/icons from XIVAPI.

To add a Savage tier, add an entry to TIERS and run:  python3 tools/build_data.py
See "New raid tier" in the README for the other steps.
"""
import json, pathlib, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

WEB = pathlib.Path(__file__).resolve().parent.parent / "web"
XIVAPI = "https://v2.xivapi.com/api"

# In the order they should be bought for one job. equip: EquipSlotCategory row ids. fight: index of the fight whose
# chest and book give it. book and tomes: prices. A tier can bring its own list if the game changes this.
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

# Oldest first. The last one is current: new visitors see it, and only its sets are loaded from xivgear.
# Everything is looked up by its English name. Check the prices at the vendors when a tier comes out.
# raid and tome: the words every piece of that gear has in its name. levels: raid weapon, raid, tomes, tomes upgraded.
TIERS = [
    dict(id="7.4", name="AAC Heavyweight (Savage)", raid="Grand Champion's", tome="Bygone Brass", levels=(795, 790, 780, 790),
         fights=[("M9S", "AAC Illustrated: HW Edition I"), ("M10S", "AAC Illustrated: HW Edition II"),
                 ("M11S", "AAC Illustrated: HW Edition III"), ("M12S", "AAC Illustrated: HW Edition IV")],
         tomestone="Allagan Tomestone of Mnemonics", weekly=450, nuts="Sack of Nuts",
         materials=dict(glaze=dict(item="Thundersteeping Glaze", short="Glaze", fight=1, book=3, nuts=2000),
                        twine=dict(item="Thundersteeped Twine", short="Twine", fight=2, book=4, nuts=3000)),
         slots=SLOTS),
]

# Order in which new visitors see the jobs: damage dealers, then tanks, then healers.
PRIORITY = "MNK DRG NIN SAM RPR VPR BRD MCH DNC BLM SMN RDM PCT PLD WAR DRK GNB WHM SCH AST SGE".split()

# Grouped and ordered like the job list in the game. A new job also needs a place in PRIORITY.
ROLES = [("Tank", "PLD WAR DRK GNB"), ("Healer", "WHM SCH AST SGE"), ("Melee DPS", "MNK DRG NIN SAM RPR VPR"),
         ("Physical ranged DPS", "BRD MCH DNC"), ("Magical ranged DPS", "BLM SMN RDM PCT")]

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


def search(query):
    q = urllib.parse.urlencode(dict(sheets="Item", query=query, limit=500, fields="Name,Icon,LevelItem@as(raw),EquipSlotCategory@as(raw),ClassJobCategory.Name"))
    page = json.loads(get(f"{XIVAPI}/search?{q}"))
    assert not page.get("next"), f"{query}: too many results"
    return [dict(id=r["row_id"], name=r["fields"]["Name"], icon=r["fields"]["Icon"]["id"], level=r["fields"]["LevelItem@as(raw)"], equip=r["fields"]["EquipSlotCategory@as(raw)"],
                 jobs=r["fields"]["ClassJobCategory"]["fields"]["Name"].split()) for r in page["results"]]


def item(name):
    rows = [r for r in search(f'Name="{name}"') if r["name"] == name]
    assert len(rows) == 1, f"{name}: expected one item, found {len(rows)}"
    return rows[0]


def build(tier):
    """Returns the data for one tier and the icons it needs."""
    slot_of = {e: s["id"] for s in tier["slots"] for e in s["equip"]}
    raid, tome = (search(f'+Name~"{tier[k]}" +EquipSlotCategory>0') for k in ("raid", "tome"))
    weapon_level, raid_level, base_level, tome_level = tier["levels"]
    is_weapon = lambda r: slot_of.get(r["equip"]) == "Weapon"
    weapons = [r for r in raid if is_weapon(r) and r["level"] == weapon_level]
    groups = dict(raid=[r for r in raid if not is_weapon(r) and r["level"] == raid_level],
                  base=[r for r in tome if not is_weapon(r) and r["level"] == base_level and not r["name"].startswith("Augmented ")],
                  tome=[r for r in tome if not is_weapon(r) and r["level"] == tome_level and r["name"].startswith("Augmented ")])

    # A piece is identified by "<gear type>/<slot>/<source>", so jobs that wear the same item share it.
    gear, names = {r["id"]: "Weapon/raid" for r in weapons}, {}
    for source, rows in groups.items():
        for r in rows:
            key = f"{r['name'].rsplit(' of ', 1)[1]}/{slot_of[r['equip']]}/{source}"
            assert key not in names, f"{key}: both {names.get(key)} and {r['name']}"
            gear[r["id"]], names[key] = key, r["name"]

    # A job exists in this tier if it has a raid weapon. Check that all its gear was found.
    jobs = [j for j in JOBS if any(j in w["jobs"] for w in weapons)]
    assert jobs, f"{tier['id']}: no weapons found"
    for j in jobs:
        for s in tier["slots"]:
            side = JOBS[j][3 if s["id"] in ("Ears", "Neck", "Wrist", "Ring") else 2]
            missing = [k for k in groups if s["id"] != "Weapon" and f"{side}/{s['id']}/{k}" not in names]
            assert not missing, f"{tier['id']}: no {missing} {s['name']} for {j}"

    books = [item(b) for _, b in tier["fights"]]
    materials = {k: item(m["item"]) for k, m in tier["materials"].items()}
    tomestone, nuts = item(tier["tomestone"]), item(tier["nuts"])
    data = dict(
        tier=dict(id=tier["id"], name=tier["name"], weekly=tier["weekly"]), jobs=jobs,
        currency=dict(tomes=dict(name=tomestone["name"], icon=tomestone["icon"]), nuts=dict(name=nuts["name"], icon=nuts["icon"])),
        fights=[dict(name=f, book=b["name"], icon=b["icon"]) for (f, _), b in zip(tier["fights"], books)],
        materials={k: dict(name=materials[k]["name"], icon=materials[k]["icon"]) | {x: m[x] for x in ("short", "fight", "book", "nuts")} for k, m in tier["materials"].items()},
        slots=[{k: v for k, v in s.items() if k not in ("coffer", "equip")} for s in tier["slots"]],
        gear=dict(sorted(gear.items())), names=names)
    icons = {(r["icon"], str(r["icon"])) for r in [*books, *materials.values(), tomestone, nuts]} | {(s["coffer"], s["id"]) for s in tier["slots"]}
    return data, icons


def main():
    (WEB / "icons").mkdir(parents=True, exist_ok=True)
    listed = [j for _, ids in ROLES for j in ids.split()]
    assert sorted(PRIORITY) == sorted(JOBS) == sorted(listed), "JOBS, ROLES and PRIORITY must have the same jobs"
    built = [build(t) for t in TIERS]
    wanted = {(62100 + j[0], k) for k, j in JOBS.items()}.union(*(icons for _, icons in built))
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda w: icon(*w), sorted(wanted, key=str)))
    data = dict(current=TIERS[-1]["id"], priority=PRIORITY, roles=[[name, ids.split()] for name, ids in ROLES],
                jobs={k: dict(name=j[1], left=j[2], right=j[3]) for k, j in JOBS.items()},
                tiers={t["id"]: d for t, (d, _) in zip(TIERS, built)})
    (WEB / "data.js").write_text("// Generated by tools/build_data.py\nwindow.GREED_DATA = "
                                 + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    for d, _ in built:
        print(f"{d['tier']['id']} {d['tier']['name']}: {len(d['names'])} pieces, {len(d['jobs'])} jobs")


if __name__ == "__main__":
    main()
