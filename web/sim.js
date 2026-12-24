// "Try a fix": replay the alarm log with a delay added, and work out what the operator would have seen.
// Plain functions, no page code, so tests can run them in Node and compare them with the Python numbers.
"use strict";

const Sim = (() => {
  const BIN = 600; // seconds in one 10-minute slot

  // One tag's alarms are [on, off] pairs in seconds from the start of the first slot. off is null when the
  // log never shows the alarm clearing before it came in again (or before the log ended).
  // on-delay:  the alarm only sounds if the condition lasts at least `on` seconds, and it sounds that much later.
  // off-delay: the alarm only clears after `off` quiet seconds, so quick repeats become one alarm.
  function replay(pairs, fix) {
    if (!fix) return pairs;
    if (fix.remove) return [];
    const on = fix.on || 0, off = fix.off || 0;
    const out = [];
    for (const [start, end] of pairs) {
      if (on && end !== null && end - start < on) continue;
      const last = out[out.length - 1];
      if (off && last && last[1] !== null && start + on - last[1] <= off) { last[1] = end; continue; }
      out.push([start + on, end]);
    }
    return out;
  }

  // Drop a tag's alarms that came in while another alarm was active, or within a minute of it coming in:
  // the "it always follows that one" case, where only the first alarm tells the operator something new.
  function hideBehind(pairs, first) {
    return pairs.filter(([on]) => !first.some(([a, b]) => on >= a && (on <= a + 60 || (b !== null && on <= b))));
  }

  function replayTag(data, i, fix) {
    if (!fix) return data.pairs[i];
    const pairs = fix.behind === undefined ? data.pairs[i] : hideBehind(data.pairs[i], data.pairs[fix.behind]);
    return replay(pairs, fix);
  }

  function bursts(pairs, count, windowS) {
    let n = 0;
    for (let i = count - 1; i < pairs.length; i++) if (pairs[i][0] - pairs[i - count + 1][0] <= windowS) n++;
    return n;
  }

  const grade = (v, ok, warn) => (v <= ok ? "ok" : warn !== null && v <= warn ? "warn" : "bad");

  // data: what bridge.py sends. fixes: {tag index: {on, off, behind, remove}}.
  function run(data, fixes = {}) {
    const s = data.settings, bins = new Array(data.bins).fill(0), counts = [], chatter = [];
    let total = 0, high = 0, stale = 0, known = false;
    data.tags.forEach((t, i) => {
      const seen = replayTag(data, i, fixes[i]);
      for (const [on] of seen) bins[Math.min(Math.floor(on / BIN), data.bins - 1)]++;
      counts.push(seen.length);
      total += seen.length;
      if (t.priority === "High") high += seen.length;
      if (t.priority !== "Unmapped") known = true;
      const b = bursts(seen, s.chatter_count, s.chatter_window_s);
      chatter.push(b);
      if (t.stale_hours !== null && !(fixes[i] && fixes[i].remove)) stale++;
    });
    const top = counts.slice().sort((a, b) => b - a).slice(0, 10).reduce((a, b) => a + b, 0);
    const perDay = total / (data.bins / 6) * 24, avg = total / data.bins, peak = Math.max(...bins);
    const flood = bins.filter((n) => n > s.flood_threshold).length / data.bins * 100;
    const share = total ? top / total * 100 : 0, highPct = total ? high / total * 100 : 0;
    const chattering = chatter.filter(Boolean).length;
    const k = (value, text, status) => ({ value, text, status });
    return {
      bins, counts, chatter, total,
      kpis: {
        "Alarms per day": k(perDay, Math.round(perDay).toLocaleString("en-US"), grade(perDay, 150, 300)),
        "Average per 10 min": k(avg, avg.toFixed(2), grade(avg, 1, 2)),
        "Time in flood": k(flood, flood.toFixed(1) + "%", grade(flood, 1, 5)),
        "Peak in 10 min": k(peak, String(peak), grade(peak, s.flood_threshold, null)),
        "Top-10 share of load": k(share, share.toFixed(1) + "%", grade(share, 1, 5)),
        "Chattering alarms": k(chattering, String(chattering), grade(chattering, 0, null)),
        "Stale alarms": k(stale, String(stale), grade(stale, 4, null)),
        "High-priority share": known ? k(highPct, highPct.toFixed(1) + "%", grade(highPct, 7, 15)) : k(0, "n/a", "na"),
      },
    };
  }

  const STEPS = [0, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60];

  // How many alarms are left at each delay, for the curve.
  const curve = (pairs, kind, other = {}) =>
    STEPS.map((d) => [d, replay(pairs, { ...other, [kind]: d }).length]);

  // A starting point for the team: the shortest single delay that gets most of what a longer one would.
  // Only for alarms that chatter or clear by themselves, and never for a high-priority alarm.
  function suggest(tag, pairs) {
    if (tag.priority === "High" || !(tag.bursts || tag.fleeting)) return null;
    let best = null;
    for (const kind of ["on", "off"]) {
      const c = curve(pairs, kind).filter(([d]) => d <= 30);
      const gain = pairs.length - c[c.length - 1][1];
      if (gain < pairs.length * 0.1) continue;
      const pick = c.find(([, left]) => pairs.length - left >= gain * 0.8);
      // prefer the off-delay when they are close: it does not make a real alarm appear later
      const score = (pairs.length - pick[1]) * (kind === "off" ? 1.15 : 1);
      if (!best || score > best.score) best = { score, fix: { [kind]: pick[0] } };
    }
    return best && best.fix;
  }

  return { BIN, STEPS, replay, replayTag, run, curve, suggest };
})();

if (typeof module !== "undefined") module.exports = Sim;
