"""Excel / PDF export and folder watching."""
import os
import shutil

import openpyxl

from alarmlens.ai import rule_recommendations
from alarmlens.export import to_excel, to_pdf
from alarmlens.load import load_alarm_log
from alarmlens.metrics import analyze
from alarmlens.watch import FolderWatcher, analyze_file, report_paths

SAMPLE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sample", "alarm_log_sample.csv")


def sample():
    a = analyze(load_alarm_log(SAMPLE))
    return a, rule_recommendations(a)


def test_excel_has_every_table(tmp_path):
    a, recs = sample()
    path = to_excel(a, recs, str(tmp_path / "r.xlsx"), "alarm_log_sample.csv")
    wb = openpyxl.load_workbook(path)
    assert wb.sheetnames[:6] == ["Summary", "Bad actors", "Chattering", "Stale", "Floods", "Consequential"]
    summary = [r for r in wb["Summary"].iter_rows(values_only=True)]
    assert ("Peak in 10 min", "61", "Action", "≤ 10") in summary
    top = list(wb["Bad actors"].iter_rows(values_only=True))
    assert top[1][:2] == ("CONV3_ACCUM_FULL", 266)


def test_pdf_is_written(tmp_path):
    a, recs = sample()
    path = to_pdf(a, recs, str(tmp_path / "r.pdf"), "alarm_log_sample.csv", sample=True)
    data = open(path, "rb").read()
    assert data.startswith(b"%PDF") and len(data) > 3000


def test_watcher_waits_for_file_to_finish_saving(tmp_path):
    shutil.copy(SAMPLE, tmp_path / "old.csv")
    w = FolderWatcher(str(tmp_path))
    assert w.check() == []                       # files already there are left alone
    new = tmp_path / "new.csv"
    new.write_text("Timestamp,Tag,Message,Priority,State\n")
    assert w.check() == []                       # first sight: maybe still saving
    with open(new, "a") as f:                    # still growing
        f.write("2026-01-01 00:00:00,T1,msg,High,Active\n")
    assert w.check() == []
    assert w.check() == [str(new)]               # unchanged since last check: ready
    assert w.check() == []                       # only once
    (tmp_path / "notes.txt").write_text("x")     # not a CSV: ignored
    assert w.check() == [] and w.check() == []


def test_analyze_file_writes_all_reports(tmp_path):
    csv = tmp_path / "line3.csv"
    shutil.copy(SAMPLE, csv)
    a, recs, written, problems = analyze_file(str(csv))
    folder, html, xlsx, pdf, sheet = report_paths(str(csv))
    assert problems == [] and written == [html, xlsx, pdf, sheet, os.path.join(folder, "trend.html")]
    assert all(os.path.getsize(p) > 0 for p in written)
    assert os.path.basename(folder) == "AlarmLens reports"
