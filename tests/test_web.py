"""The web app runs the same alarmlens code in the browser; check its glue and the built site."""
import json
import os
import re
import subprocess
import shutil
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "web"))

import bridge  # noqa: E402
import build_site  # noqa: E402


def test_sample_gives_same_numbers_as_desktop():
    r = bridge.analyze_file(os.path.join(ROOT, "sample", "alarm_log_sample.csv"), "alarm_log_sample.csv", {"sample": True})
    assert r["activations"] == 1556
    assert "Sample data" in r["html"] or "sample" in r["html"].lower()
    assert {k["status"] for k in r["kpis"]} <= {"ok", "warn", "bad"}


def test_pi_sample_shows_its_note():
    r = bridge.analyze_file(os.path.join(ROOT, "sample", "pi_values_sample.csv"), "pi.csv", {})
    assert r["activations"] == 1241
    assert any("PI" in n for n in r["notes"])


def test_settings_from_the_page_are_used():
    path = os.path.join(ROOT, "sample", "alarm_log_sample.csv")
    a = bridge.analyze_file(path, "x.csv", {"flood_threshold": "10"})
    b = bridge.analyze_file(path, "x.csv", {"flood_threshold": "100"})
    flood = lambda r: next(k["display"] for k in r["kpis"] if k["name"] == "Time in flood")  # noqa: E731
    assert flood(a) != flood(b)


def test_bad_file_gives_a_readable_error(tmp_path):
    p = tmp_path / "bad.csv"
    p.write_text("a,b\n1,2\n")
    with pytest.raises(ValueError):
        bridge.analyze_file(str(p), "bad.csv", {})


def test_downloads(tmp_path):
    bridge.analyze_file(os.path.join(ROOT, "sample", "alarm_log_sample.csv"), "s.csv", {})
    for make in (bridge.make_excel, bridge.make_worksheet, bridge.make_pdf):
        assert os.path.getsize(make()) > 1000


def _offline_files(out):
    """Everything the installed app keeps for offline use. One missing file would stop it installing."""
    sw = open(os.path.join(out, "sw.js"), encoding="utf-8").read()
    shell = re.search(r"const SHELL = \[(.*?)\]", sw, re.S).group(1)
    icons = json.load(open(os.path.join(out, "manifest.webmanifest")))["icons"]
    return [f for f in re.findall(r'"([^"]+)"', shell) if f != "./"] + [i["src"] for i in icons]


def test_built_site_has_every_file(tmp_path):
    out = build_site.build(str(tmp_path / "site"))
    files = json.load(open(os.path.join(out, "files.json")))
    for f in files + ["index.html", "app.js", "sample/alarm_log_sample.csv"] + _offline_files(out):
        assert os.path.exists(os.path.join(out, f)), f
    for f in files:  # the browser has no desktop window toolkit
        assert "tkinter" not in open(os.path.join(out, f), encoding="utf-8").read(), f


HEAD = "Time,Tag,State\n"
ROWS = [("2026-11-02 00:01", "A", "Raised"), ("2026-11-02 00:05", "A", "Cleared"), ("2026-11-03 03:05", "B", "Raised")]


def _run(tmp_path, data, **opts):
    p = tmp_path / "log.csv"
    p.write_bytes(data if isinstance(data, bytes) else data.encode())
    return bridge.analyze_file(str(p), "log.csv", opts)


@pytest.mark.parametrize("sep", [",", ";", "\t"])
@pytest.mark.parametrize("encoding", ["utf-8", "utf-8-sig", "utf-16", "cp1252"])
def test_other_separators_and_encodings(tmp_path, sep, encoding):
    text = "\n".join(sep.join(r) for r in [("Time", "Tag", "State")] + [(t, tag + "é", s) for t, tag, s in ROWS])
    assert _run(tmp_path, text.encode(encoding))["activations"] == 2


def test_day_first_dates(tmp_path):
    r = _run(tmp_path, "Time;Tag;State\n02.11.2026 00:01;A;Raised\n03.11.2026 00:05;A;Cleared\n")
    assert (r["start"], r["end"]) == ("2026-11-02 00:01", "2026-11-03 00:05")
    r = _run(tmp_path, HEAD + "12/11/2026 00:01,A,Raised\n13/11/2026 00:05,B,Raised\n")
    assert (r["start"], r["end"]) == ("2026-11-12 00:01", "2026-11-13 00:05")
    r = _run(tmp_path, HEAD + "11/12/2026 00:01,A,Raised\n11/13/2026 00:05,B,Raised\n")  # US dates stay US
    assert (r["start"], r["end"]) == ("2026-11-12 00:01", "2026-11-13 00:05")


def test_column_names_from_the_page(tmp_path):
    text = "Occurred,Point ID,What\n" + "\n".join(",".join(r) for r in ROWS)
    with pytest.raises(ValueError):
        _run(tmp_path, text)
    assert _run(tmp_path, text, col_time="Occurred", col_tag="Point ID", col_state="What")["activations"] == 2


@pytest.mark.parametrize("data, says", [
    (b"", "empty"), (b"PK\x03\x04rest", "Excel"), ("When,Thing\nx,y\n", "a time, an alarm name and a state"),
    (HEAD + "2026-11-02 00:01,A,Foo\n2026-11-02 00:05,A,Bar\n", "Settings")])
def test_errors_make_sense_on_the_page(tmp_path, data, says):
    with pytest.raises(ValueError, match=says) as e:
        _run(tmp_path, data)
    assert "--" not in str(e.value)


def test_log_without_priorities_is_not_a_pass(tmp_path):
    r = _run(tmp_path, HEAD + "\n".join(",".join(x) for x in ROWS))
    k = next(k for k in r["kpis"] if k["name"] == "High-priority share")
    assert (k["status"], k["display"]) == ("na", "n/a")
    for make in (bridge.make_excel, bridge.make_worksheet, bridge.make_pdf):
        assert os.path.getsize(make()) > 1000


def test_short_log_gets_a_note(tmp_path):
    r = _run(tmp_path, HEAD + "2026-11-02 00:01,A,Raised\n2026-11-02 02:01,B,Raised\n")
    assert any("less than a day" in n for n in r["notes"])


def test_matching_columns_and_state_words(tmp_path):
    p = tmp_path / "odd.csv"
    p.write_text("Occurred;Point ID;What\n2026-11-02 00:01;A;KOM\n2026-11-02 00:05;A;GEH\n2026-11-03 03:05;B;KOM\n")
    seen = bridge.peek(str(p))
    assert seen["columns"] == ["Occurred", "Point ID", "What"] and len(seen["rows"]) == 3
    assert {v["value"] for v in seen["values"]["What"]} == {"KOM", "GEH"}
    r = bridge.analyze_file(str(p), "odd.csv", {"col_time": "Occurred", "col_tag": "Point ID", "col_state": "What",
                                                "state_map": {"KOM": "ACTIVE", "GEH": "CLEARED"}})
    assert r["activations"] == 2 and r["data"]["pairs"][0] == [[60.0, 300.0]]


def test_unknown_columns_are_not_guessed_as_pi(tmp_path):
    p = tmp_path / "odd.csv"
    words = ["KOM", "GEH", "QUIT"]
    p.write_text("Occurred;Point ID;What;Class\n" + "".join(
        f"{1 + i % 5:02d}.11.2026 0{i % 9}:10;P{i % 4};{words[i % 3]};{1 + i % 3}\n" for i in range(60)))
    with pytest.raises(ValueError, match="which column"):
        bridge.analyze_file(str(p), "odd.csv", {})


def test_times_with_and_without_fractions(tmp_path):
    r = _run(tmp_path, HEAD + "2026-11-02 00:01:00,A,Raised\n2026-11-02 00:01:04.250,A,Cleared\n2026-11-03 03:05:00.5,B,Raised\n")
    assert r["activations"] == 2 and not r["notes"]


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node.js")
def test_empty_values_reach_the_page_as_null():
    """Pyodide turns None into undefined, and the page tests for null."""
    app = open(os.path.join(ROOT, "web", "app.js"), encoding="utf-8").read()
    code = re.search(r"function noUndefined\(x\) \{.*?\n\}", app, re.S).group(0)
    r = subprocess.run(["node", "-e", code + "console.log(JSON.stringify(noUndefined({a:undefined,b:[[1,undefined]],c:0,d:'',e:{f:undefined}})))"],
                       capture_output=True, text=True)
    assert json.loads(r.stdout) == {"a": None, "b": [[1, None]], "c": 0, "d": "", "e": {"f": None}}
