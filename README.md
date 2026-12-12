# AlarmLens

[![tests](https://github.com/gchekri04-droid/alarmlens/actions/workflows/tests.yml/badge.svg)](https://github.com/gchekri04-droid/alarmlens/actions/workflows/tests.yml)

**Find the alarms that are overloading your operators.** AlarmLens reads a SCADA alarm-log
export (CSV), measures it against ISA-18.2 / EEMUA 191 style alarm-management benchmarks,
and produces a one-page HTML report with the bad actors, chattering alarms, flood episodes,
stale alarms, priority mix and operator response times. It also gives prioritized recommendations, and an optional
summary written by a free local AI model.

![AlarmLens report](docs/report.png)

## Why
Alarm floods and nuisance alarms bury the alarms that matter. In GMP aseptic manufacturing
that means slower operator response and more deviations. Alarm rationalization starts with
measuring the problem. This tool does that measurement in seconds.

## Quick start (Windows)
1. Install Python 3 from python.org.
2. Double-click **Run-AlarmLens.bat**. The first run sets everything up, then the AlarmLens window opens.
3. Drop an alarm-log CSV onto the window (or click to choose one) and click **Analyze**.
   Click **Try sample data** to see it work straight away.

![AlarmLens window](docs/window.png)

Drag-and-drop uses the small `tkinterdnd2` add-on. If it can't be installed, the window still works with the Choose button.

Command line:
```
python -m alarmlens my_alarm_log.csv --open
python -m alarmlens my_alarm_log.csv --excel --pdf
python -m alarmlens watch "D:\Alarm exports"
python -m alarmlens log.csv --col-time "Raise Time" --col-tag "Source" --priority-map "1=High,2=Medium,3=Low"
```

## Input
One row per alarm event, with columns for time, tag, state, and optionally message and priority.
Common column names are detected automatically, and you can override any of them with `--col-*`.
State words such as `Came In / Raised / Active`, `Went Out / Cleared`, and `Acknowledged` are understood.
Export formats differ between SCADA products and versions, so check your export's column names.

## What it measures
| KPI | Benchmark used (approximate) |
|---|---|
| Alarms per day | ~150 very likely acceptable, ~300 maximum manageable |
| Average per 10 min | ~1 very likely acceptable, ~2 maximum manageable |
| Time in flood | < ~1% of 10-min periods with more than 10 alarms |
| Top-10 share of load | ~1–5% maximum (assumes a large system) |
| Chattering | 0 tags with ≥3 activations in 60 s |
| Stale alarms | < 5 active longer than 24 h |
| Priority mix | ~80% low / 15% medium / 5% high |

**Consequential alarms**: pairs where one alarm usually follows another within 60 s (for example a
belt-speed alarm a few seconds after a tunnel-temperature alarm). AlarmLens lists pairs seen at least
5 times that follow the first alarm at least 60% of the time, with the median delay. These are
candidates for state-based suppression, grouping or first-out logic, so the operator sees the root
cause first. A pattern is a lead to investigate, not proof of cause.

These targets are paraphrased from commonly cited ISA-18.2 / EEMUA 191 guidance. Confirm them
against the standards themselves and your site's alarm philosophy. Benchmarks are per operator
position, so analyze one console's alarms at a time.

**Operator response** (when the log has acknowledgement events): median and 90th-percentile time
to acknowledge, the share of alarms never acknowledged, and the tags slowest to be acknowledged.
Alarms that operators routinely ignore are strong rationalization candidates. No benchmark is applied
here; compare against your own site targets.

## Before / after comparison
Did your alarm-management work actually help? Export a log from before the change and one from after,
then:
```
python -m alarmlens compare before.csv after.csv --open
```
You get a report with every KPI before → after, what improved and what got worse, the tags with the
biggest reductions, and the tags that stopped alarming or are new. Rates are per day, so the two logs
can cover different lengths of time.

Try it with the two fictional sample logs:
```
python -m alarmlens compare sample/alarm_log_sample.csv sample/alarm_log_sample_after.csv --sample --open
```

![Before / after report](docs/compare.png)

## Excel and PDF reports
Every analysis in the window also saves the report as an **Excel workbook** (one sheet per table: KPIs,
bad actors, chattering, stale, floods, consequential alarms, operator response, alarms per 10 minutes)
and a **PDF** you can print or send. Click **Show files** to open the folder. From the command line:
```
python -m alarmlens my_alarm_log.csv --excel --pdf
```

## Watch a folder
Point AlarmLens at the folder your SCADA exports are saved to and it analyzes each new CSV by itself.
In the window click **Watch a folder…**; from the command line:
```
python -m alarmlens watch "D:\Alarm exports"
```
Files already in the folder are left alone. A new file is read only once it has stopped growing, so a
half-written export is never analyzed. HTML, Excel and PDF reports go into an `AlarmLens reports`
folder inside the watched folder.

## AI summary (optional, free, offline)
If [Ollama](https://ollama.com) is running with `llama3.2`, AlarmLens asks it for a short
summary and actions. The model runs on your PC, so no alarm data leaves the machine.
Use `--no-ai` to skip it. Treat AI text as a draft for an engineer to review.

## Data confidentiality
The sample logs are **fictional**, generated by `sample/make_sample.py` (add `--improved` for the "after" log). Never commit real plant
alarm logs to a public repository; they are usually confidential. `data/` is git-ignored for
that purpose.

## Tests
```
pip install pytest
python -m pytest
```

Built by Chekri Gadhiraju (GMP pharmaceutical automation) · https://gchekri04-droid.github.io
