"""Split a plant-wide alarm log by operator console / area and grade each one on its own.

    python -m alarmlens split plant_log.csv [--col-area "Console"] [--excel] [--pdf] [--worksheet] [--open]

The ISA-18.2 / EEMUA 191 style benchmarks are per operator position, so a log that mixes several
consoles looks worse (or better) than any one operator's experience. This writes one report per area
plus an overview page comparing them.
"""
import html
import os
import re

from .metrics import analyze

STATUS_LABEL = {"ok": "OK", "warn": "Watch", "bad": "Action", "na": "Not measured"}


def split_by_area(df, **analyze_kw):
    """[(area, Analysis)] for every area with at least one activation, busiest first."""
    if "area" not in df.columns:
        raise ValueError("No area / console column found. Tell AlarmLens which column holds it, "
                         'e.g. --col-area "Console".')
    out = []
    for area, part in df.groupby("area", sort=False):
        if (part["state"] == "ACTIVE").any():
            out.append((area, analyze(part.reset_index(drop=True), **analyze_kw)))
    if not out:
        raise ValueError("No alarm activations found in any area.")
    return sorted(out, key=lambda x: -x[1].total_activations)


def safe_name(text):
    return re.sub(r"[^A-Za-z0-9_-]+", "_", str(text)).strip("_") or "area"


def render_index(results, links, source, sample=False):
    """Overview page: one row per area, one column per KPI, coloured by status."""
    e = html.escape
    names = [k.name for k in results[0][1].kpis]
    head = "".join(f"<th>{e(n)}</th>" for n in names)
    rows = []
    for (area, a), link in zip(results, links):
        few = a.settings.get("distinct_tags", 99) <= 10
        cells, bad = [], 0
        for k in a.kpis:
            if few and k.name == "Top-10 share of load":  # always 100% with 10 or fewer tags
                cells.append('<td title="Not meaningful with 10 or fewer alarm tags">n/a</td>')
                continue
            bad += k.status == "bad"
            cells.append(f'<td class="{k.status}" title="{e(k.target)}">{e(k.display)}'
                         f'<small>{STATUS_LABEL[k.status]}</small></td>')
        cells = "".join(cells)
        rows.append(f'<tr><th scope="row"><a href="{e(link)}">{e(area)}</a></th>'
                    f"<td>{a.total_activations:,}</td><td>{bad}</td>{cells}</tr>")
    first = min(a.start for _, a in results)
    last = max(a.end for _, a in results)
    banner = ('<p class="sample">Sample data: a fictional filling line generated for demonstration. '
              "Not from any real plant.</p>") if sample else ""
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AlarmLens by area</title>
<style>
:root{{--bg:#f3f7f4;--card:#fff;--line:#d9e0ea;--fg:#14202e;--mu:#5b6b80;--ac:#0f7a4f;--ok:#1a7f4b;--warn:#a86400;--bad:#c2362b;
--okb:#e3f4ea;--warnb:#fdf0dc;--badb:#fbe5e3;color-scheme:light}}
@media (prefers-color-scheme:dark){{:root{{--bg:#04110c;--card:#0a1f17;--line:#1d3a2d;--fg:#e3e9f1;--mu:#9db3a6;--ac:#3ddc97;
--ok:#4cc985;--warn:#f0b04e;--bad:#f07468;--okb:#13301f;--warnb:#3a2a10;--badb:#3d1917;color-scheme:dark}}}}
*{{box-sizing:border-box}}body{{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 "Segoe UI",system-ui,sans-serif}}
.w{{max-width:1200px;margin:0 auto;padding:28px 18px 48px;display:grid;gap:20px}}h1{{margin:0;font-size:1.7rem}}
.meta,.note{{color:var(--mu);font-size:.9rem;margin:0}}.sample{{background:var(--warnb);color:var(--warn);padding:8px 12px;border-radius:8px;margin:10px 0 0;font-size:.9rem}}
.tw{{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:10px}}
table{{border-collapse:collapse;width:100%;font-size:.88rem}}th,td{{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}}
thead th{{color:var(--mu);font-weight:600}}td{{font-variant-numeric:tabular-nums}}a{{color:var(--ac)}}
td small{{display:block;font-size:.72rem;font-weight:600}}td.ok{{background:var(--okb)}}td.ok small{{color:var(--ok)}}
td.warn{{background:var(--warnb)}}td.warn small{{color:var(--warn)}}td.bad{{background:var(--badb)}}td.bad small{{color:var(--bad)}}
</style></head><body><div class="w">
<header><h1>AlarmLens · by area</h1>
<p class="meta">{e(source)} · {first:%d %b %Y} → {last:%d %b %Y} · {len(results)} areas</p>{banner}</header>
<p class="note">Benchmarks apply per operator position, so each area is graded on its own. Click an area for its full report. Top-10 share shows n/a for an area with 10 or fewer alarm tags, where it is always 100%.</p>
<div class="tw"><table><thead><tr><th>Area</th><th>Activations</th><th>KPIs needing action</th>{head}</tr></thead>
<tbody>{"".join(rows)}</tbody></table></div>
<p class="note">Benchmarks are approximate, paraphrased from commonly cited ISA-18.2 / EEMUA 191 guidance. Confirm against the standard and your site alarm philosophy.</p>
</div></body></html>"""


def write_split(df, out_dir, source, sample=False, excel=False, pdf=False, worksheet=False, **analyze_kw):
    """Write one report per area and an index.html into out_dir. Returns (index path, results, problems)."""
    from .ai import rule_recommendations
    from .report import render

    results = split_by_area(df, **analyze_kw)
    os.makedirs(out_dir, exist_ok=True)
    links, problems, used = [], [], set()
    for area, a in results:
        stem = safe_name(area)
        while stem in used:  # two areas that only differ in punctuation
            stem += "_"
        used.add(stem)
        recs = rule_recommendations(a)
        with open(os.path.join(out_dir, stem + ".html"), "w", encoding="utf-8") as f:
            f.write(render(a, recs, None, "AI summary not requested.", f"{source} · {area}", sample))
        links.append(stem + ".html")
        extras = []
        if excel:
            from .export import to_excel
            path = os.path.join(out_dir, stem + ".xlsx")
            extras.append((to_excel, (a, recs, path, f"{source} · {area}"), path))
        if pdf:
            from .export import to_pdf
            path = os.path.join(out_dir, stem + ".pdf")
            extras.append((to_pdf, (a, recs, path, f"{source} · {area}", sample), path))
        if worksheet:
            from .worksheet import write_worksheet
            path = os.path.join(out_dir, stem + "_worksheet.xlsx")
            extras.append((write_worksheet, (a, path, f"{source} · {area}"), path))
        for fn, args, path in extras:
            try:
                fn(*args)
            except Exception as e:  # e.g. an old file still open in Excel
                problems.append(f"{os.path.basename(path)}: {e}")
    index = os.path.join(out_dir, "index.html")
    with open(index, "w", encoding="utf-8") as f:
        f.write(render_index(results, links, source, sample))
    return index, results, problems
