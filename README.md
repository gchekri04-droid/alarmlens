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

## Try it in your browser (no install)
**[Open the AlarmLens web app](https://gchekri04-droid.github.io/alarmlens/)**: drop in an alarm log, or click a sample.
It runs this same Python code inside your browser (with [Pyodide](https://pyodide.org)), so your file is never uploaded:
there is no server and no account. It opens as one window with a small 3D plant, and you click your way in: area, machine, alarm, fix.
You get the same report, Excel, fix-list worksheet and PDF downloads, and a few things only the web app has:

- **See which machine is noisy:** AlarmLens guesses the machines from your alarm names (`FIL3_...` becomes Filler 3) and colours them by
  how many alarms they cause. It is a guess, not a drawing of your site, and you can rename a machine or change its type.
- **Try a fix before you touch the plant:** add an on-delay or off-delay, or hide an alarm behind the one it mostly follows. The page
  replays your log and shows what would have been left. It is arithmetic on the log, not a safety assessment.
- **Decide with a reason:** before a decision counts, someone says what is at risk if nobody acts, how soon to act, why, and who they are.
  Every decision and change of decision goes into a record, kept in your browser only. It is a working record, not an audit trail.
- **Compare before and after:** see the plant now, with your changes, and from a later log, with what you expected beside what happened.
- **Print a review pack:** settings for automation, risks and reasons for quality, operator load for the site lead, space to sign by hand,
  and an honest list of what it would take to validate AlarmLens.
- **Watch a 2 minute tour** on made-up data.
- **Match your columns:** if AlarmLens doesn't know your export, you pick the columns and say what its state words mean. The answers
  are remembered in your browser only.

In Chrome or Edge it can also be installed as an app with its own icon and window. AlarmLens is not a validated system. The local AI summary needs the desktop version. The page is built from `web/` and published by GitHub Actions on every push.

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
python -m alarmlens my_alarm_log.csv --excel --pdf --worksheet
python -m alarmlens split plant_log.csv
python -m alarmlens trend "D:\Alarm exports"
python -m alarmlens watch "D:\Alarm exports"
python -m alarmlens log.csv --col-time "Raise Time" --col-tag "Source" --priority-map "1=High,2=Medium,3=Low"
```

## Input
One row per alarm event, with columns for time, tag, state, and optionally message, priority and
area (the operator console or plant area, used to split a log).
Common column names are detected automatically, and you can override any of them with `--col-*`.
State words such as `Came In / Raised / Active`, `Went Out / Cleared`, and `Acknowledged` are understood.
Export formats differ between SCADA products and versions, so check your export's column names.

## PI System exports (new, not yet checked against a real export)
AlarmLens can also read alarm history exported from a PI System historian (AVEVA, formerly OSIsoft).
It detects the shape by itself, or you can say which one with `--format pi-values` / `--format pi-events`.

| Shape | Columns | How it becomes alarms |
|---|---|---|
| PI point values | `Tag, Timestamp, Value`, or a time column with one column per PI point | normal → alarm is an activation, alarm → normal is a clear |
| Event Frames | `Name, Start Time, End Time` (+ optional `Primary Element, Template, Severity`) | start is the activation, end is the clear; no end time means still active |

```
python -m alarmlens pi_export.csv --alarm-values "ALARM,HI,LO,1" --normal-values "NORMAL,0"
```

- Values such as `ALARM / NORMAL`, `HI / LO / HIHI`, `TRIP` and `1 / 0` are understood. Values that are
  neither (for example PI system states like `I/O Timeout`) are skipped and counted.
  Use `--alarm-values` and `--normal-values` to match your site's state words.
- With point values, an alarm that comes in again before it has cleared can't be seen (the value just
  stays "in alarm"), so counts can be lower than the SCADA alarm journal. Event Frames don't have this limit.
- Point values have no acknowledgements, so operator response is only measured from SCADA logs.
- Times with a time zone (for example `2026-11-02T00:07:50Z`, as PI Web API writes them) are shown in
  UTC, and the report says so. This applies to SCADA logs too.
- This import was built from the general shape of PI data as publicly documented, and tested only on
  fictional files (`sample/make_pi_samples.py`). Sites set PI up differently: compare a few alarms
  with the PI data before relying on the numbers, and please open an issue if your export looks different.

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

**Fleeting alarms**: alarms that clear again within a few seconds (5 s by default, change it with
`--fleeting-seconds`), before an operator could act. Tags with at least 3 are listed with how often it
happens. They are usually fixed with an on-delay, a deadband or a sensor check. No benchmark is
applied; the 5 s default is a starting point, not a standard value.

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
bad actors, chattering, stale, floods, consequential and fleeting alarms, operator response, alarms per 10 minutes)
and a **PDF** you can print or send. Click **Show files** to open the folder. From the command line:
```
python -m alarmlens my_alarm_log.csv --excel --pdf
```

## Rationalization worksheet
Measuring the problem is step one. Step two is deciding, alarm by alarm, what to change. AlarmLens
writes a **rationalization worksheet** (Excel) with one row per alarm worth reviewing, worst first:

- **Filled in from the log (grey):** activations, share of load, chattering, fleeting, stale hours,
  activations during floods, the alarm it usually follows, time to acknowledge, why it is on the list
  and a suggested first step.
- **For the team to fill in (yellow):** cause, consequence if nobody acts, operator action, time to
  respond, proposed priority, decision, proposed change, owner, change-control reference and status.
  Priority, decision and status have drop-down lists.

![Rationalization worksheet](docs/worksheet.png)

The window saves it with every analysis; from the command line add `--worksheet`. The team columns
are commonly used rationalization fields (ISA-18.2 / EEMUA 191 style); adapt them to your site's alarm
philosophy. Suggestions are a starting point for the team, not a decision, and every change goes
through change control.

## Split by console or area
The benchmarks apply **per operator position**. A plant-wide log mixes several consoles, so it can look
worse (or better) than any one operator's shift. If the export has an area or console column:
```
python -m alarmlens split plant_log.csv --worksheet --open
python -m alarmlens split plant_log.csv --col-area "Console"
```
You get a full report (and worksheet) per area, and an overview page grading every area side by side.
Top-10 share shows n/a for an area with 10 or fewer alarm tags, where it is always 100%.

![Overview by area](docs/areas.png)

Try it: `python -m alarmlens split sample/alarm_log_sample.csv --sample --open`

## Trend over time
Is the alarm system getting better or worse? Put one export per week (or per shift, or per month) in a
folder and run:
```
python -m alarmlens trend "D:\Alarm exports" --open
```
AlarmLens analyzes every CSV and charts each KPI across them, coloured by status, in `trend.html`
(with the numbers in `history.csv`). Compare logs from the same console and of similar length.

![KPI trend](docs/trend.png)

## Watch a folder
Point AlarmLens at the folder your SCADA exports are saved to and it analyzes each new CSV by itself.
In the window click **Watch a folder…**; from the command line:
```
python -m alarmlens watch "D:\Alarm exports"
```
Files already in the folder are left alone. A new file is read only once it has stopped growing, so a
half-written export is never analyzed. HTML, Excel and PDF reports and a rationalization worksheet
go into an `AlarmLens reports` folder inside the watched folder, which also keeps `history.csv` and
`trend.html` up to date, so the trend grows by itself as new exports arrive.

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
