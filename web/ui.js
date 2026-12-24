// Draws one analyzed log and lets you try fixes on it. No loading or Python here: app.js does that.
"use strict";

const UI = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n) => Math.round(n).toLocaleString("en-US");
  const plural = (n, word) => `${num(n)} ${word}${n === 1 ? "" : "s"}`;
  const STATUS = { ok: ["In range", "M6 0a6 6 0 100 12A6 6 0 006 0"], warn: ["Watch", "M6 0l6 12H0z"], bad: ["Too high", "M0 0h12v12H0z"], na: ["Not measured", "M0 5h12v2H0z"] };
  let r, d, base, now, fixes, picked, slot, geo;

  const date = (s) => new Date((d.t0 + s) * 1000); // log times have no zone, so read and print them as UTC
  const fmt = (s, o) => date(s).toLocaleString("en-GB", { timeZone: "UTC", ...o });
  const clock = (s, sec) => fmt(s, { hour: "2-digit", minute: "2-digit", ...(sec && { second: "2-digit" }) });
  const day = (s) => fmt(s, { weekday: "short", day: "numeric", month: "short" });
  const cssVar = (name) => { const p = document.createElement("i"); p.style.color = `var(${name})`; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; };

  // ---- the week map -------------------------------------------------------------------------------
  function level(n) {
    const t = d.settings.flood_threshold;
    return n === 0 ? 0 : n <= t / 3 ? 1 : n <= t * 0.7 ? 2 : n <= t ? 3 : n <= t * 3 ? 4 : 5;
  }
  function drawMap() {
    const c = $("map"), w = c.clientWidth, small = w < 560;
    if (!w) return;
    const first = Math.floor((d.t0 % 86400) / Sim.BIN), days = Math.ceil((first + d.bins) / 144);
    const left = small ? 44 : 84, top = 24, h = Math.max(4, Math.min(small ? 30 : 38, 560 / days));
    const ratio = devicePixelRatio || 1, g = c.getContext("2d"), cw = (w - left) / 144;
    geo = { left, top, h, cw, first, days };
    c.style.height = top + days * h + "px"; c.width = w * ratio; c.height = (top + days * h) * ratio;
    g.scale(ratio, ratio);
    const ink = cssVar("--mute"), cols = [0, 1, 2, 3, 4, 5].map((i) => cssVar("--h" + i));
    g.font = "500 13px Barlow, sans-serif"; g.fillStyle = ink; g.textBaseline = "middle";
    for (let hr = 0; hr < 24; hr += small ? 6 : 3) g.fillText(String(hr).padStart(2, "0") + ":00", left + hr * 6 * cw, 10);
    const every = Math.ceil(18 / h);
    for (let y = 0; y < days; y += every)
      g.fillText(fmt(y * 86400 - first * Sim.BIN, small ? { weekday: "short" } : { weekday: "short", day: "numeric", month: "short" }), 0, top + y * h + h / 2);
    const gap = h > 10 ? 3 : 0;
    now.bins.forEach((n, i) => {
      const x = (first + i) % 144, y = Math.floor((first + i) / 144);
      g.fillStyle = cols[level(n)];
      g.fillRect(left + x * cw, top + y * h, cw + (cw < 3 ? 0.4 : -0.6), h - gap);
    });
    const x = left + ((first + slot) % 144) * cw, y = top + Math.floor((first + slot) / 144) * h;
    g.strokeStyle = cssVar("--ink"); g.lineWidth = 2.5;
    g.strokeRect(x - 2, y - 1, Math.max(cw, 4) + 3, h - gap + 2);
  }
  function pickSlot(i) { slot = Math.max(0, Math.min(d.bins - 1, i)); drawMap(); drawSlot(); }
  function drawSlot() {
    const from = slot * Sim.BIN, to = from + Sim.BIN, rows = [];
    d.pairs.forEach((_, i) => Sim.replayTag(d, i, fixes[i]).forEach(([on]) => { if (on >= from && on < to) rows.push([on, i]); }));
    rows.sort((a, b) => a[0] - b[0]);
    const n = now.bins[slot], was = base.bins[slot];
    $("slot").innerHTML = `<h3>${day(from)}, ${clock(from)} to ${clock(to)}</h3>
      <p><span class="big">${n}</span> ${n === 1 ? "alarm" : "alarms"}${was !== n ? `, was ${was}` : ""}${n > 1 ? `. One every ${num(600 / n)} seconds.` : ""}</p>
      ${rows.length ? `<ol tabindex="0" aria-label="Alarms in the order they came in">${rows.map(([on, i], k) =>
        `<li><time>${clock(on, true)}</time><span><b>${esc(d.tags[i].tag)}</b>${k === 0 && rows.length > 2 ? " came in first" : ""}</span></li>`).join("")}</ol>` : "<p>Nothing came in.</p>"}
      <div class="row"><button id="worst">Go to the worst ten minutes</button></div>`;
    $("worst").onclick = () => pickSlot(now.bins.indexOf(Math.max(...now.bins)));
  }

  // ---- figures ------------------------------------------------------------------------------------
  function drawKpis() {
    $("kpis").innerHTML = r.kpis.map((k) => {
      const a = base.kpis[k.name], b = now.kpis[k.name], [word, shape] = STATUS[b.status];
      return `<div class="kpi"><h3>${esc(k.name)}</h3><div class="v">${a.text !== b.text ? `<s>${a.text}</s>` : ""}${b.text}</div>
        <p class="st ${b.status}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="${shape}"/></svg>${word}</p>
        <p>${k.status === "na" ? "" : "Guide: "}${esc(k.target)}</p></div>`;
    }).join("");
  }

  // ---- trying fixes ---------------------------------------------------------------------------------
  const follows = (i) => { const f = d.follows.find((x) => x.then === d.tags[i].tag); return f && { ...f, index: d.tags.findIndex((t) => t.tag === f.first) }; };
  function reasons(t, i) {
    const f = follows(i), out = [];
    if (t.bursts) out.push(`chatters (${plural(t.bursts, "burst")})`);
    if (t.fleeting) out.push(`${num(t.fleeting)} cleared within ${d.settings.fleeting_s} s`);
    if (f) out.push(`follows ${f.first} ${Math.round(f.pct)}% of the time`);
    if (t.stale_hours !== null) out.push(`stuck on for ${num(t.stale_hours)} hours`);
    if (t.unacked && t.unacked >= Math.max(2, t.count * 0.1)) out.push(`${num(t.unacked)} never acknowledged`);
    return out;
  }
  function drawList() {
    const max = Math.max(...d.tags.map((t) => t.count)), at = $("list").scrollTop;
    $("list").innerHTML = d.tags.slice(0, 40).map((t, i) => {
      const n = now.counts[i], why = reasons(t, i);
      return `<button data-i="${i}" aria-pressed="${i === picked}"><b>${esc(t.tag)}</b>
        <span class="n">${n !== t.count ? `<s>${num(t.count)}</s>` : ""}${num(n)}</span>
        <span class="bar"><i style="width:${t.count / max * 100}%"></i>${fixes[i] ? `<i style="width:${n / max * 100}%"></i>` : ""}</span>
        <small>${esc(t.priority === "Unmapped" ? "No priority" : t.priority)}${why.length ? ". " + esc(why[0][0].toUpperCase() + why[0].slice(1)) : ""}</small></button>`;
    }).join("");
    $("list").scrollTop = at;
  }
  function describe(fix) {
    if (fix.remove) return "stop alarming it";
    const parts = [];
    if (fix.behind !== undefined) parts.push(`hide it behind ${d.tags[fix.behind].tag}`);
    if (fix.on) parts.push(`${fix.on} s on-delay`);
    if (fix.off) parts.push(`${fix.off} s off-delay`);
    return parts.join(" and ");
  }
  function drawCurve() {
    const svg = $("curve"), w = svg.clientWidth, h = 170, t = d.tags[picked], fix = fixes[picked] || {};
    if (!w) return;
    const L = 40, R = 86, T = 12, B = 28, X = (i) => L + i / (Sim.STEPS.length - 1) * (w - L - R), Y = (n) => T + (1 - n / t.count) * (h - T - B);
    const pairs = fix.behind === undefined ? d.pairs[picked] : Sim.replayTag(d, picked, { behind: fix.behind });
    const on = Sim.curve(pairs, "on"), off = Sim.curve(pairs, "off");
    const line = (c) => c.map(([, n], i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(n).toFixed(1)}`).join("");
    let y1 = Y(on.at(-1)[1]), y2 = Y(off.at(-1)[1]);
    if (Math.abs(y1 - y2) < 16) { const m = Math.min((y1 + y2) / 2, h - B - 8), s = y1 <= y2 ? -8 : 8; y1 = m + s; y2 = m - s; }
    const mark = (c, kind, col) => { const i = Sim.STEPS.indexOf(fix[kind] || 0); return i > 0 ? `<circle cx="${X(i)}" cy="${Y(c[i][1])}" r="6" fill="${col}"/>` : ""; };
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.innerHTML = `<path d="M${L} ${Y(0)}H${w - R}M${L} ${Y(t.count)}H${w - R}" stroke="var(--line)"/>
      <text x="${L - 6}" y="${Y(t.count) + 4}" text-anchor="end">${t.count}</text><text x="${L - 6}" y="${Y(0) + 4}" text-anchor="end">0</text>
      ${Sim.STEPS.map((s, i) => (i % 2 ? "" : `<text x="${X(i)}" y="${h - 6}" text-anchor="middle">${s} s</text>`)).join("")}
      <path class="l" d="${line(off)}" stroke="var(--h3)"/><path class="l" d="${line(on)}" stroke="var(--go)"/>
      ${mark(off, "off", "var(--h3)")}${mark(on, "on", "var(--go)")}
      <text x="${w - R + 8}" y="${y1 + 4}">On-delay</text><text x="${w - R + 8}" y="${y2 + 4}">Off-delay</text>`;
  }
  function drawTune() {
    const t = d.tags[picked], fix = fixes[picked] || {}, f = follows(picked), why = reasons(t, picked), n = now.counts[picked];
    const best = Math.min(...["on", "off"].map((k) => Sim.curve(d.pairs[picked], k).at(-1)[1]));
    const slide = (kind, label, help) => `<label class="slide"><span>${label}</span><b id="${kind}-v">${fix[kind] || 0} s</b>
      <input type="range" id="fix-${kind}" min="0" max="${Sim.STEPS.length - 1}" value="${Sim.STEPS.indexOf(fix[kind] || 0)}" aria-valuetext="${fix[kind] || 0} seconds"><small>${help}</small></label>`;
    $("tune").innerHTML = `<div><h3>${esc(t.tag)}</h3><p>${esc(t.message !== t.tag ? t.message : "")}</p>
        ${why.length ? `<p class="why">${esc(why.join(", ").replace(/^./, (c) => c.toUpperCase()))}.</p>` : ""}</div>
      <div class="out"><b id="left">${num(n)}</b><span id="left-t"></span></div>
      <div><p class="why">Alarms left at each delay</p><svg id="curve" class="curve" role="img" aria-label="Alarms left at each delay, for an on-delay and an off-delay"></svg></div>
      ${best > t.count * 0.9 ? `<p><b>A delay hardly helps this one.</b> It comes in, stays in, and comes back later. Look at the cause, the setpoint, and whether the operator has something to do.</p>` : ""}
      ${slide("on", "On-delay", "Only sound if it lasts this long. A real alarm also sounds this much later.")}
      ${slide("off", "Off-delay", "Only clear after this much quiet, so quick repeats become one alarm.")}
      ${f ? `<label class="check"><input type="checkbox" id="fix-behind" ${fix.behind !== undefined ? "checked" : ""}><span>Hide it when ${esc(f.first)} is already in, or came in during the last minute</span></label>` : ""}
      <label class="check"><input type="checkbox" id="fix-remove" ${fix.remove ? "checked" : ""}><span>Stop alarming it (the operator has nothing to do)</span></label>
      ${t.priority === "High" ? `<p class="care"><b>This is a high-priority alarm.</b> Check there is still time to act before you delay or hide it.</p>` : ""}
      <p class="care">This is arithmetic on your log. It can't tell you if a change is safe. Take it through change control.</p>`;
    const read = () => {
      const x = { on: Sim.STEPS[$("fix-on").value], off: Sim.STEPS[$("fix-off").value] };
      if (f && $("fix-behind").checked) x.behind = f.index;
      if ($("fix-remove").checked) x.remove = true;
      if (!x.on) delete x.on;
      if (!x.off) delete x.off;
      if (Object.keys(x).length) fixes[picked] = x; else delete fixes[picked];
      for (const k of ["on", "off"]) { $(k + "-v").textContent = (x[k] || 0) + " s"; $("fix-" + k).setAttribute("aria-valuetext", (x[k] || 0) + " seconds"); }
      changed();
    };
    $("tune").querySelectorAll("input").forEach((e) => { e.oninput = read; });
    tuneNumbers();
  }
  function tuneNumbers() {
    const t = d.tags[picked], n = now.counts[picked];
    $("left").textContent = num(n);
    $("left-t").textContent = n === t.count ? "alarms in this log" : `alarms instead of ${num(t.count)} (${Math.round((1 - n / t.count) * 100)}% fewer)`;
    drawCurve();
  }
  function changed() {
    now = Sim.run(d, fixes);
    drawMap(); drawSlot(); drawKpis(); drawList(); tuneNumbers();
    const n = Object.keys(fixes).length, a = base.kpis["Alarms per day"].text, b = now.kpis["Alarms per day"].text;
    $("trial").hidden = !n;
    if (n) {
      $("trial").innerHTML = `<p>Your trial, ${plural(n, "fix").replace("fixs", "fixes")}: <b>${a} to ${b} alarms a day</b></p><button id="t-plan" class="main">Copy fix plan</button><button id="t-clear">Clear</button>`;
      $("t-plan").onclick = (e) => copyPlan(e.currentTarget);
      $("t-clear").onclick = () => { fixes = {}; changed(); drawTune(); };
    }
  }
  function planText() {
    const rows = Object.entries(fixes).map(([i, f]) => `- ${d.tags[i].tag} (${d.tags[i].priority}): ${describe(f)}. ${num(d.tags[i].count)} alarms become ${num(now.counts[i])}.`);
    return [`Alarm fix plan, from ${r.name} (${r.start} to ${r.end})`, r.sample ? "Made-up sample data." : "", "",
      rows.length ? "Fixes to discuss:" : "No fixes tried yet.", ...rows, "",
      ...["Alarms per day", "Peak in 10 min", "Chattering alarms"].map((k) => `${k}: ${base.kpis[k].text} now, ${now.kpis[k].text} with these fixes`), "",
      "Calculated by replaying the log in AlarmLens. Not a safety assessment. Check time to respond, then use change control."]
      .filter((x, i, a) => x || a[i - 1]).join("\n");
  }
  async function copyPlan(b) {
    const was = b.textContent;
    try { await navigator.clipboard.writeText(planText()); b.textContent = "Copied"; } catch { b.textContent = "Copy was blocked"; }
    setTimeout(() => { b.textContent = was; }, 1800);
  }

  // ---- everything else the log says -------------------------------------------------------------------
  function drawFindings() {
    const out = [], s = d.response, mins = (x) => (x < 120 ? `${Math.round(x)} seconds` : `${(x / 60).toFixed(1)} minutes`);
    if (d.floods.length) out.push(`<article><h3>${plural(d.floods.length, "alarm flood")}</h3><ul>${d.floods.slice().sort((a, b) => b.alarms - a.alarms).slice(0, 4).map((f) =>
      `<li>${day(f.start_s)}, ${clock(f.start_s)}: ${num(f.alarms)} alarms in ${f.minutes} minutes</li>`).join("")}</ul><button data-slot="${d.floods.reduce((a, b) => (b.alarms > a.alarms ? b : a)).start_s / Sim.BIN}">Replay the biggest one</button></article>`);
    if (d.follows.length) out.push(`<article><h3>One problem, two alarms</h3><ul>${d.follows.slice(0, 4).map((f) =>
      `<li><b>${esc(f.then)}</b> came in after <b>${esc(f.first)}</b> ${Math.round(f.pct)}% of the time, about ${Math.round(f.delay_s)} seconds later</li>`).join("")}</ul></article>`);
    const stale = d.tags.filter((t) => t.stale_hours !== null);
    if (stale.length) out.push(`<article><h3>Stuck on for over ${d.settings.stale_hours} hours</h3><ul>${stale.slice(0, 5).map((t) => `<li><b>${esc(t.tag)}</b>, ${num(t.stale_hours)} hours</li>`).join("")}</ul></article>`);
    out.push(`<article><h3>How operators answered</h3>${s.has_acks && s.median_s !== null ? `<p>Half of the acknowledged alarms were answered within ${mins(s.median_s)}, and nine in ten within ${mins(s.p90_s)}.</p>
      <p>${s.unacked_pct.toFixed(0)}% were never acknowledged. If people keep ignoring an alarm, it may not need to be one.</p>` : "<p>This log has no acknowledgements, so response times can't be measured.</p>"}</article>`);
    const shade = { High: "--h4", Medium: "--h3", Low: "--h2", Unmapped: "--h1" };
    if (!d.priority.Unmapped || d.priority.Unmapped < 100) out.push(`<article><h3>Priority mix</h3><div class="mix">${Object.entries(d.priority).map(([k, v]) => `<i style="width:${v}%;background:var(${shade[k]})"></i>`).join("")}</div>
      <p>${Object.entries(d.priority).map(([k, v]) => `${k === "Unmapped" ? "No priority" : k} ${v}%`).join(", ")}. A common guide is about 5% high, 15% medium and 80% low.</p></article>`);
    $("findings").innerHTML = out.join("");
    $("findings").querySelectorAll("[data-slot]").forEach((b) => { b.onclick = () => { pickSlot(+b.dataset.slot); document.querySelector(".week").scrollIntoView({ block: "start" }); }; });
  }

  function headline() {
    const k = base.kpis, per = +k["Alarms per day"].value, peak = k["Peak in 10 min"].value, chat = k["Chattering alarms"].value;
    const worst = peak > d.settings.flood_threshold ? `, and ${num(peak)} in the worst ten minutes` : "";
    if (k["Alarms per day"].status === "bad") return `${num(per)} alarms a day${worst}`;
    if (worst) return `${num(per)} alarms a day${worst}`;
    return chat ? `${num(per)} alarms a day, and ${plural(chat, "alarm")} that won't settle` : `${num(per)} alarms a day, with no floods`;
  }

  function show(result) {
    r = result; d = r.data; fixes = {}; base = now = Sim.run(d);
    picked = Math.max(0, d.tags.findIndex((t, i) => Sim.suggest(t, d.pairs[i])));
    slot = base.bins.indexOf(Math.max(...base.bins));
    $("headline").textContent = headline();
    $("meta").textContent = `${r.sample ? "Made-up sample data. " : ""}${r.name}, ${plural(r.activations, "alarm")}, ${day(0)} to ${day((d.bins - 1) * Sim.BIN)}`;
    $("notes").innerHTML = r.notes.map((n) => `<p>${esc(n)}</p>`).join("");
    const t = d.settings.flood_threshold, a = Math.floor(t / 3), b = Math.floor(t * 0.7);
    $("scale").innerHTML = [[1, a < 1 ? "quiet" : `1 to ${a}`], [2, `up to ${b}`], [3, `up to ${t}, near the limit`], [4, `over ${t}, a flood`], [5, `over ${t * 3}`]]
      .map(([i, x]) => `<span><i style="background:var(--h${i})"></i>${x}</span>`).join("");
    $("result").hidden = false; $("trial").hidden = true; $("new").hidden = false; $("again").hidden = false; $("start").hidden = true;
    drawMap(); drawSlot(); drawKpis(); drawList(); drawTune(); drawFindings();
    scrollTo({ top: 0 });
  }

  // ---- matching someone else's columns ---------------------------------------------------------------
  // seen: what bridge.peek returns. done(options) runs the log again with the answers.
  function match(seen, why, done) {
    const ask = [["time", "When it happened"], ["tag", "Which alarm"], ["state", "Came in or cleared"], ["priority", "Priority (optional)"], ["message", "Description (optional)"]];
    const pick = { ...seen.guess }, el = $("match");
    const words = () => {
      const v = seen.values[pick.state];
      if (!pick.state) return "";
      if (!v) return "<p>That column has too many different values to be the state. Pick another one.</p>";
      return `<h3>What do the words in “${esc(pick.state)}” mean?</h3><div class="words">${v.map((x, i) => `<label>${esc(x.value)} (${num(x.count)} rows)<select data-word="${i}">
        ${[["", "Ignore it"], ["ACTIVE", "Alarm came in"], ["CLEARED", "Alarm cleared"], ["ACK", "Operator acknowledged"]].map(([k, t]) => `<option value="${k}"${x.guess === k ? " selected" : ""}>${t}</option>`).join("")}</select></label>`).join("")}</div>`;
    };
    el.innerHTML = `<div><h2 id="match-h">Match your columns</h2><p>${esc(why)}</p></div>
      <div class="scroll"><table><tr>${seen.columns.map((c) => `<th data-c="${esc(c)}">${esc(c)}</th>`).join("")}</tr>${seen.rows.map((x) => `<tr>${x.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</table></div>
      <div class="opts">${ask.map(([k, t]) => `<label>${t}<select id="m-${k}"><option value="">Choose a column</option>${seen.columns.map((c) => `<option${pick[k] === c ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>`).join("")}</div>
      <div id="m-words" class="panelwords">${words()}</div>
      <div class="row"><button id="m-go" class="main">Read my log</button></div>
      <p>This browser remembers your answers for files with the same columns.</p>`;
    const sync = () => {
      $("m-go").disabled = !(pick.time && pick.tag && pick.state && seen.values[pick.state]);
      el.querySelectorAll("th").forEach((th) => th.classList.toggle("on", [pick.time, pick.tag, pick.state].includes(th.dataset.c)));
    };
    ask.forEach(([k]) => { $("m-" + k).onchange = (e) => { pick[k] = e.target.value || null; if (k === "state") $("m-words").innerHTML = words(); sync(); }; });
    $("m-go").onclick = () => {
      const state_map = {};
      el.querySelectorAll("[data-word]").forEach((s) => { state_map[seen.values[pick.state][s.dataset.word].value] = s.value || "OTHER"; });
      const o = { state_map };
      ask.forEach(([k]) => { if (pick[k]) o["col_" + k] = pick[k]; });
      done(o);
    };
    el.hidden = false; sync(); el.scrollIntoView({ block: "start" });
  }

  let drag = false;
  const at = (e) => {
    const b = $("map").getBoundingClientRect(), x = Math.floor((e.clientX - b.left - geo.left) / geo.cw), y = Math.floor((e.clientY - b.top - geo.top) / geo.h);
    if (x >= 0 && x < 144 && y >= 0 && y < geo.days) { const i = y * 144 + x - geo.first; if (i >= 0 && i < d.bins) pickSlot(i); }
  };
  $("map").addEventListener("pointerdown", (e) => { drag = true; at(e); });
  $("map").addEventListener("pointermove", (e) => { if (drag) at(e); });
  addEventListener("pointerup", () => { drag = false; });
  addEventListener("pointercancel", () => { drag = false; });
  $("map").addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -144, ArrowDown: 144 }[e.key];
    if (step) { e.preventDefault(); pickSlot(slot + step); }
  });
  $("list").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    picked = +b.dataset.i; drawList(); drawTune(); $("list").querySelector("[aria-pressed=true]").focus({ preventScroll: true });
    if (innerWidth <= 900) $("tune").scrollIntoView({ block: "start" });
  });
  $("suggest").onclick = (e) => {
    let n = 0;
    d.tags.forEach((t, i) => { const s = Sim.suggest(t, d.pairs[i]); if (s && !fixes[i]) { fixes[i] = s; n++; } const f = follows(i); if (f && t.priority !== "High" && !fixes[i]) { fixes[i] = { behind: f.index }; n++; } });
    const b = e.currentTarget;
    if (n) { changed(); drawTune(); } else { b.textContent = "Nothing more to suggest"; setTimeout(() => { b.textContent = "Suggest starting points"; }, 2000); }
  };
  $("plan").onclick = (e) => copyPlan(e.currentTarget);
  const redraw = () => { if (d && !$("result").hidden) { drawMap(); drawCurve(); } };
  const ro = new ResizeObserver(redraw);
  ro.observe(document.querySelector(".weekgrid"));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  document.fonts?.ready.then(redraw);

  return { show, match, esc };
})();
