"""Fleeting alarms, rationalization worksheet, split by area, KPI trend."""
import io
import os
import shutil

import openpyxl
import pandas as pd
import pytest

from alarmlens.__main__ import main
from alarmlens.history import append_history, trend_main, update_trend
from alarmlens.load import load_alarm_log
from alarmlens.metrics import analyze, find_fleeting
from alarmlens.split import render_index, split_by_area, write_split
from alarmlens.worksheet import FACT_COLS, TEAM_COLS, build_worksheet, write_worksheet

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAMPLE = os.path.join(ROOT, "sample", "alarm_log_sample.csv")
AFTER = os.path.join(ROOT, "sample", "alarm_log_sample_after.csv")


def log(rows, header="Timestamp,Tag,Message,Priority,State"):
    return load_alarm_log(io.StringIO(header + "\n" + "\n".join(rows)))


# ---------- fleeting alarms ----------
def test_fleeting_counts_alarms_that_clear_within_seconds():
    rows = []
    for m in range(4):  # FAST clears after 2 s, four times; SLOW after 2 minutes
        rows += [f"2026-01-01 00:{m:02d}:00,FAST,f,Low,Active", f"2026-01-01 00:{m:02d}:02,FAST,f,Low,Cleared",
                 f"2026-01-01 00:{m:02d}:10,SLOW,s,Low,Active", f"2026-01-01 00:{m + 2:02d}:10,SLOW,s,Low,Cleared"]
    rows.sort()
    fl = find_fleeting(log(rows), seconds=5)
    assert list(fl["tag"]) == ["FAST"]
    assert fl.loc[0, "fleeting"] == 4 and fl.loc[0, "fleeting_pct"] == 100.0 and fl.loc[0, "median_on_s"] == 2.0


def test_fleeting_ignores_an_alarm_that_comes_back_before_clearing():
    rows = ["2026-01-01 00:00:00,T,t,Low,Active", "2026-01-01 00:00:01,T,t,Low,Active",
            "2026-01-01 00:00:02,T,t,Low,Active", "2026-01-01 00:10:00,T,t,Low,Cleared"]
    assert find_fleeting(log(rows), seconds=5, min_count=1).empty


def test_sample_fleeting_is_the_chattering_reject_bin():
    a = analyze(load_alarm_log(SAMPLE))
    assert list(a.fleeting["tag"]) == ["INS3_REJECT_BIN_FULL"]
    assert analyze(load_alarm_log(AFTER)).fleeting.empty  # fixed in the "after" log


# ---------- rationalization worksheet ----------
def test_worksheet_rows_and_reasons():
    a = analyze(load_alarm_log(SAMPLE))
    ws = build_worksheet(a)
    assert list(ws.columns) == FACT_COLS + TEAM_COLS
    assert ws.loc[0, "Tag"] == "CONV3_ACCUM_FULL" and ws["Tag"].is_unique
    row = ws.set_index("Tag")
    assert "Fleeting" in row.loc["INS3_REJECT_BIN_FULL", "Why it is on this list"]
    assert row.loc["TUN1_BELT_SPEED_DEV", "Usually follows"].startswith("TUN1_HOT_ZONE_TEMP_LO")
    assert "suppressing it while TUN1_HOT_ZONE_TEMP_LO" in row.loc["TUN1_BELT_SPEED_DEV", "Suggested first step"]
    assert row.loc["RAB3_DOOR_BYPASS", "Stale (hours on)"] > 24
    assert (ws[TEAM_COLS] == "").all().all()  # the team's columns start empty
    assert len(build_worksheet(a, max_tags=5)) == 5


def test_worksheet_excel_has_dropdowns_and_instructions(tmp_path):
    a = analyze(load_alarm_log(SAMPLE))
    path = write_worksheet(a, str(tmp_path / "w.xlsx"), "alarm_log_sample.csv")
    wb = openpyxl.load_workbook(path)
    assert wb.sheetnames == ["Worksheet", "How to use"]
    ws = wb["Worksheet"]
    assert ws.cell(row=3, column=1).value == "Tag" and ws.cell(row=4, column=1).value == "CONV3_ACCUM_FULL"
    lists = {dv.formula1 for dv in ws.data_validations.dataValidation}
    assert '"Keep as is,Modify,Remove,Investigate"' in lists
    assert "change control" in " ".join(str(c.value) for c in wb["How to use"]["A"])


# ---------- split by area ----------
def test_split_by_area_grades_each_console():
    df = load_alarm_log(SAMPLE)
    res = split_by_area(df)
    assert [r[0] for r in res] == ["Filling line 3", "Wash and depyro", "Utilities"]
    assert sum(a.total_activations for _, a in res) == analyze(df).total_activations
    page = render_index(res, ["a.html", "b.html", "c.html"], "x.csv")
    assert page.count("n/a") >= 3  # top-10 share is meaningless for areas with 10 or fewer tags


def test_split_needs_an_area_column():
    with pytest.raises(ValueError, match="area"):
        split_by_area(log(["2026-01-01 00:00:00,T,t,Low,Active"]))


def test_wrong_column_name_is_a_clear_error():
    with pytest.raises(ValueError, match="no column called 'Console'"):
        load_alarm_log(SAMPLE, {"area": "Console"})


def test_write_split_and_cli(tmp_path):
    out = tmp_path / "areas"
    index, res, problems = write_split(load_alarm_log(SAMPLE), str(out), "s.csv", worksheet=True)
    assert problems == [] and os.path.exists(index)
    assert {"Filling_line_3.html", "Utilities_worksheet.xlsx"} <= set(os.listdir(out))
    assert main(["split", SAMPLE, "-o", str(tmp_path / "cli")]) == 0
    assert main(["split", SAMPLE, "--col-area", "Nope", "-o", str(tmp_path / "x")]) == 1


# ---------- trend ----------
def test_history_replaces_a_reanalyzed_file(tmp_path):
    a = analyze(load_alarm_log(SAMPLE))
    append_history(str(tmp_path), a, "week1.csv")
    hist = append_history(str(tmp_path), a, "week1.csv")
    assert len(hist) == 1 and hist.loc[0, "Peak in 10 min"] == 61
    b = analyze(load_alarm_log(AFTER))
    path = update_trend(str(tmp_path), b, "week2.csv")
    hist = pd.read_csv(tmp_path / "history.csv", parse_dates=["start"])
    assert sorted(hist["source"]) == ["week1.csv", "week2.csv"]
    assert hist["start"].is_monotonic_increasing  # ordered by period start
    assert "Peak in 10 min" in open(path, encoding="utf-8").read()


def test_trend_command_reads_a_folder(tmp_path):
    shutil.copy(SAMPLE, tmp_path / "a.csv")
    shutil.copy(AFTER, tmp_path / "b.csv")
    (tmp_path / "notes.csv").write_text("not,an,alarm,log\n1,2,3,4\n")
    assert trend_main([str(tmp_path)]) == 0
    hist = pd.read_csv(tmp_path / "AlarmLens reports" / "history.csv")
    assert sorted(hist["source"]) == ["a.csv", "b.csv"]


def test_cli_worksheet_flag(tmp_path):
    out = tmp_path / "r.html"
    assert main([SAMPLE, "-o", str(out), "--no-ai", "--worksheet", "--fleeting-seconds", "2"]) == 0
    assert os.path.exists(tmp_path / "r_worksheet.xlsx")
