"""The web app runs the same alarmlens code in the browser; check its glue and the built site."""
import json
import os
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


def test_built_site_has_every_file(tmp_path):
    out = build_site.build(str(tmp_path / "site"))
    files = json.load(open(os.path.join(out, "files.json")))
    for f in files + ["index.html", "app.js", "sample/alarm_log_sample.csv"]:
        assert os.path.exists(os.path.join(out, f)), f
    for f in files:  # the browser has no desktop window toolkit
        assert "tkinter" not in open(os.path.join(out, f), encoding="utf-8").read(), f
