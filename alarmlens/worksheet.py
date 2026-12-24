"""Rationalization worksheet: turn the analysis into a fix list a team can work through.

    rows = build_worksheet(a)                      # DataFrame, one row per alarm worth reviewing
    write_worksheet(a, "worksheet.xlsx", "log.csv")

AlarmLens fills in what the log can tell: how often each alarm came in, whether it chatters,
clears within seconds, stays on for days, follows another alarm, is slow to be acknowledged, or
shows up during floods, and a suggested first step. The team fills in what only people who know
the process can: cause, consequence, operator action, time to respond, the new priority and the
decision. Those are commonly used rationalization fields; adapt them to your site's alarm philosophy.
"""
import datetime

import pandas as pd

FACT_COLS = ["Tag", "Message", "Current priority", "Activations", "% of load", "Chattering bursts",
             "Fleeting", "Stale (hours on)", "In floods", "Usually follows", "Median ack (min)",
             "Never acknowledged", "Why it is on this list", "Suggested first step"]
TEAM_COLS = ["Cause", "Consequence if no action", "Operator action", "Time to respond",
             "Proposed priority", "Decision", "Proposed change", "Owner", "Change control ref", "Status"]
CHOICES = {"Proposed priority": ["High", "Medium", "Low", "Not an alarm"],
           "Decision": ["Keep as is", "Modify", "Remove", "Investigate"],
           "Status": ["Open", "In review", "Approved", "Done"]}

HOW_TO = [
    "How to use this worksheet",
    "",
    "1. Each row is an alarm worth reviewing, worst first. The grey columns come from the alarm log.",
    "2. With operations, maintenance and process engineering, fill in the yellow columns for each row.",
    "3. Ask for every alarm: what is the cause, what happens if nobody acts, what exactly should the "
    "operator do, and how long do they have? If there is no operator action, it should not be an alarm.",
    "4. Base the proposed priority on the consequence and the time to respond.",
    "5. Pick a decision from the list, describe the change, and give it an owner.",
    "6. Every change goes through your site's change control before it is made. In regulated "
    "plants, assess the validation impact too.",
    "7. After the changes, export a new log and run:  python -m alarmlens compare before.csv after.csv",
    "",
    "These columns are commonly used in alarm rationalization (ISA-18.2 / EEMUA 191 style). "
    "Adapt them to your site's alarm philosophy.",
    "AlarmLens suggestions are a starting point for the team, not a decision.",
]


def _n(count, word):
    return f"{count} {word}" + ("" if count == 1 else "s")


def build_worksheet(a, max_tags=20):
    """One row per alarm worth reviewing, worst first. Returns a DataFrame with FACT_COLS + TEAM_COLS."""
    ts = a.tag_stats.set_index("tag") if not a.tag_stats.empty else pd.DataFrame()
    chat = a.chattering.set_index("tag")["bursts"] if not a.chattering.empty else pd.Series(dtype=int)
    fleet = a.fleeting.set_index("tag") if not a.fleeting.empty else pd.DataFrame()
    stale = a.stale.set_index("tag")["hours_active"] if not a.stale.empty else pd.Series(dtype=float)
    follows = {}
    for _, r in a.consequential.iterrows():  # strongest leader per follower (table is sorted)
        follows.setdefault(r["follower"], (r["leader"], r["confidence_pct"]))
    r = a.response
    per = r.get("per_tag") if r.get("has_acks") else None
    resp = per.set_index("tag") if per is not None and not per.empty else pd.DataFrame()
    overall_min = (r["median_s"] / 60) if r.get("median_s") else None
    slow, missed = set(), set()  # slow compared with the rest of this log / often never acknowledged
    for tag, row in resp.iterrows():
        if overall_min and pd.notna(row["median_min"]) and row["median_min"] > 2 * overall_min:
            slow.add(tag)
        if row["unacked"] >= max(2, 0.1 * row["activations"]):
            missed.add(tag)
    slow |= missed
    slow_order = [t for t in (r.get("slowest", pd.DataFrame()).get("tag", [])) if t in slow]
    slow_order += sorted(slow - set(slow_order))
    rank = {t: i + 1 for i, t in enumerate(a.top10["tag"])}

    order = []
    for tags in (list(a.top10["tag"]), list(chat.index), list(fleet.index), list(stale.index),
                 list(follows), slow_order):
        for t in tags:
            if t not in order:
                order.append(t)
    order = order[:max_tags]

    rows = []
    for tag in order:
        st = ts.loc[tag] if tag in ts.index else None
        acts = int(st["count"]) if st is not None else 0
        why, steps = [], []
        if tag in chat.index:
            why.append(f"Chattering ({_n(int(chat[tag]), 'burst')})")
            steps.append("Add a deadband or on/off delay, or check the sensor")
        if tag in fleet.index:
            why.append(f"Fleeting ({int(fleet.loc[tag, 'fleeting'])} cleared within "
                       f"{a.settings.get('fleeting_s', 5):g} s)")
            if "Add a deadband or on/off delay, or check the sensor" not in steps:
                steps.append("Add an on-delay or deadband, or check the sensor")
        if tag in follows:
            lead, pct = follows[tag]
            why.append(f"Follows {lead} ({pct:.0f}% of the time)")
            steps.append(f"Consider suppressing it while {lead} is active, or first-out grouping")
        if tag in stale.index:
            why.append(f"Stale (on {stale[tag]:.0f} h)")
            steps.append("Confirm it is still valid: fix the cause, or shelve it through a "
                         "documented process with an owner")
        med = resp.loc[tag, "median_min"] if tag in resp.index else None
        unacked = int(resp.loc[tag, "unacked"]) if tag in resp.index else None
        if tag in slow and tag not in missed:
            why.append(f"Slow to acknowledge (median {med:.0f} min, log median {overall_min:.0f} min)")
        if tag in missed:
            why.append(f"Often not acknowledged ({unacked} of {int(resp.loc[tag, 'activations'])})")
        if tag in slow:
            steps.append("Confirm the operator has a real action; if not, remove or demote it")
        if tag in rank:
            why.insert(0, f"Top-10 bad actor (#{rank[tag]}, {st['share_pct']:.1f}% of load)")
            if not steps:
                steps.append("Confirm each activation needs an operator action; re-check the "
                             "setpoint, delay and priority")
        in_flood = int(st["in_flood"]) if st is not None else 0
        if in_flood:
            why.append(f"In flood episodes ({_n(in_flood, 'activation')})")
        rows.append({
            "Tag": tag,
            "Message": st["message"] if st is not None else "",
            "Current priority": st["priority"] if st is not None else "",
            "Activations": acts,
            "% of load": float(st["share_pct"]) if st is not None else 0.0,
            "Chattering bursts": int(chat[tag]) if tag in chat.index else 0,
            "Fleeting": int(fleet.loc[tag, "fleeting"]) if tag in fleet.index else 0,
            "Stale (hours on)": float(stale[tag]) if tag in stale.index else None,
            "In floods": in_flood,
            "Usually follows": f"{follows[tag][0]} ({follows[tag][1]:.0f}%)" if tag in follows else "",
            "Median ack (min)": float(med) if med is not None and pd.notna(med) else None,
            "Never acknowledged": unacked,
            "Why it is on this list": "; ".join(why),
            "Suggested first step": "".join(step + ". " for step in steps).strip(),
            **{c: "" for c in TEAM_COLS},
        })
    return pd.DataFrame(rows, columns=FACT_COLS + TEAM_COLS)


def write_worksheet(a, path, source, max_tags=20):
    """Save the worksheet as a formatted Excel file with drop-down lists. Returns the path."""
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation

    df = build_worksheet(a, max_tags)
    with pd.ExcelWriter(path, engine="openpyxl") as xw:
        df.to_excel(xw, sheet_name="Worksheet", index=False, startrow=2)
        pd.DataFrame({"x": HOW_TO}).to_excel(xw, sheet_name="How to use", index=False, header=False)
        ws = xw.book["Worksheet"]
        ws["A1"] = (f"AlarmLens rationalization worksheet · {source} · "
                    f"{a.start:%Y-%m-%d} to {a.end:%Y-%m-%d} · created {datetime.datetime.now():%Y-%m-%d}")
        ws["A1"].font = Font(bold=True, size=12)
        ws["A2"] = "Grey columns: from the alarm log.  Yellow columns: for the team to fill in."
        grey, yellow = PatternFill("solid", fgColor="E8EEF3"), PatternFill("solid", fgColor="FFF4C2")
        wrap = Alignment(wrap_text=True, vertical="top")
        n_fact, last = len(FACT_COLS), len(df) + 3
        widths = {"Tag": 26, "Message": 34, "Why it is on this list": 46, "Suggested first step": 46,
                  "Cause": 28, "Consequence if no action": 28, "Operator action": 28, "Proposed change": 30}
        for i, name in enumerate(df.columns, 1):
            col = ws.cell(row=3, column=i).column_letter
            head = ws.cell(row=3, column=i)
            head.font = Font(bold=True)
            head.fill = grey if i <= n_fact else yellow
            head.alignment = wrap
            ws.column_dimensions[col].width = widths.get(name, 14)
            for r in range(4, last + 1):
                c = ws.cell(row=r, column=i)
                c.alignment = wrap
                if i > n_fact:
                    c.fill = yellow
            if name in CHOICES and len(df):
                dv = DataValidation(type="list", formula1='"' + ",".join(CHOICES[name]) + '"', allow_blank=True)
                ws.add_data_validation(dv)
                dv.add(f"{col}4:{col}{last}")
        ws.freeze_panes = "C4"
        xw.book["How to use"].column_dimensions["A"].width = 120
        xw.book["How to use"]["A1"].font = Font(bold=True, size=12)
    return path
