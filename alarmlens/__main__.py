"""Command line:
    python -m alarmlens ALARM_LOG.csv [-o report.html] [--no-ai]
    python -m alarmlens ALARM_LOG.csv --excel --pdf    (also save the report as .xlsx and .pdf)
    python -m alarmlens compare BEFORE.csv AFTER.csv [-o compare.html]
    python -m alarmlens ALARM_LOG.csv --worksheet      (also save a rationalization worksheet .xlsx)
    python -m alarmlens split ALARM_LOG.csv [--col-area "Console"]  (one report per console / area)
    python -m alarmlens trend FOLDER                    (chart every KPI across the CSVs in FOLDER)
    python -m alarmlens watch FOLDER [--interval 10]   (analyze each new CSV saved into FOLDER)
"""
import argparse
import os
import sys
import webbrowser

from .ai import ai_summary, rule_recommendations
from .load import load_alarm_log, parse_priority_map
from .metrics import analyze
from .report import render

ICON = {"ok": "OK  ", "warn": "WARN", "bad": "BAD ", "na": "N/A "}


FIELDS = ("time", "tag", "message", "priority", "state", "area")


def _common(p):
    p.add_argument("--flood-threshold", type=int, default=10)
    p.add_argument("--stale-hours", type=float, default=24)
    p.add_argument("--fleeting-seconds", type=float, default=5,
                   help="an alarm that clears within this many seconds counts as fleeting (default 5)")
    p.add_argument("--priority-map", help='e.g. "1=High,2=Medium,3=Low"')
    p.add_argument("--format", default="auto", choices=["auto", "scada", "pi-values", "pi-events"],
                   help="what kind of export this is (default: detect it)")
    p.add_argument("--alarm-values", help='PI: values that mean "in alarm", e.g. "ALARM,HI,1"')
    p.add_argument("--normal-values", help='PI: values that mean "normal", e.g. "NORMAL,0"')
    for f in FIELDS:
        p.add_argument(f"--col-{f}", help=f"name of the {f} column, if not auto-detected")


def _load(path, args):
    split = lambda t: [x for x in (t or "").split(",") if x.strip()] or None  # noqa: E731
    df = load_alarm_log(path, _colmap(args), parse_priority_map(args.priority_map), args.format,
                        split(args.alarm_values), split(args.normal_values))
    fmt = df.attrs.get("source_format")
    if fmt:
        note = f"Read as {fmt} (PI import, not yet checked against a real PI export)."
        if df.attrs.get("pi_skipped"):
            seen = ", ".join(f"{k} x{v}" for k, v in df.attrs.get("pi_skipped_values", {}).items())
            note += f"\n  Skipped {df.attrs['pi_skipped']:,} values that are neither alarm nor normal: {seen}"
        if df.attrs.get("pi_open_events"):
            note += f"\n  {df.attrs['pi_open_events']} event(s) have no end time, so they count as still active."
        print(note)
    return df


def _colmap(args):
    return {f: getattr(args, f"col_{f}") for f in FIELDS if getattr(args, f"col_{f}")}


def _analyze_kw(args):
    return {"flood_threshold": args.flood_threshold, "stale_hours": args.stale_hours,
            "fleeting_s": args.fleeting_seconds}


def split_main(argv):
    from .split import write_split

    p = argparse.ArgumentParser(prog="alarmlens split",
                                description="One report per operator console / area, plus an overview page.")
    p.add_argument("csv", help="plant-wide alarm log export (CSV) with an area or console column")
    p.add_argument("-o", "--output", help="folder for the reports (default: '<file> by area' next to the CSV)")
    p.add_argument("--open", action="store_true", help="open the overview page in your browser")
    p.add_argument("--sample", action="store_true", help="label the reports as sample data")
    p.add_argument("--excel", action="store_true", help="also save an Excel workbook per area")
    p.add_argument("--pdf", action="store_true", help="also save a PDF per area")
    p.add_argument("--worksheet", action="store_true", help="also save a rationalization worksheet per area")
    _common(p)
    args = p.parse_args(argv)
    out = args.output or os.path.splitext(args.csv)[0] + " by area"
    try:
        df = _load(args.csv, args)
        index, results, problems = write_split(df, out, os.path.basename(args.csv), args.sample, args.excel,
                                               args.pdf, args.worksheet, **_analyze_kw(args))
    except (ValueError, FileNotFoundError) as e:
        print(f"Error: {e}", file=sys.stderr)
        return 1
    print(f"\nAlarmLens · {len(results)} areas\n")
    for area, a in results:
        bad = [k.name for k in a.kpis if k.status == "bad"
               and not (k.name == "Top-10 share of load" and a.settings["distinct_tags"] <= 10)]
        print(f"  {area:<28} {a.total_activations:>7,} activations   "
              + (f"action: {', '.join(bad)}" if bad else "no KPI needs action"))
    for prob in problems:
        print("  not saved: " + prob)
    print(f"\nOverview written: {os.path.abspath(index)}")
    if args.open:
        webbrowser.open("file://" + os.path.abspath(index))
    return 0


def compare_main(argv):
    from .compare import compare, render_compare, summary_lines, tag_changes

    p = argparse.ArgumentParser(prog="alarmlens compare",
                                description="Compare two alarm logs (before and after a change).")
    p.add_argument("before", help="alarm log before the change (CSV)")
    p.add_argument("after", help="alarm log after the change (CSV)")
    p.add_argument("-o", "--output", default="alarmlens_compare.html", help="HTML report path")
    p.add_argument("--open", action="store_true", help="open the report in your browser")
    p.add_argument("--sample", action="store_true", help="label the report as sample data")
    p.add_argument("--flood-threshold", type=int, default=10)
    p.add_argument("--priority-map", help='e.g. "1=High,2=Medium,3=Low"')
    args = p.parse_args(argv)
    pmap = parse_priority_map(args.priority_map)
    try:
        before, after = load_alarm_log(args.before, None, pmap), load_alarm_log(args.after, None, pmap)
        ab = analyze(before, flood_threshold=args.flood_threshold)
        aa = analyze(after, flood_threshold=args.flood_threshold)
    except (ValueError, FileNotFoundError) as e:
        print(f"Error: {e}", file=sys.stderr)
        return 1
    rows = compare(ab, aa)
    print("\nAlarmLens · before / after\n")
    for line in summary_lines(rows):
        print("  " + line)
    reduced, increased, gone, new = tag_changes(before, after, ab, aa)
    with open(args.output, "w", encoding="utf-8") as f:
        f.write(render_compare(ab, aa, rows, reduced, increased, gone, new,
                               os.path.basename(args.before), os.path.basename(args.after), args.sample))
    print(f"\nReport written: {os.path.abspath(args.output)}")
    if args.open:
        webbrowser.open("file://" + os.path.abspath(args.output))
    return 0


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] == "compare":
        return compare_main(argv[1:])
    if argv and argv[0] == "split":
        return split_main(argv[1:])
    if argv and argv[0] == "trend":
        from .history import trend_main
        return trend_main(argv[1:])
    if argv and argv[0] == "watch":
        from .watch import watch_main
        return watch_main(argv[1:])
    p = argparse.ArgumentParser(prog="alarmlens", description="Analyze a SCADA alarm log CSV.")
    p.add_argument("csv", help="alarm log export (CSV)")
    p.add_argument("-o", "--output", default="alarmlens_report.html", help="HTML report path")
    p.add_argument("--no-ai", action="store_true", help="skip the local AI summary")
    p.add_argument("--model", default="llama3.2", help="Ollama model (default llama3.2)")
    p.add_argument("--open", action="store_true", help="open the report in your browser")
    p.add_argument("--sample", action="store_true", help="label the report as sample data")
    p.add_argument("--excel", action="store_true", help="also save the report as an Excel workbook (.xlsx)")
    p.add_argument("--pdf", action="store_true", help="also save the report as a PDF")
    p.add_argument("--worksheet", action="store_true", help="also save a rationalization worksheet (.xlsx)")
    _common(p)
    args = p.parse_args(argv)

    try:
        df = _load(args.csv, args)
        a = analyze(df, **_analyze_kw(args))
    except (ValueError, FileNotFoundError) as e:
        print(f"Error: {e}", file=sys.stderr)
        return 1

    print(f"\nAlarmLens · {a.total_activations:,} activations · {a.start:%Y-%m-%d} → {a.end:%Y-%m-%d}\n")
    for k in a.kpis:
        print(f"  [{ICON[k.status]}] {k.name:<22} {k.display:>9}   target: {k.target}")
    recs = rule_recommendations(a)
    ai_text, note = (None, "AI summary skipped (--no-ai).")
    if not args.no_ai:
        print("\nAsking the local AI for a summary (Ollama)...")
        ai_text, note = ai_summary(a, model=args.model)
        if note:
            print("  " + note)
    with open(args.output, "w", encoding="utf-8") as f:
        f.write(render(a, recs, ai_text, note, os.path.basename(args.csv), args.sample))
    print(f"\nReport written: {os.path.abspath(args.output)}")
    stem = os.path.splitext(args.output)[0]
    if args.excel:
        from .export import to_excel
        print(f"Excel written:  {os.path.abspath(to_excel(a, recs, stem + '.xlsx', os.path.basename(args.csv)))}")
    if args.pdf:
        from .export import to_pdf
        path = to_pdf(a, recs, stem + ".pdf", os.path.basename(args.csv), args.sample, ai_text)
        print(f"PDF written:    {os.path.abspath(path)}")
    if args.worksheet:
        from .worksheet import write_worksheet
        path = write_worksheet(a, stem + "_worksheet.xlsx", os.path.basename(args.csv))
        print(f"Worksheet:      {os.path.abspath(path)}")
    if args.open:
        webbrowser.open("file://" + os.path.abspath(args.output))
    return 0


if __name__ == "__main__":
    sys.exit(main())
