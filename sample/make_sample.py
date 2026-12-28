"""Generate a FICTIONAL 7-day alarm log for a packing line in a general factory.
Not from any real plant. Run:  python sample/make_sample.py

With --improved it writes a second, "after" log for the same fictional line once the usual
fixes are in: chattering switch debounced, belt alarm suppressed while the hot-zone alarm is
active, first-out logic on the compressed-air upset, the bypass closed and the top nuisance
alarms re-tuned. Use the two files to try:  python -m alarmlens compare BEFORE AFTER"""
import csv
import os
import random
import sys
from datetime import datetime, timedelta

IMPROVED = "--improved" in sys.argv
random.seed(7 if IMPROVED else 42)
START = datetime(2026, 11, 30 if IMPROVED else 2, 0, 0, 0)  # the "after" log is from four weeks later
DAYS = 7

# tag, message, priority, relative frequency
TAGS = [
    ("PACK3_BOX_STOCK_LOW", "Packer 3 box stock low", "Low", 9),
    ("PACK3_INFEED_JAM", "Packer 3 infeed jam", "High", 1),
    ("PACK3_WEIGHT_OFF", "Packer 3 box weight out of range", "Medium", 4),
    ("SORT3_BIN_FULL", "Sorter 3 bin full", "Low", 3),
    ("SORT3_SCANNER_FAULT", "Sorter 3 barcode scanner fault", "Medium", 1),
    ("OVEN1_BELT_SPEED_DEV", "Oven 1 belt speed deviation", "Medium", 3),
    ("OVEN1_HOT_ZONE_TEMP_LO", "Oven 1 hot-zone temperature low", "High", 0),
    ("MIX2_MOTOR_LOAD_HI", "Mixer 2 motor load high", "Medium", 2),
    ("ROB3_GRIPPER_FAULT", "Robot 3 gripper fault", "High", 1),
    ("ROB3_VACUUM_LOW", "Robot 3 vacuum low", "High", 2),
    ("LAB3_LABEL_OFF", "Labeller 3 label position off", "Low", 5),
    ("CONV3_ACCUM_FULL", "Conveyor 3 accumulation table full", "Low", 8),
    ("BOILER_RETURN_TEMP_LO", "Boiler return temperature low", "Medium", 1),
    ("CHILLER_LEVEL_LO", "Chiller water level low", "Medium", 1),
    ("AIR_HDR_PRESS_LO", "Compressed air pressure low", "Medium", 1),
    ("GAS_SUPPLY_PRESS_LO", "Gas supply pressure low", "Medium", 1),
    ("ROB3_GATE_BYPASS", "Robot 3 safety gate bypass active", "High", 0),
]
INFO = {t[0]: t for t in TAGS}
events = []


def alarm(tag, t, clear_after_s=None):
    _, msg, pri, _ = INFO[tag]
    events.append((t, tag, msg, pri, "Came In"))
    events.append((t + timedelta(seconds=random.randint(20, 300)), tag, msg, pri, "Acknowledged"))
    if clear_after_s is not False:
        events.append((t + timedelta(seconds=clear_after_s or random.randint(60, 1800)), tag, msg, pri, "Went Out"))


# background load: roughly 1.3 alarms per 10 minutes
weights = [t[3] for t in TAGS]
if IMPROVED:  # box stock, accumulation table and label position re-tuned
    retuned = {"PACK3_BOX_STOCK_LOW": 3, "CONV3_ACCUM_FULL": 2, "LAB3_LABEL_OFF": 2}
    weights = [retuned.get(t[0], t[3]) for t in TAGS]
rate = 1.3 * sum(weights) / sum(t[3] for t in TAGS)  # fewer nuisance alarms, lower background rate
t = START
end = START + timedelta(days=DAYS)
while True:
    t += timedelta(seconds=random.expovariate(rate / 600))
    if t >= end:
        break
    alarm(random.choices(TAGS, weights)[0][0], t)

# chattering sorter-bin switch: bursts of 3-6 within ~40 s, a few times a day
for d in range(0 if IMPROVED else DAYS):
    for _ in range(random.randint(3, 6)):
        b = START + timedelta(days=d, seconds=random.randint(0, 86000))
        for i in range(random.randint(3, 6)):
            alarm("SORT3_BIN_FULL", b + timedelta(seconds=i * random.randint(5, 9)), clear_after_s=3)

# flood: compressed-air header dip on day 3 cascades through the line
f0 = START + timedelta(days=2, hours=14, minutes=3)
alarm("AIR_HDR_PRESS_LO", f0, clear_after_s=900)
for i in range(4 if IMPROVED else 70):  # first-out logic hides the cascade behind the root cause
    tag = random.choice(["ROB3_VACUUM_LOW", "PACK3_INFEED_JAM", "LAB3_LABEL_OFF", "CONV3_ACCUM_FULL",
                         "PACK3_WEIGHT_OFF", "OVEN1_BELT_SPEED_DEV", "SORT3_SCANNER_FAULT", "GAS_SUPPLY_PRESS_LO"])
    alarm(tag, f0 + timedelta(seconds=10 + i * random.uniform(4, 11)))

# stale: a bypass alarm that came in on day 2 and never cleared
if not IMPROVED:
    alarm("ROB3_GATE_BYPASS", START + timedelta(days=1, hours=9, minutes=41), clear_after_s=False)

# consequential pair: when the oven hot zone runs cold, the belt slows to compensate,
# so a belt-speed alarm follows a few seconds later most of the time
for d in range(DAYS):
    for _ in range(random.randint(2, 4)):
        c = START + timedelta(days=d, seconds=random.randint(0, 86000))
        alarm("OVEN1_HOT_ZONE_TEMP_LO", c)
        if random.random() < 0.85 and not IMPROVED:
            alarm("OVEN1_BELT_SPEED_DEV", c + timedelta(seconds=random.randint(6, 25)))

events.sort(key=lambda e: e[0])


def area(tag):
    """Which (fictional) operator console the alarm shows on, so logs can be split by area."""
    if tag.startswith(("OVEN1", "MIX2")):
        return "Preparation"
    if tag.startswith(("BOILER", "CHILLER", "AIR", "GAS")):
        return "Utilities"
    return "Packing line 3"


name = "alarm_log_sample_after.csv" if IMPROVED else "alarm_log_sample.csv"
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), name)
with open(out, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["Timestamp", "Tag", "Message", "Priority", "State", "Area"])
    for ts, tag, msg, pri, st in events:
        w.writerow([ts.strftime("%Y-%m-%d %H:%M:%S"), tag, msg, pri, st, area(tag)])
print(f"Wrote {len(events)} events to {out}")
