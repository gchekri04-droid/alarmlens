"""Glue between the web page and the alarmlens package, running in the browser (Pyodide).

The page writes the chosen file into Pyodide's in-memory file system and calls analyze_file().
Nothing is uploaded anywhere: the file, the analysis and the downloads all stay in the browser tab.
"""
import io
import os
import tempfile

from alarmlens.ai import rule_recommendations
from alarmlens.load import load_alarm_log, parse_priority_map
from alarmlens.metrics import analyze
from alarmlens.report import render

_last = {}


def _split(text):
    return [x.strip() for x in (text or "").split(",") if x.strip()] or None


def analyze_file(path, name, opts):
    """Analyze one alarm log. opts is a dict from the page; returns a dict the page can show."""
    opts = dict(opts or {})
    df = load_alarm_log(path, None, parse_priority_map(opts.get("priority_map") or None),
                        opts.get("format") or "auto",
                        _split(opts.get("alarm_values")), _split(opts.get("normal_values")))
    notes = []
    fmt = df.attrs.get("source_format")
    if fmt:
        notes.append(f"Read as {fmt} (PI import, not yet checked against a real PI export).")
        if df.attrs.get("pi_skipped"):
            seen = ", ".join(f"{k} x{v}" for k, v in df.attrs.get("pi_skipped_values", {}).items())
            notes.append(f"Skipped {df.attrs['pi_skipped']:,} values that are neither alarm nor normal: {seen}.")
        if df.attrs.get("pi_open_events"):
            notes.append(f"{df.attrs['pi_open_events']} event(s) have no end time, so they count as still active.")
    if df.attrs.get("dropped_rows"):
        notes.append(f"{df.attrs['dropped_rows']:,} row(s) had a time that could not be read and were skipped.")

    a = analyze(df,
                flood_threshold=int(opts.get("flood_threshold") or 10),
                stale_hours=float(opts.get("stale_hours") or 24),
                fleeting_s=float(opts.get("fleeting_s") or 5))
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
