"""Watch a folder and analyze every new alarm-log CSV as soon as it has finished saving.

    python -m alarmlens watch "D:\\Alarm exports" [--interval 10] [--flood-threshold 10]

CSV files already in the folder when watching starts are left alone; only new or changed ones are analyzed.
A file is analyzed once its size has stopped changing between two checks, so a half-written export is
never read. Reports (HTML, Excel, PDF and a rationalization worksheet) go into an "AlarmLens reports"
folder inside the watched folder, which also keeps history.csv and trend.html: every KPI across all the
logs analyzed so far.
"""
import os
import time

REPORTS_DIR = "AlarmLens reports"


class FolderWatcher:
    def __init__(self, folder):
        self.folder = folder
        self.seen = {}       # path -> (size, mtime) already handled
        self.pending = {}    # path -> (size, mtime) at the last check, waiting to stop changing
        self.seen.update(self._snapshot())  # what is there now is not "new"

    def _snapshot(self):
        out = {}
        try:
            names = os.listdir(self.folder)
        except OSError:
            return out
        for name in names:
            path = os.path.join(self.folder, name)
            if not name.lower().endswith(".csv") or name.startswith(("~", ".")) or not os.path.isfile(path):
                continue
            try:
                st = os.stat(path)
            except OSError:  # removed or locked between listdir and stat
                continue
            out[path] = (st.st_size, st.st_mtime)
        return out

    def check(self):
        """Return the CSV files that are new or changed and have finished saving since the last check."""
        ready = []
        for path, sig in self._snapshot().items():
            if self.seen.get(path) == sig:
                continue
            if self.pending.get(path) == sig and sig[0] > 0:  # unchanged since last check: done saving
                ready.append(path)
                self.seen[path] = sig
                self.pending.pop(path, None)
            else:
                self.pending[path] = sig
        return sorted(ready)


def report_paths(csv_path):
    folder = os.path.join(os.path.dirname(csv_path), REPORTS_DIR)
    stem = os.path.join(folder, os.path.splitext(os.path.basename(csv_path))[0])
    return folder, stem + "_report.html", stem + "_report.xlsx", stem + "_report.pdf", stem + "_worksheet.xlsx"


def analyze_file(csv_path, flood_threshold=10):
    """Analyze one CSV; write HTML, Excel, PDF and worksheet; update the trend.
    Returns (analysis, recommendations, paths written, problems)."""
    from .ai import rule_recommendations
    from .export import to_excel, to_pdf
    from .load import load_alarm_log
    from .metrics import analyze
    from .report import render

    a = analyze(load_alarm_log(csv_path), flood_threshold=flood_threshold)
    recs = rule_recommendations(a)
    from .history import update_trend
    from .worksheet import write_worksheet

    folder, html, xlsx, pdf, sheet = report_paths(csv_path)
    os.makedirs(folder, exist_ok=True)
    name = os.path.basename(csv_path)
    with open(html, "w", encoding="utf-8") as f:
        f.write(render(a, recs, None, "AI summary not requested.", name, False))
    written, problems = [html], []
    jobs = ((lambda p: to_excel(a, recs, p, name), xlsx), (lambda p: to_pdf(a, recs, p, name), pdf),
            (lambda p: write_worksheet(a, p, name), sheet), (lambda p: update_trend(folder, a, name), None))
    for job, path in jobs:
        try:
            written.append(job(path))
        except Exception as e:  # e.g. the old Excel file is open in Excel
            problems.append(f"{os.path.basename(path or 'trend.html')}: {e}")
    return a, recs, written, problems


def watch_main(argv):
    import argparse

    p = argparse.ArgumentParser(prog="alarmlens watch",
                                description="Analyze every new alarm-log CSV saved into a folder.")
    p.add_argument("folder", help="folder your SCADA exports are saved to")
    p.add_argument("--interval", type=float, default=10, help="seconds between checks (default 10)")
    p.add_argument("--flood-threshold", type=int, default=10)
    args = p.parse_args(argv)
    if not os.path.isdir(args.folder):
        print(f"Error: folder not found: {args.folder}")
        return 1
    w = FolderWatcher(args.folder)
    print(f"Watching {os.path.abspath(args.folder)} for new alarm-log CSV files. Press Ctrl+C to stop.")
    try:
        while True:
            time.sleep(args.interval)
            for path in w.check():
                stamp = time.strftime("%H:%M:%S")
                try:
                    a, _, written, problems = analyze_file(path, args.flood_threshold)
                except Exception as e:
                    print(f"[{stamp}] {os.path.basename(path)}: couldn't analyze ({e})")
                    continue
                bad = [k.name for k in a.kpis if k.status == "bad"]
                print(f"[{stamp}] {os.path.basename(path)}: {a.total_activations:,} activations, "
                      f"{len(bad)} KPI(s) need action" + (f" ({', '.join(bad)})" if bad else ""))
                print("          reports: " + ", ".join(os.path.basename(x) for x in written))
                for prob in problems:
                    print("          not saved: " + prob)
    except KeyboardInterrupt:
        print("Stopped watching.")
    return 0
