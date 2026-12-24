"""Glue between the web page and the alarmlens package, running in the browser (Pyodide).

The page writes the chosen file into Pyodide's in-memory file system and calls analyze_file().
Nothing is uploaded anywhere: the file, the analysis and the downloads all stay in the browser tab.
"""
import io
import os
import re
import tempfile

import pandas as pd

from alarmlens.ai import rule_recommendations
from alarmlens.load import load_alarm_log, normalize_state, parse_priority_map, preview_table
from alarmlens.metrics import analyze
from alarmlens.report import render

_last = {}


def _split(text):
    return [x.strip() for x in (text or "").split(",") if x.strip()] or None


def peek(path):
    """What the "match your columns" panel shows: the headers, a few rows, a first guess, and the
    different values of each column that could be the alarm state."""
    raw, guess = preview_table(path)
    values = {}
    for c in raw.columns:
        found = raw[c].dropna().astype(str).str.strip().value_counts()
        if len(found) <= 40:
            values[c] = [{"value": v, "count": int(n), "guess": normalize_state(v)} for v, n in found.head(15).items()]
    return {"columns": [str(c) for c in raw.columns], "guess": guess, "values": values,
            "rows": [[("" if v != v else str(v)) for v in r] for r in raw.head(3).itertuples(index=False)]}


def page_data(df, a):
    """The log in the compact shape the page replays: per tag, [on, off] pairs in seconds from the
    first 10-minute slot. off is None when no clear was seen before the next activation."""
    t0 = a.per_10min.index[0]
    ev = df[df["state"].isin(["ACTIVE", "CLEARED"])]
    stats = a.tag_stats.set_index("tag")
    chat = dict(zip(a.chattering["tag"], a.chattering["bursts"]))
    fleet = a.fleeting.set_index("tag")
    stale = dict(zip(a.stale["tag"], a.stale["hours_active"]))
    per = a.response["per_tag"].set_index("tag")
    groups = {t: g for t, g in ev.groupby("tag", sort=False)}
    tags, pairs = [], []
    for tag, st in stats.iterrows():
        g = groups[tag]
        secs = ((g["time"] - t0).dt.total_seconds()).round(3).tolist()
        out = []
        for sec, state in zip(secs, g["state"]):
            if state == "ACTIVE":
                out.append([sec, None])
            elif out and out[-1][1] is None:
                out[-1][1] = sec
        pairs.append(out)
        ack = per.loc[tag] if tag in per.index else None
        med = None if ack is None or ack["median_min"] != ack["median_min"] else float(ack["median_min"])
        tags.append({
            "tag": tag, "message": str(st["message"]), "priority": st["priority"], "count": int(st["count"]),
            "bursts": int(chat.get(tag, 0)), "in_flood": int(st["in_flood"]),
            "fleeting": int(fleet.loc[tag, "fleeting"]) if tag in fleet.index else 0,
            "stale_hours": float(stale[tag]) if tag in stale else None,
            "ack_min": med, "unacked": None if ack is None else int(ack["unacked"])})
    for tag, hours in stale.items():  # stale alarms always came in at some point, so they are in stats
        assert tag in stats.index, tag
    r = a.response
    return {
        "t0": int((t0 - pd.Timestamp(0)).total_seconds()), "bins": len(a.per_10min), "tags": tags, "pairs": pairs,
        "settings": {k: a.settings[k] for k in ("flood_threshold", "chatter_count", "chatter_window_s",
                                                "stale_hours", "fleeting_s")},
        "follows": [{"first": x["leader"], "then": x["follower"], "times": int(x["times"]),
                     "pct": float(x["confidence_pct"]), "delay_s": float(x["median_delay_s"])}
                    for _, x in a.consequential.iterrows()],
        "floods": [{"start_s": int((x["start"] - t0).total_seconds()), "minutes": int(x["minutes"]),
                    "alarms": int(x["alarms"]), "peak": int(x["peak"])} for _, x in a.floods.iterrows()],
        "priority": {k: float(v) for k, v in a.priority_mix.items()},
        "response": {k: r.get(k) for k in ("has_acks", "median_s", "p90_s", "unacked_pct")},
    }


def _for_the_page(message):
    """The desktop messages point at command-line options; point at the page's Settings instead."""
    message = re.sub(r"Tell AlarmLens which one to use, e\.g\. --col-(\w+) \"Column Name\"\.",
                     r"AlarmLens needs a table with a time, an alarm name and a state.", message)
    return message.replace("Check which values mean 'in alarm' and 'normal' (--alarm-values / --normal-values).",
                           "For a PI export, open Settings and type the values that mean \"in alarm\" and "
                           "\"normal\". Then pick the file again.")


def analyze_file(path, name, opts):
    try:
        return _analyze_file(path, name, opts)
    except ValueError as e:
        raise ValueError(_for_the_page(str(e))) from None


def compare_file(path, name, opts):
    """A second log, from after the change. The first one stays the log that the downloads describe."""
    first = dict(_last)
    try:
        return analyze_file(path, name, opts)
    finally:
        _last.clear()
        _last.update(first)


def _analyze_file(path, name, opts):
    """Analyze one alarm log. opts is a dict from the page; returns a dict the page can show."""
    opts = dict(opts or {})
    columns = {f: opts.get("col_" + f) for f in ("time", "tag", "state", "priority", "message") if opts.get("col_" + f)}
    fmt = opts.get("format") or "auto"
    if columns and fmt == "auto":  # naming the columns means it is a plain alarm table
        fmt = "scada"
    df = load_alarm_log(path, columns, parse_priority_map(opts.get("priority_map") or None), fmt,
                        _split(opts.get("alarm_values")), _split(opts.get("normal_values")),
                        dict(opts.get("state_map") or {}) or None)
    notes = []
    fmt = df.attrs.get("source_format")
    if fmt and (opts.get("format") or "auto") == "auto" and df.attrs.get("pi_skipped", 0) > 4 * len(df):
        # Almost nothing in it was an alarm value, so this is more likely another system's alarm list.
        raise ValueError("AlarmLens could not tell which column is which. If this is a PI export, open Settings "
                         "and choose the file type.")
    if fmt:
        notes.append(f"Read as {fmt} (PI import, not yet checked against a real PI export).")
        if df.attrs.get("pi_skipped"):
            seen = ", ".join(f"{k} x{v}" for k, v in df.attrs.get("pi_skipped_values", {}).items())
            notes.append(f"Skipped {df.attrs['pi_skipped']:,} values that are neither alarm nor normal: {seen}.")
        if df.attrs.get("pi_open_events"):
            n = df.attrs["pi_open_events"]
            notes.append(f"{n:,} events have no end time, so they count as still active." if n > 1
                         else "1 event has no end time, so it counts as still active.")
    if df.attrs.get("dropped_rows"):
        notes.append(f"{df.attrs['dropped_rows']:,} row(s) had a time that could not be read and were skipped.")

    a = analyze(df,
                flood_threshold=int(opts.get("flood_threshold") or 10),
                stale_hours=float(opts.get("stale_hours") or 24),
                fleeting_s=float(opts.get("fleeting_s") or 5))
    hours = (a.end - a.start).total_seconds() / 3600
    if hours < 24:
        notes.append(f"This log covers less than a day ({f"about {hours:.1f} hours" if hours >= 1 else "under an hour"}), so alarms per day is "
                     "scaled up from that. Treat it as a rough number.")
    recs = rule_recommendations(a)
    sample = bool(opts.get("sample"))
    note = "AI summary is not available in the web app (it needs the free local AI on your own PC)."
    html = render(a, recs, None, note, name, sample)
    _last.clear()
    _last.update(a=a, recs=recs, name=name, sample=sample)
    return {
        "html": html,
        "activations": int(a.total_activations),
        "start": f"{a.start:%Y-%m-%d %H:%M}",
        "end": f"{a.end:%Y-%m-%d %H:%M}",
        "kpis": [{"name": k.name, "display": k.display, "status": k.status, "target": k.target} for k in a.kpis],
        "notes": notes,
        "data": page_data(df, a),
        "recommendations": recs,
    }


OUT = "/tmp" if os.path.isdir("/tmp") else tempfile.gettempdir()  # /tmp in the browser


def _stem():
    return os.path.splitext(_last["name"])[0] or "alarm_log"


def make_excel():
    from alarmlens.export import to_excel
    path = os.path.join(OUT, f"{_stem()}_alarmlens.xlsx")
    to_excel(_last["a"], _last["recs"], path, _last["name"])
    return path


def make_worksheet():
    from alarmlens.worksheet import write_worksheet
    path = os.path.join(OUT, f"{_stem()}_worksheet.xlsx")
    write_worksheet(_last["a"], path, _last["name"])
    return path


def make_pdf():
    from alarmlens.export import to_pdf
    path = os.path.join(OUT, f"{_stem()}_alarmlens.pdf")
    to_pdf(_last["a"], _last["recs"], path, _last["name"], _last["sample"], None)
    return path


def read_bytes(path):
    with open(path, "rb") as f:
        return io.BytesIO(f.read()).getvalue()
