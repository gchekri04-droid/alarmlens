"""PI System import (fictional data shaped like PI exports)."""
import io
import os

import pandas as pd
import pytest

from alarmlens.__main__ import main
from alarmlens.load import load_alarm_log
from alarmlens.metrics import analyze

S = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sample")


def f(text):
    return io.StringIO(text)


def test_event_frames_match_the_scada_log():
    scada = analyze(load_alarm_log(os.path.join(S, "alarm_log_sample.csv")))
    df = load_alarm_log(os.path.join(S, "pi_events_sample.csv"))
    pi = analyze(df)
    assert df.attrs["source_format"] == "PI Event Frames"
    assert pi.total_activations == scada.total_activations
    assert [k.display for k in pi.kpis] == [k.display for k in scada.kpis]
    assert list(pi.stale["tag"]) == ["RAB3 | DOOR_BYPASS"]  # the event with no end time
    assert df.attrs["pi_open_events"] == 1


def test_point_values_long_and_wide():
    for name in ("pi_values_sample.csv", "pi_values_wide_sample.csv"):
        a = analyze(load_alarm_log(os.path.join(S, name)))
        assert list(a.chattering["tag"]) == ["INS3_REJECT_BIN_FULL"]
        assert list(a.fleeting["tag"]) == ["INS3_REJECT_BIN_FULL"]
        assert list(a.stale["tag"]) == ["RAB3_DOOR_BYPASS"]
    df = load_alarm_log(os.path.join(S, "pi_values_sample.csv"))
    assert df.attrs["pi_skipped_values"] == {"I/O Timeout": 6}


def test_only_changes_count():
    df = load_alarm_log(f("Tag,Timestamp,Value\n"
                          "P1,2026-01-01 00:00:00,NORMAL\n"     # starts normal: no event
                          "P1,2026-01-01 00:01:00,ALARM\n"
                          "P1,2026-01-01 00:01:30,ALARM\n"      # repeated value: ignored
                          "P1,2026-01-01 00:02:00,Comm Fail\n"  # PI system state: skipped
                          "P1,2026-01-01 00:03:00,NORMAL\n"
                          "P1,2026-01-01 00:04:00,1\n"))
    assert list(df["state"]) == ["ACTIVE", "CLEARED", "ACTIVE"]
    assert df.attrs["pi_skipped"] == 1


def test_site_specific_alarm_words():
    text = "Tag,Timestamp,Value\nP1,2026-01-01 00:00:00,BAD\nP1,2026-01-01 00:01:00,GOOD\n"
    with pytest.raises(ValueError, match="alarm-values"):
        load_alarm_log(f(text))
    df = load_alarm_log(f(text), alarm_values=["bad"], normal_values=["good"])
    assert list(df["state"]) == ["ACTIVE", "CLEARED"]


def test_scada_logs_are_still_read_as_scada():
    df = load_alarm_log(os.path.join(S, "alarm_log_sample.csv"))
    assert "source_format" not in df.attrs and (df["state"] == "ACK").any()


def test_not_a_pi_file():
    with pytest.raises(ValueError, match="'time' column"):          # neither SCADA nor PI
        load_alarm_log(f("Foo,Bar\nx,y\n"))
    with pytest.raises(ValueError, match="doesn't look like a PI export"):
        load_alarm_log(f("Foo,Bar\nx,y\n"), fmt="pi-values")


def test_cli_format_option(tmp_path, capsys):
    out = str(tmp_path / "r.html")
    assert main([os.path.join(S, "pi_events_sample.csv"), "-o", out, "--no-ai", "--format", "pi-events"]) == 0
    assert "PI Event Frames" in capsys.readouterr().out


def test_timestamps_with_a_time_zone():
    # PI Web API and many exports write ISO times with a zone, e.g. 2026-01-01T00:00:00Z
    df = load_alarm_log(f("Tag,Timestamp,Value\n"
                          "P1,2026-01-01T00:00:00Z,ALARM\nP1,2026-01-01T00:00:02Z,NORMAL\n"
                          "P1,2026-01-01T01:00:00+01:00,ALARM\n"))  # same moment as the first row, other offset
    assert df.attrs["times_utc"]
    assert [(str(t), st) for t, st in zip(df["time"], df["state"])] == [
        ("2026-01-01 00:00:00", "ACTIVE"), ("2026-01-01 00:00:02", "CLEARED")]  # the repeat adds nothing
    scada = load_alarm_log(f("Timestamp,Tag,State\n2026-01-01T09:00:00-05:00,T1,Active\n"
                             "2026-01-01T09:00:03-05:00,T1,Cleared\n"))
    a = analyze(scada)
    assert a.settings["times_utc"] and a.start == pd.Timestamp("2026-01-01 14:00:00")
