"""Make FICTIONAL PI-style exports from the fictional SCADA sample, to try the PI import.
Not from any real plant or any real PI System. Run:  python sample/make_pi_samples.py

  pi_values_sample.csv       PI point values, one row per value: Tag, Timestamp, Value (ALARM / NORMAL),
                             with a few repeated values and PI system states ("I/O Timeout") mixed in
  pi_values_wide_sample.csv  the same idea with a time column and one column per PI point (1 / 0)
  pi_events_sample.csv       Event Frames: Name, Start Time, End Time, Primary Element, Template, Severity
"""
import os
import random
from collections import defaultdict, deque

import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
random.seed(11)
src = pd.read_csv(os.path.join(HERE, "alarm_log_sample.csv"), parse_dates=["Timestamp"])
src = src[src["State"].isin(["Came In", "Went Out"])].reset_index(drop=True)

# 1. PI point values (long)
rows = [(r.Tag, r.Timestamp, "ALARM" if r.State == "Came In" else "NORMAL") for r in src.itertuples()]
extra = []
for tag, t, v in random.sample(rows, 40):           # a snapshot read repeats the current value
    extra.append((tag, t + pd.Timedelta(seconds=1), v))
for tag, t, _ in random.sample(rows, 6):             # communication problems on a few points
    extra.append((tag, t + pd.Timedelta(seconds=2), "I/O Timeout"))
values = pd.DataFrame(rows + extra, columns=["Tag", "Timestamp", "Value"]).sort_values("Timestamp", kind="stable")
values["Timestamp"] = values["Timestamp"].dt.strftime("%Y-%m-%d %H:%M:%S")
values.to_csv(os.path.join(HERE, "pi_values_sample.csv"), index=False)

# 2. PI point values (wide): one column per point, a value only where that point changed
wide = src.assign(v=(src["State"] == "Came In").astype(int)).pivot_table(
    index="Timestamp", columns="Tag", values="v", aggfunc="last")
wide.index = wide.index.strftime("%Y-%m-%d %H:%M:%S")
wide.rename_axis("Time").reset_index().to_csv(os.path.join(HERE, "pi_values_wide_sample.csv"), index=False)

# 3. Event Frames: pair each activation with the next clear of the same tag
open_ = defaultdict(deque)
events = []
severity = {"High": "Critical", "Medium": "Minor", "Low": "Information"}
for r in src.itertuples():
    if r.State == "Came In":
        open_[r.Tag].append(r)
    elif open_[r.Tag]:
        s = open_[r.Tag].popleft()
        events.append((s, r.Timestamp))
for q in open_.values():                             # still active at the end of the export
    events += [(s, None) for s in q]
ev = pd.DataFrame([{"Name": f"{s.Message} {s.Timestamp:%Y-%m-%d %H:%M:%S}",
                    "Start Time": s.Timestamp.strftime("%Y-%m-%d %H:%M:%S"),
                    "End Time": "" if e is None else e.strftime("%Y-%m-%d %H:%M:%S"),
                    "Primary Element": s.Tag.split("_")[0], "Template": "_".join(s.Tag.split("_")[1:]),
                    "Severity": severity.get(s.Priority, "None")} for s, e in events])
ev.sort_values("Start Time", kind="stable").to_csv(os.path.join(HERE, "pi_events_sample.csv"), index=False)
print(f"Wrote {len(values)} values, {len(wide)} wide rows and {len(ev)} event frames.")
