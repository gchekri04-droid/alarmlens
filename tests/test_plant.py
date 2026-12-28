"""plant.js guesses machines from alarm names; check the guesses and that no alarm gets lost."""
import json
import os
import shutil
import subprocess

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")


def plant(tags, saved=None):
    rows = [{"tag": t, "message": m, "count": len(tags) - i} for i, (t, m) in enumerate(tags)]
    script = f"const P=require({json.dumps(os.path.join(ROOT, 'web', 'plant.js'))});" \
             "const [t,s]=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify(P.from(t,s)))"
    r = subprocess.run(["node", "-e", script], input=json.dumps([rows, saved or {}]), capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    p = json.loads(r.stdout)
    assert sorted(i for m in p["machines"] for i in m["alarms"]) == list(range(len(tags)))  # every alarm, once
    assert len(p["machines"]) <= 20
    for a in p["areas"]:  # machines stand inside their area and not in each other
        for k, m in enumerate(a["machines"]):
            assert a["x"] <= m["x"] and m["x"] + m["w"] <= a["x"] + a["w"] + 1e-6
            assert a["y"] <= m["y"] and m["y"] + m["d"] <= a["y"] + a["d"] + 1e-6
            for o in a["machines"][k + 1:]:
                assert m["x"] + m["w"] <= o["x"] or o["x"] + o["w"] <= m["x"] or m["y"] + m["d"] <= o["y"] or o["y"] + o["d"] <= m["y"]
    return {m["name"]: m for m in p["machines"]}


def names(*tags, **kw):
    return set(plant([(t, "") for t in tags], **kw))


def test_machine_names():
    assert names("PACK3_JAM", "PACK3_STOCK", "LAB3_OFF", "ROB3_X", "SORT3_X", "OVEN1_X", "MIX2_X") == {"Packer 3", "Labeller 3", "Robot 3", "Sorter 3", "Oven 1", "Mixer 2"}
    assert names("LINE3.FILLER_2.DOOR", "LINE3.FILLER_2.MOTOR", "LINE3.CAPPER_1.TORQUE") == {"Filler 2", "Capper 1"}
    assert names("TT-4012", "PT-4020", "LIC-4105") == {"Tags 4000", "Tags 4100"}


def test_kind_from_the_message():
    assert plant([("U7_1", "Buffer tank level high"), ("U7_2", "Buffer tank level low"), ("Q1_1", "x")])["U7"]["kind"] == "tank"


def test_odd_and_many_names():
    names("???")
    names("ä", "7", "", "a b c")
    names(*[f"T{i}" for i in range(300)])
    assert len(names(*[f"UNIT{chr(65 + i % 12)}{i}.HI" for i in range(120)])) == 12


def test_user_can_correct_it():
    m = plant([("X1_A", ""), ("Y1_A", "")], {"X1": {"name": "Mixer", "kind": "tank", "area": "Packing"}})["Mixer"]
    assert (m["kind"], m["area"]) == ("tank", "Packing")
    assert "X1" in names("X1_A", "Y1_A", saved={"X1": {"name": "", "kind": "nope", "area": "nope"}})
