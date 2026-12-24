"""Before/after comparison: prove that alarm-management work actually reduced the load.

Rates are normalized per day, so the two logs can cover different lengths of time.
"""
import html

import pandas as pd

from .report import STATUS_LABEL

def _e(x):
    return html.escape(str(x))


def _per_day(a):
    days = max((a.end - a.start).total_seconds() / 86400, 1 / 144)
    return days


def tag_changes(before, after, a_before, a_after, top=10):
    """Activations per day for every tag, before and after, sorted by biggest reduction."""
    def rates(df, a):
        act = df[df["state"] == "ACTIVE"]
        return act.groupby("tag").size() / _per_day(a)

    rb, ra = rates(before, a_before), rates(after, a_after)
    t = pd.DataFrame({"before_per_day": rb, "after_per_day": ra}).fillna(0.0)
    t["change_per_day"] = t["after_per_day"] - t["before_per_day"]
    t = t.round(1).rename_axis("tag").reset_index()
    reduced = t[t["change_per_day"] < 0].sort_values("change_per_day", kind="stable").head(top)
    increased = t[t["change_per_day"] > 0].sort_values("change_per_day", ascending=False, kind="stable").head(top)
    gone = sorted(t[(t["before_per_day"] > 0) & (t["after_per_day"] == 0)]["tag"])
    new = sorted(t[(t["before_per_day"] == 0) & (t["after_per_day"] > 0)]["tag"])
    increased = increased.assign(change_per_day=increased["change_per_day"].map(lambda v: f"+{v}"))
    return reduced.reset_index(drop=True), increased.reset_index(drop=True), gone, new


def compare(a_before, a_after):
    """KPI table: name, before, after, change %, statuses, and whether it improved."""
    rows = []
    for kb, ka in zip(a_before.kpis, a_after.kpis):
        if kb.value:
            pct = (ka.value - kb.value) / kb.value * 100
        else:
            pct = 0.0 if not ka.value else None
        na = "na" in (kb.status, ka.status)  # one of the logs can't measure this KPI
        improved = not na and ka.value < kb.value  # every AlarmLens KPI is "lower is better"
        rows.append({"kpi": kb.name, "before": kb.display, "after": ka.display, "change_pct": pct,
                     "status_before": kb.status, "status_after": ka.status,
                     "improved": improved, "same": na or ka.value == kb.value, "na": na})
    return rows


def _change_text(r):
    if r.get("na"):
        return "not measured"
    if r["same"]:
        return "no change"
    if r["change_pct"] is None:
        return "new"
    sign = "−" if r["change_pct"] < 0 else "+"
    return f"{sign}{abs(r['change_pct']):.0f}%"


def summary_lines(rows):
    better = [r for r in rows if r["improved"]]
    worse = [r for r in rows if not r["improved"] and not r["same"]]
    lines = [f"{r['kpi']}: {r['before']} → {r['after']} ({_change_text(r)})" for r in better]
    lines += [f"Got worse: {r['kpi']}: {r['before']} → {r['after']} ({_change_text(r)})" for r in worse]
    return lines


def _table(df, cols, headers):
    if df.empty:
        return '<p class="none">None.</p>'
    head = "".join(f"<th>{_e(h)}</th>" for h in headers)
    body = "".join("<tr>" + "".join(f"<td>{_e(r[c])}</td>" for c in cols) + "</tr>" for _, r in df.iterrows())
    return f'<div class="tw"><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>'


def render_compare(a_before, a_after, rows, reduced, increased, gone, new,
                   before_name="before", after_name="after", sample=False):
    cards = []
    for r in rows:
        cls = "same" if r["same"] else ("ok" if r["improved"] else "bad")
        cards.append(
            f'<div class="kpi {cls}"><span class="kn">{_e(r["kpi"])}</span>'
            f'<b>{_e(r["before"])} <i>→</i> {_e(r["after"])}</b>'
            f'<span class="ch">{_e(_change_text(r))}</span>'
            f'<span class="tg">{STATUS_LABEL[r["status_before"]]} → {STATUS_LABEL[r["status_after"]]}</span></div>')
    n_better = sum(r["improved"] for r in rows)
    n_worse = sum((not r["improved"]) and (not r["same"]) for r in rows)
    load = next(r for r in rows if r["kpi"] == "Alarms per day")
    head = (f"{n_better} of {len(rows)} KPIs improved" + (f", {n_worse} got worse" if n_worse else "")
            + f". Alarm load {load['before']} → {load['after']} per day.")
    chips = lambda xs: ("".join(f'<span class="chip">{_e(x)}</span>' for x in xs)
                        if xs else '<p class="none">None.</p>')
    banner = ('<p class="sample">Sample data: two fictional logs for the same fictional filling line. '
              'Not from any real plant.</p>') if sample else ""
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AlarmLens Before / After</title>
<style>
:root{{--bg:#f3f7f4;--card:#fff;--line:#d9e0ea;--fg:#14202e;--mu:#5b6b80;--ac:#0f7a4f;--ok:#1a7f4b;--bad:#c2362b;--warnb:#fdf0dc;--warn:#a86400;color-scheme:light}}
@media (prefers-color-scheme:dark){{:root{{--bg:#04110c;--card:#0a1f17;--line:#1d3a2d;--fg:#e3e9f1;--mu:#9db3a6;--ac:#3ddc97;--ok:#4cc985;--bad:#f07468;--warnb:#3a2a10;--warn:#f0b04e;color-scheme:dark}}}}
*{{box-sizing:border-box}}body{{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 "Segoe UI",system-ui,sans-serif}}
.w{{max-width:1000px;margin:0 auto;padding:28px 18px 48px;display:grid;grid-template-columns:minmax(0,1fr);gap:24px}}
h1{{margin:0;font-size:1.7rem}}h2{{margin:0 0 12px;font-size:1.1rem}}.meta{{color:var(--mu);font-size:.9rem;margin:4px 0 0}}
.lead{{font-size:1.15rem;font-weight:600;margin:10px 0 0}}
.sample{{background:var(--warnb);color:var(--warn);padding:8px 12px;border-radius:8px;margin:10px 0 0;font-size:.9rem}}
.kpis{{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}}
.kpi{{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--mu);border-radius:8px;padding:12px 14px;display:grid;gap:2px}}
.kpi.ok{{border-left-color:var(--ok)}}.kpi.bad{{border-left-color:var(--bad)}}
.kn{{font-size:.82rem;color:var(--mu)}}.kpi b{{font-size:1.3rem;font-variant-numeric:tabular-nums}}.kpi i{{color:var(--mu);font-style:normal}}
.ch{{font-weight:700;font-size:.9rem}}.ok .ch{{color:var(--ok)}}.bad .ch{{color:var(--bad)}}.same .ch{{color:var(--mu)}}
.tg{{font-size:.75rem;color:var(--mu)}}
section{{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px}}
.tw{{overflow-x:auto}}table{{border-collapse:collapse;width:100%;font-size:.9rem}}
th,td{{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}}th{{color:var(--mu);font-weight:600}}td{{font-variant-numeric:tabular-nums}}
.none{{color:var(--mu);margin:0}}.two{{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}}@media(max-width:700px){{.two{{grid-template-columns:minmax(0,1fr)}}}}
.chip{{display:inline-block;border:1px solid var(--line);border-radius:999px;padding:2px 10px;margin:0 6px 6px 0;font-size:.85rem}}
footer{{color:var(--mu);font-size:.8rem}}
</style></head><body><div class="w">
<header><h1>AlarmLens · Before / After</h1>
<p class="meta">Before: {_e(before_name)} · {a_before.start:%d %b %Y} → {a_before.end:%d %b %Y} · {a_before.total_activations:,} activations</p>
<p class="meta">After: {_e(after_name)} · {a_after.start:%d %b %Y} → {a_after.end:%d %b %Y} · {a_after.total_activations:,} activations</p>
<p class="lead">{_e(head)}</p>{banner}</header>
<div class="kpis">{"".join(cards)}</div>
<section><h2>Biggest reductions (activations per day)</h2>{_table(reduced, ["tag","before_per_day","after_per_day","change_per_day"], ["Tag","Before / day","After / day","Change"])}</section>
<section><h2>Got worse (activations per day)</h2>{_table(increased, ["tag","before_per_day","after_per_day","change_per_day"], ["Tag","Before / day","After / day","Change"])}</section>
<div class="two">
<section><h2>Stopped alarming</h2>{chips(gone)}</section>
<section><h2>New since before</h2>{chips(new)}</section>
</div>
<footer>Rates are per day so logs of different lengths compare fairly. A lower alarm count is only an improvement if no
alarm the operator needs was removed: check every change against your alarm philosophy and change control. Generated by AlarmLens.</footer>
</div></body></html>"""
