"""The page replays the log in JavaScript. With no fixes it must agree with the Python numbers."""
import json
import os
import shutil
import subprocess
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "web"))

import bridge  # noqa: E402

pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")


def node(code, data):
    script = f"const Sim=require({json.dumps(os.path.join(ROOT, 'web', 'sim.js'))});" \
             "const data=JSON.parse(require('fs').readFileSync(0,'utf8'));" \
             f"console.log(JSON.stringify((()=>{{{code}}})()))"
    r = subprocess.run(["node", "-e", script], input=json.dumps(data), capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


@pytest.mark.parametrize("name", ["alarm_log_sample.csv", "alarm_log_sample_after.csv", "pi_values_sample.csv",
                                  "pi_events_sample.csv"])
def test_no_fixes_matches_python(name):
    r = bridge.analyze_file(os.path.join(ROOT, "sample", name), name, {})
    js = node("return Sim.run(data).kpis", r["data"])
    for k in r["kpis"]:
        assert (js[k["name"]]["text"], js[k["name"]]["status"]) == (k["display"], k["status"]), k["name"]


def test_delays():
    pairs = [[0, 2], [10, 40], [45, 47], [100, None], [200, 230]]
    go = lambda fix: node(f"return Sim.replay(data,{json.dumps(fix)})", pairs)  # noqa: E731
    assert go({}) == pairs
    assert go({"on": 5}) == [[15, 40], [105, None], [205, 230]]       # short ones go, the rest sound 5 s later
    assert go({"off": 10}) == [[0, 47], [100, None], [200, 230]]      # quick repeats become one alarm
    assert go({"on": 5, "off": 70}) == [[15, None], [205, 230]]       # still on when it repeated: stays one alarm
    assert go({"remove": True}) == []


def test_suggestions_help_and_leave_high_priority_alone():
    r = bridge.analyze_file(os.path.join(ROOT, "sample", "alarm_log_sample.csv"), "s.csv", {})
    out = node("const f={};data.tags.forEach((t,i)=>{const s=Sim.suggest(t,data.pairs[i]);if(s)f[i]=s});"
               "return {f,before:Sim.run(data).total,after:Sim.run(data,f).total}", r["data"])
    assert out["f"] and out["after"] < out["before"]
    assert all(r["data"]["tags"][int(i)]["priority"] != "High" for i in out["f"])


def test_hiding_an_alarm_that_follows_another():
    data = {"pairs": [[[100, 200]], [[90, 95], [120, 130], [190, 195], [300, 310]]]}
    assert node("return Sim.replayTag(data,1,{behind:0})", data) == [[90, 95], [300, 310]]
