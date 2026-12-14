"""KPI history: is the alarm system getting better or worse over time?

Each analyzed log adds one row to history.csv (period, activations and every KPI). trend.html
charts each KPI across those logs. The folder watcher keeps both up to date by itself; to build
them from a folder of old exports in one go:

    python -m alarmlens trend "D:\\Alarm exports" [--open]
"""
import html
import os

import pandas as pd

HISTORY = "history.csv"
TREND = "trend.html"
COLOUR = {"ok": "var(--ok)", "warn": "var(--warn)", "bad": "var(--bad)"}


def history_row(a, source):
    row = {"source": source, "start": a.start, "end": a.end, "activations": a.total_activations}
    for k in a.kpis:
        row[k.name] = round(float(k.value), 2)
        row[k.name + " status"] = k.status
    return row


def append_history(folder, a, source):
    """Add (or replace) this log's row in folder/history.csv. Returns the history DataFrame."""
    path = os.path.join(folder, HISTORY)
    new = pd.DataFrame([history_row(a, source)])
    if os.path.exists(path):
        old = pd.read_csv(path, parse_dates=["start", "end"])
        new = pd.concat([old[old["source"] != source], new], ignore_index=True)
    new = new.sort_values("start", kind="stable").reset_index(drop=True)
    new.to_csv(path, index=False)
    return new


def _chart(hist, name, targets, width=360, height=130):
    pad_l, pad_r, pad_t, pad_b = 40, 10, 12, 22
    w, h = width - pad_l - pad_r, height - pad_t - pad_b
    vals = hist[name].astype(float).tolist()
    stats = hist.get(name + " status", pd.Series(["ok"] * len(vals))).tolist()
    top = max(max(vals), 1e-9) * 1.15
    n = len(vals)
    xs = [pad_l + (w / 2 if n == 1 else i * w / (n - 1)) for i in range(n)]
    ys = [pad_t + h - v / top * h for v in vals]
    line = " ".join(f"{x:.1f},{y:.1f}" for x, y in zip(xs, ys))
    dots = "".join(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="4" style="fill:{COLOUR.get(s, "var(--mu)")}">'
                   f"<title>{html.escape(str(src))}: {v:g}</title></circle>"
                   for x, y, v, s, src in zip(xs, ys, vals, stats, hist["source"]))
    step = 1 if n <= 12 else n // 8  # keep date labels from overlapping
    def anchor(i):  # keep the first and last date inside the chart
        return "start" if i == 0 and n > 1 else "end" if i == n - 1 and n > 1 else "middle"
    labels = "".join(f'<text class="ax" x="{x:.1f}" y="{height - 6}" text-anchor="{anchor(i)}">{d:%d %b}</text>'
                     for i, (x, d) in enumerate(zip(xs, hist["start"])) if i % step == 0 or i == n - 1)
    peak = max(vals)
    peak_y = pad_t + h - peak / top * h
    axis = (f'<text class="ax" x="{pad_l - 6}" y="{peak_y + 4:.1f}" text-anchor="end">{peak:g}</text>'
            f'<text class="ax" x="{pad_l - 6}" y="{pad_t + h + 4}" text-anchor="end">0</text>'
            f'<line class="grid" x1="{pad_l}" x2="{width - pad_r}" y1="{pad_t + h}" y2="{pad_t + h}"/>')
    target = html.escape(targets.get(name, ""))
    first, last = vals[0], vals[-1]
    change = "" if n < 2 else f' · {first:g} → {last:g}'
    return (f'<section><h2>{html.escape(name)}</h2><p class="t">{target}{change}</p>'
            f'<svg viewBox="0 0 {width} {height}" role="img" aria-label="{html.escape(name)} over time">'
            f'{axis}<polyline class="ln" points="{line}"/>{dots}{labels}</svg></section>')


def render_trend(hist, targets=None, title="AlarmLens trend"):
    """hist: DataFrame from append_history. targets: {kpi name: target text}."""
    targets = targets or {}
    names = [c for c in hist.columns
             if c not in ("source", "start", "end", "activations") and not c.endswith(" status")]
    charts = "".join(_chart(hist, n, targets) for n in names)
    rows = "".join(f"<tr><td>{html.escape(str(r['source']))}</td><td>{r['start']:%d %b %Y}</td>"
                   f"<td>{r['end']:%d %b %Y}</td><td>{int(r['activations']):,}</td></tr>"
                   for _, r in hist.iterrows())
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<style>
:root{{--bg:#f3f7f4;--card:#fff;--line:#d9e0ea;--fg:#14202e;--mu:#5b6b80;--ac:#0f7a4f;--ok:#1a7f4b;--warn:#a86400;--bad:#c2362b;color-scheme:light}}
@media (prefers-color-scheme:dark){{:root{{--bg:#04110c;--card:#0a1f17;--line:#1d3a2d;--fg:#e3e9f1;--mu:#9db3a6;--ac:#3ddc97;
--ok:#4cc985;--warn:#f0b04e;--bad:#f07468;color-scheme:dark}}}}
*{{box-sizing:border-box}}body{{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 "Segoe UI",system-ui,sans-serif}}
.w{{max-width:1100px;margin:0 auto;padding:28px 18px 48px;display:grid;gap:18px}}h1{{margin:0;font-size:1.7rem}}h2{{margin:0;font-size:1rem}}
.meta,.t,.note{{color:var(--mu);font-size:.85rem;margin:2px 0 8px}}
.grid2{{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:14px}}
section{{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px}}
svg{{width:100%;height:auto;display:block}}.ln{{fill:none;stroke:var(--ac);stroke-width:2}}.ax{{fill:var(--mu);font-size:11px}}.grid{{stroke:var(--line)}}
table{{border-collapse:collapse;width:100%;font-size:.88rem}}th,td{{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}}th{{color:var(--mu)}}
</style></head><body><div class="w">
<header><h1>{html.escape(title)}</h1><p class="meta">{len(hist)} alarm logs · {hist['start'].min():%d %b %Y} → {hist['end'].max():%d %b %Y}</p>
<p class="note">Each dot is one analyzed log, coloured green (within benchmark), amber (watch) or red (action). Lower is better for every KPI.</p></header>
<div class="grid2">{charts}</div>
<section><h2>Logs included</h2><table><thead><tr><th>File</th><th>From</th><th>To</th><th>Activations</th></tr></thead><tbody>{rows}</tbody></table></section>
<p class="note">Compare logs from the same console and of similar length. Benchmarks are approximate, paraphrased from commonly cited ISA-18.2 / EEMUA 191 guidance.</p>
</div></body></html>"""


def update_trend(folder, a, source):
    """Add this analysis to folder/history.csv and rewrite folder/trend.html. Returns the trend path."""
    hist = append_history(folder, a, source)
    path = os.path.join(folder, TREND)
    with open(path, "w", encoding="utf-8") as f:
        f.write(render_trend(hist, {k.name: k.target for k in a.kpis}))
    return path


def trend_main(argv):
    import argparse
    import webbrowser

    from .load import load_alarm_log
    from .metrics import analyze
    from .watch import REPORTS_DIR

    p = argparse.ArgumentParser(prog="alarmlens trend",
                                description="Chart the alarm KPIs across every alarm-log CSV in a folder.")
    p.add_argument("folder", help="folder with alarm-log CSV exports, one per period")
    p.add_argument("--open", action="store_true", help="open the trend page in your browser")
    p.add_argument("--flood-threshold", type=int, default=10)
    args = p.parse_args(argv)
    if not os.path.isdir(args.folder):
        print(f"Error: folder not found: {args.folder}")
        return 1
    out = os.path.join(args.folder, REPORTS_DIR)
    os.makedirs(out, exist_ok=True)
    if os.path.exists(os.path.join(out, HISTORY)):
        os.remove(os.path.join(out, HISTORY))  # rebuild from the files that are there now
    path, done = None, 0
    for name in sorted(os.listdir(args.folder)):
        if not name.lower().endswith(".csv"):
            continue
        try:
            a = analyze(load_alarm_log(os.path.join(args.folder, name)), flood_threshold=args.flood_threshold)
        except Exception as e:
            print(f"  skipped {name}: {e}")
            continue
        path = update_trend(out, a, name)
        done += 1
        print(f"  {name}: {a.start:%d %b %Y} → {a.end:%d %b %Y}, {a.total_activations:,} activations")
    if not done:
        print("Error: no alarm-log CSV files could be analyzed in that folder.")
        return 1
    print(f"\nTrend written: {os.path.abspath(path)}")
    if args.open:
        webbrowser.open("file://" + os.path.abspath(path))
    return 0
