"""Recommendations: rule-based ones always, plus an optional AI-written summary
from a free local model through Ollama (https://ollama.com). Nothing leaves the PC."""
import json
import urllib.error
import urllib.request


def rule_recommendations(a):
    recs = []
    k = {kpi.name: kpi for kpi in a.kpis}
    if not a.chattering.empty:
        tags = ", ".join(a.chattering["tag"].head(3))
        recs.append(f"Fix chattering alarms first ({tags}). Review deadband, on-delay/off-delay "
                    "timers, or the sensor itself. These are usually the cheapest load reduction.")
    fl = getattr(a, "fleeting", None)
    if fl is not None and not fl.empty:
        top = fl.iloc[0]
        recs.append(f"Fix fleeting alarms: {top['tag']} cleared again within "
                    f"{a.settings.get('fleeting_s', 5):g} s {int(top['fleeting'])} times, before anyone could act. "
                    "An on-delay, a deadband or a sensor check usually removes these without hiding real problems.")
    if k["Top-10 share of load"].status != "ok":
        top = a.top10.iloc[0]
        recs.append(f"Rationalize the bad actors: the top 10 tags produce "
                    f"{k['Top-10 share of load'].display} of all alarms. Start with {top['tag']} "
                    f"({int(top['count'])} activations). Confirm each one needs an operator action.")
        if a.settings.get("distinct_tags", 0) < 100:
            recs[-1] += (f" Note: only {a.settings['distinct_tags']} different tags alarmed in this log. "
                         "The 1–5% benchmark assumes a large system, so a high top-10 share is expected here.")
    if not a.floods.empty:
        f = a.floods.sort_values("alarms", ascending=False).iloc[0]
        recs.append(f"Investigate the {len(a.floods)} flood episode(s). The largest started "
                    f"{f['start']:%d %b %H:%M} with {int(f['alarms'])} alarms. Consider "
                    "state-based suppression or first-out logic for that upset.")
    cq = getattr(a, "consequential", None)
    if cq is not None and not cq.empty:
        top = cq.iloc[0]
        recs.append(f"Review consequential alarms: {top['follower']} followed {top['leader']} "
                    f"{top['confidence_pct']:.0f}% of the time (median {top['median_delay_s']:.0f} s later). "
                    "If the second alarm needs no extra operator action, suppress it while the first is "
                    "active or group them, so the operator sees the root cause first.")
    if not a.stale.empty:
        recs.append(f"Review {len(a.stale)} stale alarm(s), active more than "
                    f"{a.settings['stale_hours']:g}h. Either the condition needs fixing or the alarm "
                    "should be shelved through a controlled, documented process.")
    r = a.response
    if r.get("has_acks") and r["unacked_pct"] and r["unacked_pct"] > 5:
        recs.append(f"{r['unacked_pct']:.0f}% of alarms were never acknowledged. Review the slowest-to-acknowledge "
                    "tags. If operators routinely ignore an alarm, it may not need to be an alarm.")
    if k["High-priority share"].status in ("warn", "bad"):
        recs.append("Re-check priority assignment. Too many high-priority alarms dilute the ones "
                    "that matter. Base priority on consequence severity and time to respond.")
    if k["Alarms per day"].status == "ok" and not recs:
        recs.append("The alarm system is performing within the benchmark ranges. Keep monitoring.")
    recs.append("Any change to alarm settings in a GMP system goes through change control "
                "and is assessed for validation impact.")
    return recs


def build_prompt(a):
    lines = [f"- {k.name}: {k.display} (benchmark: {k.target}; status {k.status})" for k in a.kpis]
    top = "\n".join(f"- {row['tag']}: {row['count']} activations ({row['share_pct']}%) — {row['message']}"
                    for _, row in a.top10.head(5).iterrows())
    chat = ", ".join(a.chattering["tag"].head(5)) or "none"
    fl = getattr(a, "fleeting", None)
    fleet = ", ".join(fl["tag"].head(5)) if fl is not None and not fl.empty else "none"
    return (
        "You are an experienced alarm-management engineer in GMP pharmaceutical manufacturing. "
        "Write a short alarm-performance summary for a plant automation team (max 180 words): "
        "first one sentence on overall health, then 3 prioritized actions. Be specific, use the "
        "tag names, and do not invent data that is not given. Base the actions on the findings below.\n\n"
        f"Period: {a.start:%Y-%m-%d %H:%M} to {a.end:%Y-%m-%d %H:%M}, {a.total_activations} alarm activations.\n"
        "KPIs:\n" + "\n".join(lines) + "\n\nTop alarms:\n" + top +
        f"\n\nChattering tags: {chat}\nFleeting tags (clear within seconds): {fleet}\nFlood episodes: {len(a.floods)}\nStale alarms: {len(a.stale)}"
        "\n\nFindings, most important first:\n" + "\n".join(f"- {r}" for r in rule_recommendations(a)[:5])
    )


KEEP_ALIVE = "30m"  # keep the model in memory between logs; loading it is often the slowest part


def warm_up(model="llama3.2", url="http://localhost:11434", timeout=180):
    """Load the model before it is needed (a request without a prompt only loads it). True if it worked."""
    body = json.dumps({"model": model, "keep_alive": KEEP_ALIVE}).encode()
    req = urllib.request.Request(url.rstrip("/") + "/api/generate", data=body,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return "error" not in json.load(r)
    except (urllib.error.URLError, OSError, ValueError):
        return False


def ai_summary(a, model="llama3.2", url="http://localhost:11434", timeout=180):
    """Returns (text, error). Error is a readable message if Ollama isn't available."""
    body = json.dumps({"model": model, "prompt": build_prompt(a), "stream": False,
                       "keep_alive": KEEP_ALIVE,
                       # low temperature: stick to the numbers given; num_predict: stop after a short summary
                       "options": {"temperature": 0.2, "num_predict": 350}}).encode()
    req = urllib.request.Request(url.rstrip("/") + "/api/generate", data=body,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.load(r)
        if "error" in data:
            return None, f"Ollama error: {data['error']}"
        return data.get("response", "").strip(), None
    except (urllib.error.URLError, OSError, ValueError) as e:
        return None, f"AI summary skipped: Ollama not reachable at {url} ({e.__class__.__name__})."
