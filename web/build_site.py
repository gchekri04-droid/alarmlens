"""Assemble the AlarmLens web app into one folder that any static host can serve.

    python web/build_site.py _site

Copies the page, the browser glue, the alarmlens modules the web app needs (not the desktop
window, tray or folder-watch parts) and the made-up sample files, and writes files.json,
the list of Python files the page loads into the browser.
"""
import json
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODULES = ["__init__", "load", "pi", "metrics", "report", "ai", "export", "worksheet"]
SAMPLES = ["alarm_log_sample.csv", "alarm_log_sample_after.csv", "pi_values_sample.csv", "pi_events_sample.csv"]


def build(out):
    if os.path.exists(out):
        shutil.rmtree(out)
    os.makedirs(os.path.join(out, "alarmlens"))
    os.makedirs(os.path.join(out, "sample"))
    for f in ("index.html", "style.css", "sim.js", "plant.js", "review.js", "ui.js", "tour.js", "app.js", "bridge.py",
              "sw.js", "manifest.webmanifest"):
        shutil.copy(os.path.join(ROOT, "web", f), os.path.join(out, f))
    for d in ("fonts", "icons"):
        shutil.copytree(os.path.join(ROOT, "web", d), os.path.join(out, d))
    files = ["bridge.py"]
    for m in MODULES:
        shutil.copy(os.path.join(ROOT, "alarmlens", m + ".py"), os.path.join(out, "alarmlens", m + ".py"))
        files.append(f"alarmlens/{m}.py")
    for s in SAMPLES:
        shutil.copy(os.path.join(ROOT, "sample", s), os.path.join(out, "sample", s))
    with open(os.path.join(out, "files.json"), "w") as f:
        json.dump(files, f)
    open(os.path.join(out, ".nojekyll"), "w").close()
    return out


if __name__ == "__main__":
    print(build(sys.argv[1] if len(sys.argv) > 1 else "_site"))
