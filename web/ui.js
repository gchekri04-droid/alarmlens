// Draws one analyzed log and lets you try fixes on it. No loading or Python here: app.js does that.
"use strict";

const UI = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n) => Math.round(n).toLocaleString("en-US");
  const plural = (n, word) => `${num(n)} ${word}${n === 1 ? "" : "s"}`;
  const STATUS = { ok: ["In range", "M6 0a6 6 0 100 12A6 6 0 006 0"], warn: ["Watch", "M6 0l6 12H0z"], bad: ["Too high", "M0 0h12v12H0z"], na: ["Not measured", "M0 5h12v2H0z"] };
  let r, d, base, now, fixes, picked, slot, geo = {}, layer, bars, events, timer = 0, view = "clock";

  const date = (s) => new Date((d.t0 + s) * 1000); // log times have no zone, so read and print them as UTC
  const fmt = (s, o) => date(s).toLocaleString("en-GB", { timeZone: "UTC", ...o });
  const clock = (s, sec) => fmt(s, { hour: "2-digit", minute: "2-digit", ...(sec && { second: "2-digit" }) });
  const day = (s) => fmt(s, { weekday: "short", day: "numeric", month: "short" });
  const cssVar = (name) => { const p = document.createElement("i"); p.style.color = `var(${name})`; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; };

  // ---- screens ------------------------------------------------------------------------------------
  const SCREENS = ["watch", "fix", "report", "log"];
  function route() {
    const want = location.hash.slice(1), s = SCREENS.includes(want) && (d || want === "log") ? want : d ? "watch" : "log";
    if (s !== "watch" && s !== "fix") stop();
    document.body.dataset.screen = s;
    document.querySelectorAll("[data-go]").forEach((b) => {
      b.disabled = !d && b.dataset.go !== "log";
      if (b.dataset.go === s) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    scrollTo(0, 0);
    if (d && s === "report") drawPlan();
    redraw();
  }
  function go(s) { if (location.hash === "#" + s) route(); else location.hash = s; }

  // ---- the map of the whole log ---------------------------------------------------------------------
  const phone = matchMedia("(max-width: 1000px)");
  function level(n) {
    const t = d.settings.flood_threshold;
    return n === 0 ? 0 : n <= t / 3 ? 1 : n <= t * 0.7 ? 2 : n <= t ? 3 : n <= t * 3 ? 4 : 5;
  }
  function setSize(c, w, h) {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    c.width = Math.round(w * ratio); c.height = Math.round(h * ratio);
    const g = c.getContext("2d"); g.scale(ratio, ratio); return g;
  }
  // The clock: one ring per day (the first day inside), midnight at the top. A long log shows one week at a time.
  const ANGLE = Math.PI * 2 / 144;
  function paintClock(box) {
    const w = box.clientWidth, H = phone.matches ? Math.min(w, 420) : box.clientHeight, first = Math.floor((d.t0 % 86400) / Sim.BIN);
    const all = Math.ceil((first + d.bins) / 144), week = all <= 8 ? 0 : Math.floor((first + slot) / 144 / 7) * 7, days = all <= 8 ? all : 7;
    const R = Math.min(w, H) / 2 - 22, r0 = R * 0.36, rw = (R - r0) / days, cx = w / 2, cy = H / 2;
    geo = { w, H, first, week, days, R, r0, rw, cx, cy, long: all > 8 };
    if (geo.long) $("viewnote").textContent = "Each ring is a day, one week at a time.";
    layer = document.createElement("canvas");
    const g = setSize(layer, w, H), cols = [0, 1, 2, 3, 4, 5].map((i) => cssVar("--h" + i));
    for (let k = week * 144; k < (week + days) * 144; k++) {
      const n = now.bins[k - first];
      if (n === undefined) continue;
      const a = (k % 144) * ANGLE - Math.PI / 2, b = r0 + (Math.floor(k / 144) - week) * rw, l = level(n), gap = Math.min(3, rw * 0.2);
      g.beginPath(); g.arc(cx, cy, b + rw - gap, a, a + ANGLE * 0.84); g.arc(cx, cy, b, a + ANGLE * 0.84, a, true); g.closePath();
      g.fillStyle = cols[l];
      if (l > 3) { g.shadowColor = cols[l]; g.shadowBlur = 20; }
      g.fill(); g.shadowBlur = 0;
    }
    g.font = '500 14px "Chakra Petch", sans-serif'; g.fillStyle = cssVar("--mute"); g.textAlign = "center"; g.textBaseline = "middle";
    for (let hr = 0; hr < 24; hr += 3) { const a = hr * 6 * ANGLE - Math.PI / 2; g.fillText(String(hr).padStart(2, "0"), cx + Math.cos(a) * (R + 13), cy + Math.sin(a) * (R + 13)); }
  }
  function drawClock(g) {
    const { cx, cy, R, r0, rw, first, week } = geo, k = first + slot, a = (k % 144 + 0.42) * ANGLE - Math.PI / 2, go = cssVar("--go");
    if (g.createConicGradient) {
      const sweep = g.createConicGradient(a - 1.1, cx, cy), end = 1.1 / (Math.PI * 2);
      sweep.addColorStop(0, "rgba(47,240,164,0)"); sweep.addColorStop(end, "rgba(47,240,164,.3)"); sweep.addColorStop(end + 0.001, "rgba(47,240,164,0)");
      g.fillStyle = sweep; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.arc(cx, cy, r0, 7, 0, true); g.fill();
    }
    const spot = (x) => [cx + Math.cos(a) * x, cy + Math.sin(a) * x], n = now.bins[slot];
    g.strokeStyle = go; g.lineWidth = 2; g.shadowColor = go; g.shadowBlur = 12;
    g.beginPath(); g.moveTo(...spot(r0)); g.lineTo(...spot(R + 3)); g.stroke();
    g.fillStyle = cssVar("--ink"); g.beginPath(); g.arc(...spot(r0 + (Math.floor(k / 144) - week + 0.45) * rw), 6, 0, 7); g.fill(); g.shadowBlur = 0;
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = cssVar(n > d.settings.flood_threshold ? "--bad" : "--ink");
    g.font = `600 ${Math.round(r0 * 0.72)}px "Chakra Petch", sans-serif`; g.fillText(n, cx, cy - r0 * 0.1);
    g.font = '500 14px "Chakra Petch", sans-serif'; g.fillStyle = cssVar("--mute");
    g.fillText(`${fmt(slot * Sim.BIN, { weekday: "short" })} ${clock(slot * Sim.BIN)}`, cx, cy + r0 * 0.48);
  }

  // The blocks change only with a fix or a new size, so they are drawn once and copied while the log plays.
  function paint() {
    const box = document.querySelector(".mapbox");
    if (!box.clientWidth || !d) return;
    if (view === "clock") paintClock(box); else paintRows(box);
    paintStrip(); drawMap();
  }
  function paintRows(box) {
    const w = box.clientWidth, small = w < 560;
    const first = Math.floor((d.t0 % 86400) / Sim.BIN), days = Math.ceil((first + d.bins) / 144);
    const left = small ? 40 : 84, top = 24, room = (phone.matches ? 250 : box.clientHeight) - top;
    const h = Math.max(6, Math.min(72, room / days)), cw = (w - left) / 144, H = top + days * h;
    geo = { left, top, h, cw, first, days, w, H, gap: h > 10 ? 4 : h > 7 ? 1 : 0 };
    const cols = [0, 1, 2, 3, 4, 5].map((i) => cssVar("--h" + i));
    layer = document.createElement("canvas");
    const g = setSize(layer, w, H);
    g.font = '500 14px "Chakra Petch", sans-serif'; g.fillStyle = cssVar("--mute"); g.textBaseline = "middle";
    for (let hr = 0; hr < 24; hr += small ? 6 : 3) g.fillText(String(hr).padStart(2, "0") + ":00", left + hr * 6 * cw, 10);
    for (let y = 0, every = Math.ceil(18 / h); y < days; y += every)
      g.fillText(fmt(y * 86400 - first * Sim.BIN, small ? { weekday: "short" } : { weekday: "short", day: "numeric", month: "short" }), 0, top + y * h + (h - geo.gap) / 2);
    now.bins.forEach((n, i) => {
      const x = left + ((first + i) % 144) * cw, y = top + Math.floor((first + i) / 144) * h, l = level(n);
      g.fillStyle = cols[l];
      if (l > 3) { g.shadowColor = cols[l]; g.shadowBlur = 16; }
      g.fillRect(x, y, Math.max(cw - 0.8, 1), h - geo.gap);
      g.shadowBlur = 0;
    });
  }
  function paintStrip() {
    const s = $("strip"), sw = s.clientWidth, sh = s.clientHeight, cols = [0, 1, 2, 3, 4, 5].map((i) => cssVar("--h" + i));
    const most = base.bins.reduce((a, b) => Math.max(a, b), 1);
    bars = document.createElement("canvas");
    const g = setSize(bars, sw, sh);
    const bw = Math.max(1, sw / d.bins - 0.3), columns = Math.min(sw, d.bins);
    for (let c = 0; c < columns; c++) { // one bar per pixel at most; it shows the worst slot it covers
      let n = 0;
      for (let i = Math.floor(c * d.bins / columns); i < Math.floor((c + 1) * d.bins / columns); i++) n = Math.max(n, now.bins[i]);
      const z = Math.sqrt(n / most) * (sh - 4);
      g.fillStyle = cols[Math.max(1, level(n))]; g.fillRect(c * sw / columns, sh - z, bw, z);
    }
  }
  function drawMap() {
    if (!layer || !geo.w) return;
    if (geo.long && Math.floor((geo.first + slot) / 144 / 7) * 7 !== geo.week) paintClock(document.querySelector(".mapbox"));
    const c = $("map"), g = setSize(c, geo.w, geo.H);
    c.style.height = geo.H + "px";
    g.drawImage(layer, 0, 0, geo.w, geo.H);
    if (view === "clock") drawClock(g); else drawRows(g);
    const s = $("strip"), sw = s.clientWidth, sh = s.clientHeight, q = setSize(s, sw, sh);
    q.drawImage(bars, 0, 0, sw, sh);
    q.fillStyle = cssVar("--go"); q.fillRect((slot + 0.5) / d.bins * sw - 1, 0, 2, sh);
  }
  function drawRows(g) {
    const { left, top, h, cw, first, days, w, gap } = geo, k = first + slot;
    const x = left + (k % 144) * cw, y = top + Math.floor(k / 144) * h;
    if (timer) { // what has not been played yet is dimmed
      g.fillStyle = "rgba(6,13,11,.62)"; g.fillRect(x + cw, y - 1, w - x - cw, h - gap + 2); g.fillRect(left, y + h - gap / 2, w - left, (days + 1) * h);
    }
    g.strokeStyle = cssVar("--ink"); g.lineWidth = 2;
    g.strokeRect(x - 2, y - 1, Math.max(cw, 4) + 3, h - gap + 2);
  }
  function pickSlot(i) { slot = Math.max(0, Math.min(d.bins - 1, i)); drawMap(); drawSlot(); }

  // Every alarm the operator would see, in order, so a slot can be looked up quickly while playing.
  function listEvents() {
    events = [];
    d.pairs.forEach((_, i) => Sim.replayTag(d, i, fixes[i]).forEach(([on]) => events.push([on, i])));
    events.sort((a, b) => a[0] - b[0]);
  }
  function findEvent(time) {
    let lo = 0, hi = events.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (events[m][0] < time) lo = m + 1; else hi = m; }
    return lo;
  }
  function drawSlot() {
    const from = slot * Sim.BIN, to = from + Sim.BIN, last = slot === d.bins - 1;
    const rows = events.slice(findEvent(from), last ? undefined : findEvent(to)), n = now.bins[slot], was = base.bins[slot];
    const word = n === 1 ? "alarm" : "alarms";
    $("scrub").value = slot; $("scrub").setAttribute("aria-valuetext", `${day(from)} ${clock(from)}, ${n} ${word}`);
    $("when").textContent = `${fmt(from, { weekday: "short" })} ${clock(from)}, ${n} ${word}`;
    $("slot").innerHTML = `<h2>${day(from)}, ${clock(from)} to ${clock(to)}</h2>
      <p class="${n > d.settings.flood_threshold ? "hot" : ""}"><span class="big">${n}</span> ${word}${was !== n ? `, was ${was}` : ""}</p>
      ${n > 1 ? `<p class="mute">One every ${num(600 / n)} seconds</p>` : ""}
      ${rows.length ? `<ol tabindex="0" aria-label="Alarms in the order they came in">${rows.map(([on, i], k) =>
        `<li><time>${clock(on, true)}</time><span><b>${esc(d.tags[i].tag)}</b>${k === 0 && rows.length > 2 ? "<small>First one in</small>" : ""}</span></li>`).join("")}</ol>` : `<p class="mute">Quiet</p>`}
      <button id="worst">Go to the worst ten minutes</button>`;
    $("worst").onclick = () => { stop(); pickSlot(now.bins.indexOf(Math.max(...now.bins))); };
  }

  // ---- playing the log --------------------------------------------------------------------------------
  // About 40 seconds for any log, and it lingers on every flood so nobody misses one.
  function step() {
    if (slot >= d.bins - 1) { stop(); return; }
    const limit = d.settings.flood_threshold, end = Math.min(d.bins - 1, slot + Math.ceil(d.bins / 600));
    let next = slot + 1;
    while (next < end && now.bins[next] <= limit) next++;
    timer = setTimeout(step, now.bins[next] > limit ? 900 : 65);
    pickSlot(next);
  }
  function play() { if (slot >= d.bins - 1) slot = 0; timer = setTimeout(step, 65); playIcon(); drawMap(); drawSlot(); }
  function stop() { if (!timer) return; clearTimeout(timer); timer = 0; playIcon(); if (d) drawMap(); }
  function playIcon() {
    $("play").innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${timer ? "M3 2h5v16H3zM12 2h5v16h-5z" : "M4 1l14 9-14 9z"}"/></svg>`;
    $("play").setAttribute("aria-label", timer ? "Pause" : "Play the log");
  }

  // ---- figures ------------------------------------------------------------------------------------
  function drawKpis() {
    const full = { "Alarms per day": 300, "Average per 10 min": 2, "Time in flood": 5, "Peak in 10 min": d.settings.flood_threshold, "Top-10 share of load": 5, "Chattering alarms": 1, "Stale alarms": 5, "High-priority share": 15 };
    const guide = { "Alarms per day": "Good to 150, limit 300", "Average per 10 min": "Good to 1, limit 2", "Time in flood": "Good to 1%, limit 5%", "Peak in 10 min": `Up to ${d.settings.flood_threshold}`, "Top-10 share of load": "Good to 1%, limit 5%", "Chattering alarms": "Should be 0", "Stale alarms": "Fewer than 5", "High-priority share": "About 5%" };
    $("kpis").innerHTML = r.kpis.map((k) => {
      const a = base.kpis[k.name], b = now.kpis[k.name], [word, shape] = STATUS[b.status];
      return `<div class="kpi ${b.status}"><h2>${esc(k.name)}</h2><b>${a.text !== b.text ? `<s>${a.text}</s>` : ""}${b.text}</b>
        <i style="--w:${Math.min(100, b.value / full[k.name] * 100)}%"></i>
        <p><span class="st"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="${shape}"/></svg>${word}</span> ${esc(k.status === "na" ? k.target : guide[k.name])}</p></div>`;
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
    $("tune").innerHTML = `<div><h2>${esc(t.tag)}</h2><p>${esc(t.message !== t.tag ? t.message : "")}</p>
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
  const fixCount = () => { const n = Object.keys(fixes).length; return `${n} ${n === 1 ? "fix" : "fixes"}`; };
  function changed() {
    now = Sim.run(d, fixes);
    listEvents(); paint(); drawSlot(); drawKpis(); drawList(); tuneNumbers(); drawPlan();
    const none = !Object.keys(fixes).length;
    $("trial").hidden = $("t-clear").hidden = none;
    $("trial").innerHTML = none ? "" : `${fixCount()}: <b>${base.kpis["Alarms per day"].text} to ${now.kpis["Alarms per day"].text}</b> alarms a day`;
  }
  function drawPlan() {
    const list = Object.entries(fixes);
    $("planbox").innerHTML = list.length ? `<p class="hero"><s>${base.kpis["Alarms per day"].text}</s> ${now.kpis["Alarms per day"].text} <small>alarms a day with ${fixCount()}</small></p>
      <ul>${list.map(([i, f]) => `<li><b>${esc(d.tags[i].tag)}</b>: ${esc(describe(f))}. ${num(d.tags[i].count)} becomes ${num(now.counts[i])}.</li>`).join("")}</ul>
      <p class="mute">Arithmetic on the log, not a safety check. Take changes through change control.</p>`
      : `<p>No fixes yet. Try a delay on one alarm in the Fix lab, and it shows up here.</p>`;
    $("plan").hidden = !list.length;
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
    if (d.floods.length) out.push(`<article class="box"><h3>${plural(d.floods.length, "alarm flood")}</h3><ul>${d.floods.slice().sort((a, b) => b.alarms - a.alarms).slice(0, 4).map((f) =>
      `<li>${day(f.start_s)}, ${clock(f.start_s)}: ${num(f.alarms)} alarms in ${f.minutes} minutes</li>`).join("")}</ul><button data-slot="${d.floods.reduce((a, b) => (b.alarms > a.alarms ? b : a)).start_s / Sim.BIN}">Replay the biggest one</button></article>`);
    if (d.follows.length) out.push(`<article class="box"><h3>One problem, two alarms</h3><ul>${d.follows.slice(0, 4).map((f) =>
      `<li><b>${esc(f.then)}</b> came in after <b>${esc(f.first)}</b> ${Math.round(f.pct)}% of the time, about ${Math.round(f.delay_s)} seconds later</li>`).join("")}</ul></article>`);
    const stale = d.tags.filter((t) => t.stale_hours !== null);
    if (stale.length) out.push(`<article class="box"><h3>Stuck on for over ${d.settings.stale_hours} hours</h3><ul>${stale.slice(0, 5).map((t) => `<li><b>${esc(t.tag)}</b>, ${num(t.stale_hours)} hours</li>`).join("")}</ul></article>`);
    out.push(`<article class="box"><h3>How operators answered</h3>${s.has_acks && s.median_s !== null ? `<p>Half of the acknowledged alarms were answered within ${mins(s.median_s)}, and nine in ten within ${mins(s.p90_s)}.</p>
      <p>${s.unacked_pct.toFixed(0)}% were never acknowledged. If people keep ignoring an alarm, it may not need to be one.</p>` : "<p>This log has no acknowledgements, so response times can't be measured.</p>"}</article>`);
    const shade = { High: "--h4", Medium: "--h3", Low: "--h2", Unmapped: "--h1" };
    if (!d.priority.Unmapped || d.priority.Unmapped < 100) out.push(`<article class="box"><h3>Priority mix</h3><div class="mix">${Object.entries(d.priority).map(([k, v]) => `<i style="width:${v}%;background:var(${shade[k]})"></i>`).join("")}</div>
      <p>${Object.entries(d.priority).map(([k, v]) => `${k === "Unmapped" ? "No priority" : k} ${v}%`).join(", ")}. A common guide is about 5% high, 15% medium and 80% low.</p></article>`);
    $("findings").innerHTML = out.join("");
    $("findings").querySelectorAll("[data-slot]").forEach((b) => { b.onclick = () => { pickSlot(Math.floor(+b.dataset.slot)); go("watch"); }; });
  }

  function headline() {
    const k = base.kpis, per = +k["Alarms per day"].value, peak = k["Peak in 10 min"].value, chat = k["Chattering alarms"].value;
    const worst = peak > d.settings.flood_threshold ? `, and ${num(peak)} in the worst ten minutes` : "";
    if (k["Alarms per day"].status === "bad") return `${num(per)} alarms a day${worst}`;
    if (worst) return `${num(per)} alarms a day${worst}`;
    return chat ? `${num(per)} alarms a day, and ${plural(chat, "alarm")} that won't settle` : `${num(per)} alarms a day, with no floods`;
  }

  function show(result) {
    stop(); r = result; d = r.data; fixes = {}; base = now = Sim.run(d);
    picked = Math.max(0, d.tags.findIndex((t, i) => Sim.suggest(t, d.pairs[i])));
    slot = base.bins.indexOf(Math.max(...base.bins));
    $("headline").textContent = headline();
    $("meta").textContent = `${r.sample ? "Made-up sample data. " : ""}${r.name}, ${plural(r.activations, "alarm")}, ${day(0)} to ${day((d.bins - 1) * Sim.BIN)}`;
    $("notes").innerHTML = r.notes.map((n) => `<p>${esc(n)}</p>`).join("");
    const t = d.settings.flood_threshold, a = Math.floor(t / 3), b = Math.floor(t * 0.7);
    $("scale").innerHTML = [[1, a < 1 ? "quiet" : `1 to ${a}`], [2, `up to ${b}`], [3, `up to ${t}, near the limit`], [4, `over ${t}, a flood`], [5, `over ${t * 3}`]]
      .map(([i, x]) => `<span><i style="background:var(--h${i})"></i>${x}</span>`).join("");
    $("again").hidden = false; $("scrub").max = d.bins - 1;
    $("trial").hidden = $("t-clear").hidden = true;
    listEvents(); drawSlot(); drawKpis(); drawList(); drawTune(); drawFindings(); drawPlan();
    go("watch");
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

  function rowsAt(x, y) {
    const row = Math.floor((y - geo.top) / geo.h), col = Math.floor((x - geo.left) / geo.cw);
    return row >= 0 && row < geo.days && col >= 0 && col < 144 ? row * 144 + col - geo.first : -1;
  }
  function clockAt(x, y) {
    const ring = Math.floor((Math.hypot(x - geo.cx, y - geo.cy) - geo.r0) / geo.rw);
    const col = Math.floor(((Math.atan2(y - geo.cy, x - geo.cx) + Math.PI / 2) / ANGLE + 144) % 144);
    return ring >= 0 && ring < geo.days ? (geo.week + ring) * 144 + col - geo.first : -1;
  }
  function setView(v) {
    view = v;
    document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.view === v));
    $("viewnote").textContent = v === "clock" ? "Each ring is a day, the first one inside." : "Each row is a day.";
    paint();
  }
  document.querySelectorAll("[data-view]").forEach((b) => { b.onclick = () => setView(b.dataset.view); });
  let drag = null;
  const at = (e) => {
    const c = e.currentTarget, b = c.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    const i = c.id === "strip" ? Math.floor(x / b.width * d.bins) : view === "clock" ? clockAt(x, y) : rowsAt(x, y);
    if (i >= 0 && i < d.bins) { stop(); pickSlot(i); }
  };
  for (const id of ["map", "strip"]) {
    $(id).addEventListener("pointerdown", (e) => { drag = id; at(e); });
    $(id).addEventListener("pointermove", (e) => { if (drag === id) at(e); });
  }
  addEventListener("pointerup", () => { drag = null; });
  addEventListener("pointercancel", () => { drag = null; });
  $("map").addEventListener("keydown", (e) => {
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -144, ArrowDown: 144 }[e.key];
    if (move) { e.preventDefault(); stop(); pickSlot(slot + move); }
  });
  $("scrub").oninput = (e) => { stop(); pickSlot(+e.target.value); };
  $("play").onclick = () => (timer ? stop() : play());
  $("t-clear").onclick = () => { fixes = {}; changed(); drawTune(); };
  document.querySelectorAll("[data-go]").forEach((b) => { b.onclick = () => go(b.dataset.go); });
  $("list").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    picked = +b.dataset.i; drawList(); drawTune(); $("list").querySelector("[aria-pressed=true]").focus({ preventScroll: true });
    if (phone.matches) $("tune").scrollIntoView({ block: "start" });
  });
  $("suggest").onclick = (e) => {
    let n = 0;
    d.tags.forEach((t, i) => { const s = Sim.suggest(t, d.pairs[i]); if (s && !fixes[i]) { fixes[i] = s; n++; } const f = follows(i); if (f && t.priority !== "High" && !fixes[i]) { fixes[i] = { behind: f.index }; n++; } });
    const b = e.currentTarget;
    if (n) { changed(); drawTune(); } else { b.textContent = "Nothing more to suggest"; setTimeout(() => { b.textContent = "Suggest starting points"; }, 2000); }
  };
  $("plan").onclick = (e) => copyPlan(e.currentTarget);
  function redraw() { if (d) { paint(); drawCurve(); } }

  // The start screen's backdrop: a pattern in the shape of the map, not data.
  function drawScan() {
    const c = $("scan"), w = c.clientWidth, h = c.clientHeight;
    if (!w) return;
    const g = setSize(c, w, h), size = 12, cols = [1, 2].map((i) => cssVar("--h" + i));
    for (let y = 0, k = 7; y < h; y += 46) for (let x = 0; x < w; x += size) {
      k = (k * 16807) % 2147483647;
      g.globalAlpha = (k % 100) / 160; g.fillStyle = cols[k % 5 ? 0 : 1]; g.fillRect(x, y, size - 2, 40);
    }
  }
  const ro = new ResizeObserver(() => { redraw(); drawScan(); });
  ro.observe(document.querySelector(".vis")); ro.observe($("scan"));
  document.fonts?.ready.then(redraw);
  addEventListener("hashchange", route);
  playIcon(); setView("clock"); route();

  return { show, match, go, esc };
})();
