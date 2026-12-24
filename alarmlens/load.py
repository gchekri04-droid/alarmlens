"""Load an alarm-log CSV export and normalize it to columns: time, tag, message, priority, state.

SCADA systems name their export columns differently, so common names are auto-detected.
Override any of them with column_map, e.g. {"time": "Raise Time", "tag": "Source"}.
An optional area / console column is kept as "area" when present, so a plant-wide log can be split.
"""
import io

import pandas as pd

ALIASES = {
    "time": ["timestamp", "time", "datetime", "date/time", "date time", "event time", "raise time", "time stamp"],
    "tag": ["tag", "source", "alarm tag", "tag name", "alarm name", "name", "object", "alarm source"],
    "message": ["message", "text", "alarm text", "alarm message", "description", "event text"],
    "priority": ["priority", "severity", "alarm class", "class", "alarm priority"],
    "state": ["state", "event", "status", "event type", "alarm state", "transition"],
    # optional: which operator console / plant area the alarm belongs to, used to split a log
    "area": ["area", "console", "operator console", "operator position", "plant area", "process area",
             "unit", "section"],
}

ACTIVE_WORDS = {"active", "raised", "came in", "come in", "incoming", "in", "alarm", "on", "set"}
CLEARED_WORDS = {"cleared", "clear", "went out", "gone", "outgoing", "out", "normal", "rtn",
                 "return to normal", "off", "reset", "inactive"}
ACK_WORDS = {"ack", "acked", "acknowledged", "acknowledge"}


def read_table(path_or_buffer):
    """Read a delimited text export as a DataFrame. Handles comma, semicolon and tab separated files
    in UTF-8, UTF-16 or Windows (cp1252) text, which is what different SCADA and Excel versions write."""
    if hasattr(path_or_buffer, "read"):
        data = path_or_buffer.read()
    else:
        with open(path_or_buffer, "rb") as f:
            data = f.read()
    if isinstance(data, bytes):
        if data[:4] in (b"PK\x03\x04", b"\xd0\xcf\x11\xe0"):
            raise ValueError("This looks like an Excel file, not a CSV. Open it in Excel, choose "
                             "Save As > CSV, and use that file.")
        if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
            text = data.decode("utf-16")
        else:
            try:
                text = data.decode("utf-8-sig")
            except UnicodeDecodeError:
                text = data.decode("cp1252", errors="replace")
    else:
        text = data
    if not text.strip():
        raise ValueError("This file is empty.")
    header = next(line for line in text.splitlines() if line.strip())
    sep = max(",;\t", key=header.count)  # a tie keeps the comma, which comes first
    try:
        return pd.read_csv(io.StringIO(text), sep=sep)
    except pd.errors.ParserError as e:
        raise ValueError(f"This file could not be read as a CSV table ({e}).") from e


def _parse(values, **kw):
    """pd.to_datetime, but day-first when the dates say so: 13.11.2026 style dates (dots are written
    day first), or slash dates where reading the month first leaves more rows unreadable."""
    t = pd.to_datetime(values, errors="coerce", **kw)
    if t.isna().sum() > values.isna().sum():
        # pandas expects every row to look like the first one, but exports often leave out .000 fractions
        iso = pd.to_datetime(values, errors="coerce", format="ISO8601")
        t = iso if iso.isna().sum() < t.isna().sum() else t
    text = values.dropna().astype(str).str.strip()
    dotted = text.str.match(r"\d{1,2}\.\d{1,2}\.\d{4}")
    if not len(text) or not text.str.match(r"\d{1,2}[./]\d{1,2}[./]\d{4}").any():
        return t
    day_first = pd.to_datetime(values, errors="coerce", dayfirst=True, **kw)
    return day_first if dotted.mean() > 0.5 or day_first.isna().sum() < t.isna().sum() else t


def to_times(values):
    """Parse timestamps. Times with a time zone (e.g. 2026-11-02T00:07:50Z or +01:00) are converted
    to UTC and the zone is dropped, so they can be compared; returns (times, had_time_zone)."""
    try:
        t = _parse(values)
    except ValueError:  # several different UTC offsets in one file (newer pandas refuses to mix them)
        t = None
    if t is None or t.dtype == object:  # older pandas returns mixed offsets unparsed
        return pd.to_datetime(values, errors="coerce", utc=True).dt.tz_localize(None), True
    if isinstance(t.dtype, pd.DatetimeTZDtype):
        return t.dt.tz_convert("UTC").dt.tz_localize(None), True
    return t, False


def _find(columns, wanted):
    lower = {c.strip().lower(): c for c in columns}
    for alias in ALIASES[wanted]:
        if alias in lower:
            return lower[alias]
    return None


def normalize_state(value):
    v = str(value).strip().lower()
    if v in ACTIVE_WORDS:
        return "ACTIVE"
    if v in CLEARED_WORDS:
        return "CLEARED"
    if v in ACK_WORDS or v.startswith("ack"):
        return "ACK"
    return "OTHER"


def normalize_priority(value, priority_map=None):
    v = str(value).strip()
    if priority_map and v in priority_map:
        return priority_map[v]
    low = v.lower()
    if any(w in low for w in ("crit", "urgent", "high", "emergency")):
        return "High"
    if "med" in low:
        return "Medium"
    if "low" in low:
        return "Low"
    return "Unmapped"


def parse_priority_map(text):
    """'1=High,2=Medium,3=Low' -> {'1': 'High', ...}"""
    if not text:
        return None
    out = {}
    for part in text.split(","):
        key, _, val = part.partition("=")
        out[key.strip()] = val.strip().capitalize()
    return out


def preview_table(path_or_buffer):
    """(raw table, {field: the column AlarmLens would pick, or None}) for asking someone to match columns."""
    raw = read_table(path_or_buffer)
    return raw, {f: _find(raw.columns, f) for f in ("time", "tag", "state", "priority", "message")}


def _looks_like_scada(raw, column_map):
    """True when the file has time/tag/state columns whose state words AlarmLens understands."""
    cols = {f: column_map.get(f) or _find(raw.columns, f) for f in ("time", "tag", "state")}
    if any(c is None or c not in raw.columns for c in cols.values()):
        return False
    states = raw[cols["state"]].dropna().head(500).map(normalize_state)
    return len(states) > 0 and (states != "OTHER").mean() >= 0.5


def load_alarm_log(path_or_buffer, column_map=None, priority_map=None, fmt="auto",
                   alarm_values=None, normal_values=None, state_map=None):
    """state_map: what this file's own state words mean, e.g. {"IN": "ACTIVE", "RTN": "CLEARED"}.
    fmt: "auto", "scada", "pi-values" or "pi-events". PI exports are read by alarmlens.pi."""
    raw = read_table(path_or_buffer)
    column_map = dict(column_map or {})
    if fmt in ("pi-values", "pi-events") or (fmt == "auto" and not _looks_like_scada(raw, column_map)):
        from .pi import detect, load_pi
        if fmt != "auto" or detect(raw):
            kind = {"pi-values": "values", "pi-events": "events"}.get(fmt, "auto")
            df = load_pi(raw, kind, alarm_values, normal_values)
            if df.empty:
                what = "this PI export" if fmt != "auto" else "this file"
                raise ValueError(f"No alarm changes found in {what}. Columns in the file: {list(raw.columns)}. "
                                 "Check which values mean 'in alarm' and 'normal' "
                                 "(--alarm-values / --normal-values).")
            df.attrs["dropped_rows"] = 0
            if df.attrs.get("pi_times_utc"):
                df.attrs["times_utc"] = True
            return df
    for field, name in column_map.items():
        if name and name not in raw.columns:
            raise ValueError(f"There is no column called '{name}' (given for {field}). "
                             f"Columns in the file: {list(raw.columns)}.")
    cols = {}
    for field in ("time", "tag", "message", "priority", "state", "area"):
        src = column_map.get(field) or _find(raw.columns, field)
        if src is None and field in ("time", "tag", "state"):
            raise ValueError(
                f"Couldn't find a '{field}' column. Columns in the file: {list(raw.columns)}. "
                f"Tell AlarmLens which one to use, e.g. --col-{field} \"Column Name\".")
        cols[field] = src

    times, utc = to_times(raw[cols["time"]])
    df = pd.DataFrame({
        "time": times,
        "tag": raw[cols["tag"]].astype(str).str.strip(),
        "message": raw[cols["message"]].astype(str) if cols["message"] else "",
        "priority": (raw[cols["priority"]].map(lambda v: normalize_priority(v, priority_map))
                     if cols["priority"] else "Unmapped"),
        "state": raw[cols["state"]].map(lambda v: (state_map or {}).get(str(v).strip()) or normalize_state(v)),
    })
    if cols["area"]:
        df["area"] = raw[cols["area"]].fillna("(no area)").astype(str).str.strip()
    bad = df["time"].isna().sum()
    df = df.dropna(subset=["time"]).sort_values("time", kind="stable").reset_index(drop=True)
    df.attrs["dropped_rows"] = int(bad)
    if utc:
        df.attrs["times_utc"] = True
    return df
