"""Read alarm history exported from a PI System historian (AVEVA, formerly OSIsoft).

NOT YET CHECKED AGAINST A REAL PI EXPORT. Built from the general shape of PI data as publicly
documented. Sites set PI up differently, so check the result and use the options below when it
doesn't match.

Two shapes are understood:

1. PI point values: each alarm is a PI point (tag) whose value changes between an alarm state and a
   normal state, for example ALARM / NORMAL or 1 / 0.
     long:  one row per value:   Tag, Timestamp, Value
     wide:  a time column and one column per PI point
   A change from normal to alarm is an activation; alarm to normal is a clear. Values that are
   neither (for example PI system states such as "I/O Timeout", "Comm Fail" or "Shutdown") are
   skipped and counted. Use alarm_values / normal_values to match your site's state words.

2. Event Frames: one row per event, with a start and an end time
     Name, Start Time, End Time  (+ optional Primary Element, Template, Severity)
   The start is the activation and the end the clear. An event with no end time is still active.

    df = load_pi(raw_dataframe, kind="auto")          # kind: "auto", "values" or "events"
"""
import pandas as pd

from .load import to_times

ALARM_VALUES = {"alarm", "active", "in alarm", "hi", "hihi", "hi hi", "lo", "lolo", "lo lo", "high", "low",
                "high high", "low low", "trip", "tripped", "fault", "1", "1.0", "true"}
NORMAL_VALUES = {"normal", "ok", "inactive", "clear", "cleared", "rtn", "return to normal", "no alarm",
                 "0", "0.0", "false"}
# Event Frame severities, from most to least severe, mapped onto AlarmLens priorities
SEVERITY = {"critical": "High", "major": "High", "minor": "Medium", "warning": "Medium",
            "information": "Low", "none": "Unmapped"}

COLS = {
    "tag": ["tag", "pi point", "pipoint", "point", "point name", "tag name", "name", "attribute"],
    "time": ["timestamp", "time", "time stamp", "date", "datetime", "date time"],
    "value": ["value", "digital state", "state", "status"],
    "start": ["start time", "starttime", "start", "start date"],
    "end": ["end time", "endtime", "end", "end date"],
    "element": ["primary element", "primaryelement", "element", "primary referenced element"],
    "template": ["template", "event frame template"],
    "severity": ["severity"],
    "area": ["area", "console", "unit", "plant area", "process area"],
}


def _find(columns, key):
    lower = {str(c).strip().lower(): c for c in columns}
    for alias in COLS[key]:
        if alias in lower:
            return lower[alias]
    return None


def detect(raw):
    """'events', 'values', 'wide' or None (not a PI-shaped export)."""
    if _find(raw.columns, "start") is not None and _find(raw.columns, "end") is not None:
        return "events"
    has_time = _find(raw.columns, "time") is not None
    if has_time and _find(raw.columns, "tag") is not None and _find(raw.columns, "value") is not None:
        return "values"
    first = raw.columns[0] if len(raw.columns) > 1 else None
    if first is not None and len(raw) and pd.to_datetime(raw[first].head(20), errors="coerce").notna().mean() > 0.8:
        others = [c for c in raw.columns[1:] if _find([c], "tag") is None]
        if others:
            return "wide"
    return None


def _out(rows, area=None):
    df = pd.DataFrame(rows, columns=["time", "tag", "message", "priority", "state"])
    if area is not None:
        df["area"] = area
    return df


def from_values(raw, alarm_values=None, normal_values=None, wide=False):
    """PI point values -> normalized alarm events (ACTIVE on normal->alarm, CLEARED on alarm->normal)."""
    alarm = {v.strip().lower() for v in (alarm_values or ALARM_VALUES)}
    normal = {v.strip().lower() for v in (normal_values or NORMAL_VALUES)}
    if wide:
        tcol = raw.columns[0]
        long = raw.melt(id_vars=[tcol], var_name="tag", value_name="value").rename(columns={tcol: "time"})
        area = None
    else:
        cols = {k: _find(raw.columns, k) for k in ("tag", "time", "value", "area")}
        long = pd.DataFrame({"tag": raw[cols["tag"]], "time": raw[cols["time"]], "value": raw[cols["value"]]})
        area = raw[cols["area"]] if cols["area"] is not None else None
        if area is not None:
            long["area"] = area.fillna("(no area)").astype(str).str.strip()
    long["time"], utc = to_times(long["time"])
    long = long.dropna(subset=["time", "value"])
    long["tag"] = long["tag"].astype(str).str.strip()
    v = long["value"].astype(str).str.strip().str.lower()
    long["kind"] = v.map(lambda x: "A" if x in alarm else "N" if x in normal else None)
    skipped = long["kind"].isna()
    skipped_values = long.loc[skipped, "value"].astype(str).str.strip().value_counts().head(10).to_dict()
    long = long[~skipped].sort_values(["tag", "time"], kind="stable")
    prev = long.groupby("tag")["kind"].shift()
    changes = long[long["kind"] != prev]          # only real transitions; repeated values are ignored
    changes = changes[~((changes["kind"] == "N") & prev[changes.index].isna())]  # first value normal: no event
    rows = pd.DataFrame({"time": changes["time"], "tag": changes["tag"],
                         "message": changes["tag"], "priority": "Unmapped",
                         "state": changes["kind"].map({"A": "ACTIVE", "N": "CLEARED"})})
    if "area" in changes:
        rows["area"] = changes["area"]
    rows = rows.sort_values("time", kind="stable").reset_index(drop=True)
    rows.attrs["pi_times_utc"] = utc
    rows.attrs["pi_skipped"] = int(skipped.sum())
    rows.attrs["pi_skipped_values"] = skipped_values
    return rows


def from_events(raw):
    """PI Event Frames -> normalized alarm events (ACTIVE at start, CLEARED at end)."""
    c = {k: _find(raw.columns, k) for k in ("tag", "start", "end", "element", "template", "severity", "area")}
    name = raw[c["tag"]].astype(str).str.strip() if c["tag"] is not None else pd.Series("event", index=raw.index)
    if c["element"] is not None and c["template"] is not None:
        tag = raw[c["element"]].astype(str).str.strip() + " | " + raw[c["template"]].astype(str).str.strip()
    elif c["element"] is not None:
        tag = raw[c["element"]].astype(str).str.strip()
    else:
        tag = name
    pri = (raw[c["severity"]].astype(str).str.strip().str.lower().map(SEVERITY).fillna("Unmapped")
           if c["severity"] is not None else pd.Series("Unmapped", index=raw.index))
    start, utc1 = to_times(raw[c["start"]])
    end, utc2 = to_times(raw[c["end"]])
    # some tools write a far-future end time for events that are still open
    end = end.where(end.isna() | (end.dt.year < 9000))
    base = pd.DataFrame({"tag": tag, "message": name, "priority": pri})
    if c["area"] is not None:
        base["area"] = raw[c["area"]].fillna("(no area)").astype(str).str.strip()
    act = base.assign(time=start, state="ACTIVE")
    clr = base.assign(time=end, state="CLEARED")
    rows = pd.concat([act, clr.dropna(subset=["time"])], ignore_index=True)
    rows = rows.dropna(subset=["time"]).sort_values(["time", "state"], kind="stable").reset_index(drop=True)
    cols = ["time", "tag", "message", "priority", "state"] + (["area"] if "area" in rows else [])
    rows = rows[cols]
    rows.attrs["pi_open_events"] = int(end.isna().sum())
    rows.attrs["pi_times_utc"] = utc1 or utc2
    return rows


def load_pi(raw, kind="auto", alarm_values=None, normal_values=None):
    """kind: "auto" (detect), "values" (PI point values, long or wide) or "events" (Event Frames)."""
    if kind == "events":
        shape = "events"
    elif kind == "values":
        long = _find(raw.columns, "tag") is not None and _find(raw.columns, "value") is not None
        shape = "values" if long else ("wide" if detect(raw) == "wide" else None)
    else:
        shape = detect(raw)
    if shape == "events":
        df = from_events(raw)
    elif shape in ("values", "wide"):
        df = from_values(raw, alarm_values, normal_values, wide=shape == "wide")
    else:
        raise ValueError("This doesn't look like a PI export. Expected Tag, Timestamp and Value columns, "
                         "a time column with one column per PI point, or Event Frames with Start Time and "
                         f"End Time. Columns in the file: {list(raw.columns)}.")
    df.attrs["source_format"] = {"events": "PI Event Frames", "values": "PI point values",
                                 "wide": "PI point values (one column per point)"}[shape]
    return df
