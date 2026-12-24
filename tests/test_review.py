"""review.js: priority from the team's answers, a later log, and the printed pack."""
import json
import os
import shutil
import subprocess
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "web"))
import bridge  # noqa: E402

needs_node = pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")
SAMPLE = os.path.join(ROOT, "sample", "alarm_log_sample.csv")
AFTER = os.path.join(ROOT, "sample", "alarm_log_sample_after.csv")


def node(code, data=None):
    web = os.path.join(ROOT, "web")
    script = f"const R=require({json.dumps(os.path.join(web, 'review.js'))}),Sim=require({json.dumps(os.path.join(web, 'sim.js'))});" \
             f"const data=JSON.parse(require('fs').readFileSync(0));console.log(JSON.stringify((()=>{{{code}}})()))"
    r = subprocess.run(["node", "-e", script], input=json.dumps(data), capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


@needs_node
def test_priority_needs_both_answers():
    assert node("return [R.priority(null,'fast'),R.priority('product',null),R.priority('people','fast'),R.priority('product','mid'),"
                "R.priority('output','slow'),R.priority('none',null)]") == [None, None, "High", "Medium", "Low", "None"]


@needs_node
def test_warns_when_a_change_touches_product_or_people():
    say = lambda x, risk: node(f"return R.warning({json.dumps(x)},'{risk}','fast')")  # noqa: E731
    assert "delays the warning" in say({"choice": "change", "delay": {"on": 5}}, "product")
    assert "removes a warning" in say({"choice": "change", "behind": True}, "people")
    assert say({"choice": "change", "delay": {"on": 5}}, "output") == ""


@needs_node
def test_later_log_is_compared_per_day():
    tag = lambda t, n: {"tag": t, "message": t, "count": n}  # noqa: E731
    c = node("return R.compare(data[0],data[1])", [{"bins": 1440, "tags": [tag("A", 100), tag("B", 10), tag("C", 5)]},
                                                  {"bins": 288, "tags": [tag("A", 20), tag("B", 8), tag("N", 4)]}])
    assert [(r["tag"], r["before"], r["after"]) for r in c["rows"]] == [("A", 10, 10), ("B", 1, 4), ("C", 0.5, 0)]
    assert [r["tag"] for r in c["worse"]] == ["B"] and [r["tag"] for r in c["fresh"]] == ["N"]


@needs_node
def test_pack_shows_user_text_as_text():
    data = bridge.analyze_file(SAMPLE, "s.csv", {})["data"]
    evil = "<img src=x onerror=alert(1)>"
    html = node("""const run=Sim.run(data.d),e=data.e;return R.pack({file:e,start:e,end:e,sample:true,notes:[e],now:run,plan:run,made:'2026-12-01T10:00:00Z',zone:'UTC',later:null,
      items:[{choice:'keep',risk:'product',act:'mid',why:e,who:e,role:e,at:'2026-12-01T10:00:00Z',message:e,tag:e,logged:e,before:3,after:3,does:e,priority:'Medium'}],
      log:[{at:'2026-12-01T10:00:00Z',who:e,role:e,tag:e,from:e,to:e,why:e}]})""", {"d": data, "e": evil})
    assert "<img" not in html
    for must in ("Not approved", "not a validated system", "Made-up data", "not an audit trail"):
        assert must in html


def test_later_log_leaves_the_downloads_alone():
    bridge.analyze_file(SAMPLE, "first.csv", {})
    later = bridge.compare_file(AFTER, "later.csv", {})
    assert later["start"] > "2026-11-09" and bridge._last["name"] == "first.csv"
    with pytest.raises(ValueError):
        bridge.compare_file(os.path.join(ROOT, "README.md"), "x.csv", {})
    assert bridge._last["name"] == "first.csv"
