// The AlarmLens window: a plant you click into (area, machine, alarm, fix). Everything opens in this one window.
// plant.js groups the alarms into machines, sim.js replays the log, app.js reads the file.
"use strict";

const UI = (() => {
  const el = (id) => document.getElementById(id), all = (q) => [...document.querySelectorAll(q)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const num = (n) => Math.round(n).toLocaleString("en-US");
  const calm = matchMedia("(prefers-reduced-motion: reduce)"), small = matchMedia("(max-width: 760px)");
  const middle = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const LABEL = Review.LABEL;
  const EXAMPLE = ["MIX1_A", "OVEN1_A", "PACK1_A", "ROB1_A", "LAB1_A", "SORT1_A", "CONV1_A", "INS1_A", "BOILER_A", "GAS_A", "AIR_A"];

  let file = null, d = null, base = null, now = null, days = 0, first = 0, share = 0, facts = [];
  let plant = Plant.from(EXAMPLE.map((tag, i) => ({ tag, message: "", count: 11 - i })));
  let machineOf = [], tags = [], sole = null, cam = null, raf = 0;
  const S = { area: null, m: null, i: null, panel: null }; // where the user is
  let delay = {};      // the delay being tried, per alarm
  let decided = {};    // what the team decided: {choice, delay, risk, act, why, who, role, at}
  let log = [];        // every decision and change of decision, in order
  let me = { who: "", role: "" };
  let later = null;    // a log from after the change: {file, run, cmp}
  let view = "plan", rank = "count", editing = null, pending = null;

  // What the user renamed, kept in this browser only.
  const names = {
    get() { try { return JSON.parse(localStorage.getItem("alarmlens-plant")) || {}; } catch { return {}; } },
    set(key, value) { try { localStorage.setItem("alarmlens-plant", JSON.stringify({ ...names.get(), [key]: value })); } catch { /* private window */ } },
  };

  // The review of a real log is kept in this browser, so closing the window does not lose it. Samples are not kept.
  const reviewKey = () => `alarmlens-review:${file.name}|${file.start}|${file.end}|${file.activations}`;
  function keep() {
    if (file.sample) return;
    const items = {};
    for (const i in decided) items[d.tags[i].tag] = decided[i];
    try { localStorage.setItem(reviewKey(), JSON.stringify({ items, log })); localStorage.setItem("alarmlens-me", JSON.stringify(me)); } catch { /* private window */ }
  }
  function recall() {
    try { return JSON.parse(localStorage.getItem(reviewKey())) || null; } catch { return null; }
  }

  const text = (i) => { const t = d.tags[i], m = t.message.trim(); return m && m !== "nan" ? m : t.tag; };
  const machine = (id) => plant.machines.find((m) => m.id === id), area = (id) => plant.areas.find((a) => a.id === id);
  const at = (s, o) => new Date((d.t0 + s) * 1000).toLocaleString("en-GB", { timeZone: "UTC", ...o });
  const clock = (s) => at(s, { hour: "2-digit", minute: "2-digit" });
  const period = () => { const h = d.bins / 6; return h >= 36 ? `${Math.round(h / 24)} days` : h >= 1.5 ? `${Math.round(h)} hours` : "about an hour"; };
  const counts = () => (view === "later" && later ? later.cmp.scaled : view === "now" ? base.counts : now.counts);
  const load = (m) => (now ? m.alarms.reduce((a, i) => a + counts()[i], 0) : 0);
  const areaLoad = (a) => a.machines.reduce((s, m) => s + load(m), 0);
  const hot = (n) => !!base && n / base.total >= 0.08;

  // ---- what the log shows about an alarm, and the first thing to consider ----------------------------
  function readFacts() {
    facts = d.tags.map((t, i) => {
      const p = d.pairs[i], s = Sim.suggest(t, p), f = d.follows.find((x) => x.then === t.tag), per = days >= 1 ? Math.round(t.count / days) : 0;
      const stays = middle(p.filter((x) => x[1] !== null).map((x) => x[1] - x[0]));
      if (t.stale_hours !== null) {
        return { kind: "cause", short: `On for ${num(t.stale_hours)} hours`,
          say: `It has been on for <b>${num(t.stale_hours)} hours</b>. An alarm that is always on stops telling anyone anything.` };
      }
      if (s) {
        delay[i] = s;
        return { kind: "flicker", short: "Comes and goes within seconds", say: t.fleeting
          ? `<b>${num(t.fleeting)} of ${num(t.count)}</b> times it cleared by itself within ${d.settings.fleeting_s} seconds. A short delay keeps the ones that last.`
          : "It comes back again and again within a short time. A short delay turns those repeats into one alarm." };
      }
      const lead = f ? d.tags.findIndex((x) => x.tag === f.first) : -1;
      const after = lead < 0 ? "" : ` ${num(f.times)} times it came right after “${esc(text(lead))}”.`;
      if (lead >= 0 && f.times >= t.count / 2) { // hiding it only helps when most of them follow
        return { kind: "follow", lead, short: `Mostly follows “${text(lead)}”`,
          say: `When <b>${esc(text(lead))}</b> comes in, this one follows ${num(f.times)} times out of ${num(d.tags[lead].count)}. It may be two alarms for one problem.` };
      }
      return { kind: "cause", short: per > 1 ? `Comes back ${num(per)} times a day` : `${num(t.count)} time${t.count === 1 ? "" : "s"} in this log`,
        say: `It ${per > 1 ? `comes back about <b>${num(per)} times a day</b>` : `came in <b>${num(t.count)} time${t.count === 1 ? "" : "s"}</b>`}${stays === undefined ? "" : ` and usually stays for ${stays < 90 ? `${Math.round(stays)} seconds` : `${num(stays / 60)} minutes`}`}. The log shows no quick repeats that a delay would solve. Look for what keeps causing it.${after}` };
    });
  }
  const real = (x) => !!x && !!(x.on || x.off);
  const fixOf = (i, x = delay[i]) => (facts[i].kind === "flicker" ? (real(x) ? x : null) : facts[i].kind === "follow" ? { behind: facts[i].lead } : null);
  const words = (i, choice, x = delay[i]) => (choice !== "change" ? LABEL[choice]
    : facts[i].kind === "follow" ? `Propose hiding it behind “${text(facts[i].lead)}”` : `Propose a ${x.on || x.off} second ${x.on ? "on" : "off"}-delay`);
  const does = (i) => words(i, decided[i].choice, decided[i].delay);
  const tone = (i) => (decided[i] ? { change: "t", cause: "o" }[decided[i].choice] || "" : "");
  function replan() {
    const x = {};
    for (const i in decided) if (decided[i].choice === "change") x[i] = fixOf(+i, decided[i].delay);
    now = Sim.run(d, x);
  }
  // Which alarms to look at first: the loudest, those in the worst moments, or the most serious.
  const RANK = { count: "Most alarms", flood: "In rush moments", serious: "Most serious" };
  function order() {
    const level = { High: 3, Medium: 2, Low: 1 }, all_ = d.tags.map((_, i) => i);
    const prio = (i) => level[(decided[i] && decided[i].risk && Review.priority(decided[i].risk, decided[i].act)) || d.tags[i].priority] || 0;
    if (rank === "flood") all_.sort((a, b) => d.tags[b].in_flood - d.tags[a].in_flood || a - b);
    if (rank === "serious") all_.sort((a, b) => prio(b) - prio(a) || a - b);
    return all_.slice(0, first);
  }

  // ---- the plant -------------------------------------------------------------------------------------
  const PALE = [222, 236, 233], HOT = [255, 107, 53];
  function drawing(m) {
    const k = base ? Math.min(1, Math.max(0, load(m) / base.total - 0.03) / 0.12) : 0;
    return Plant.drawMachine(m, PALE.map((v, i) => v + (HOT[i] - v) * k));
  }
  function build() {
    sole = plant.areas.length === 1 && d ? plant.areas[0].id : null;
    machineOf = [];
    plant.machines.forEach((m) => m.alarms.forEach((i) => { machineOf[i] = m; }));
    el("world").innerHTML = plant.areas.map((a, k) => `<g class="area" data-a="${a.id}"><g class="rise" style="--k:${k}"><g class="slab">${Plant.drawFloor(a)}</g>${a.machines.map((m) => `<g class="mach" data-id="${m.id}">${drawing(m)}</g>`).join("")}</g></g>`).join("");
    el("labels").innerHTML = d ? [...plant.areas.map((a) => `<button class="tag off" data-la="${a.id}"></button>`),
      ...plant.machines.map((m) => `<button class="tag off" data-lm="${m.id}"></button>`)].join("") : "";
    const spot = (e, x, y, z) => { const [px, py] = Plant.point(x, y, z); return { e, x: px, y: py, w: 0, dy: 0, n: 0 }; };
    tags = d ? [...plant.areas.map((a) => spot(document.querySelector(`[data-la="${a.id}"]`), a.x + a.w / 2, a.y + a.d / 2, 6.5)),
      ...plant.machines.map((m) => spot(document.querySelector(`[data-lm="${m.id}"]`), m.x + m.w / 2, m.y + m.d / 2, m.h + 1.6))] : [];
  }
  function paint() {
    plant.machines.forEach((m) => { document.querySelector(`[data-id="${m.id}"]`).innerHTML = drawing(m); });
    relabel();
  }
  function relabel() {
    if (d) {
      const inArea = !!S.area, fill = (t, name, n, isHot, off) => {
        t.e.innerHTML = `${esc(name)}<em>${num(n)}</em>`; t.n = n;
        t.e.classList.toggle("hot", isHot); t.e.classList.toggle("off", off);
      };
      plant.areas.forEach((a, k) => fill(tags[k], a.name, areaLoad(a), a.machines.some((m) => hot(load(m))), inArea || (small.matches && !!S.panel)));
      plant.machines.forEach((m, k) => { const n = load(m); fill(tags[plant.areas.length + k], m.name, n, hot(n), S.area !== m.areaId || !!S.m); });
    }
    all(".area").forEach((g) => {
      const on = g.dataset.a === S.area;
      g.classList.toggle("on", on); g.classList.toggle("pick", on && !S.m); g.classList.toggle("dim", !!S.area && !on);
    });
    all(".mach").forEach((g) => g.classList.toggle("near", !!S.m && g.dataset.id !== S.m && machine(g.dataset.id).areaId === S.area));
  }
  // Where labels would cover each other at the end of a move, shift one a little. If that does not help, keep
  // the one with more alarms. The machine itself stays clickable.
  const labelX = (t, c) => Math.max(t.w / 2 + 6, Math.min(innerWidth - t.w / 2 - 6, t.x * c.s + c.x));
  function thin(c) {
    const kept = [];
    tags.forEach((t) => { t.w = t.e.offsetWidth; t.dy = 0; t.e.classList.remove("under"); });
    tags.filter((t) => !t.e.classList.contains("off")).sort((a, b) => b.n - a.n).forEach((t) => {
      const h = t.e.offsetHeight + 4, x = labelX(t, c), y = t.y * c.s + c.y;
      const free = [0, -h, h].find((dy) => !kept.some((k) => Math.abs(k.x - x) < (k.w + t.w) / 2 + 4 && Math.abs(k.y - y - dy) < h));
      if (free === undefined) { t.e.classList.add("under"); return; }
      t.dy = free; kept.push({ x, y: y + free, w: t.w });
    });
  }
  function place() {
    el("world").setAttribute("transform", `translate(${cam.x} ${cam.y}) scale(${cam.s})`);
    for (const t of tags) t.e.style.transform = `translate(${labelX(t, cam).toFixed(1)}px,${(t.y * cam.s + cam.y + t.dy).toFixed(1)}px) translate(-50%,-50%)`;
  }
  function aim() {
    const W = innerWidth, H = innerHeight, sm = small.matches, open = S.panel, wide = !S.m && (!S.area || S.area === sole), m = machine(S.m), a = area(S.area);
    const box = m ? Plant.bounds(m.x, m.y, m.w, m.d, m.h) : a ? Plant.bounds(a.x, a.y, a.w, a.d, 4) : Plant.bounds(0, 0, plant.w, plant.d, 4);
    const l = sm ? 10 : 114, t = sm ? 64 : 76, r = sm ? W - 10 : W - (open ? 470 : 30);
    const b = sm ? (open ? H * (S.panel === "alarm" ? 0.25 : 0.4) - 70 : H - (wide ? 270 : 90)) : H - (wide ? 40 : 60), pad = S.m ? 0.62 : S.area ? 0.86 : 0.98;
    const s = Math.max(1, Math.min((r - l) / (box[2] - box[0]), Math.max(60, b - t) / (box[3] - box[1])) * pad);
    return { s, x: (l + r) / 2 - (box[0] + box[2]) / 2 * s, y: (t + b) / 2 - (box[1] + box[3]) / 2 * s };
  }
  function fly(ms = 850) {
    cancelAnimationFrame(raf);
    const to = aim(), land = () => { cam = to; place(); };
    thin(to);
    if (!cam || calm.matches || !ms) { land(); return; }
    const from = { ...cam }, W = innerWidth / 2, H = innerHeight / 2, t0 = performance.now();
    const wx = (c) => (W - c.x) / c.s, wy = (c) => (H - c.y) / c.s;
    const step = (t) => {
      const k = Math.min(1, Math.max(0, (t - t0) / ms)), e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2, s = from.s * (to.s / from.s) ** e;
      const q = Math.abs(to.s - from.s) < 0.01 ? e : (1 / from.s - 1 / s) / (1 / from.s - 1 / to.s);
      const x = wx(from) + (wx(to) - wx(from)) * q, y = wy(from) + (wy(to) - wy(from)) * q;
      cam = { s, x: W - x * s, y: H - y * s }; place();
      if (k < 1) raf = requestAnimationFrame(step); else land();
    };
    raf = requestAnimationFrame(step);
  }

  // ---- moving around -----------------------------------------------------------------------------------
  function go(o) {
    Object.assign(S, o);
    if (S.panel !== "cmp" && view !== "plan") { view = "plan"; paint(); }
    if (o.panel) { editing = null; pending = null; }
    if (!S.area) S.area = sole;
    const p = el("panel"), log = S.panel === "log";
    p.classList.toggle("open", !!S.panel); p.classList.toggle("tall", ["alarm", "match", "log"].includes(S.panel)); p.inert = !S.panel;
    if (S.panel) { el("logbox").hidden = !log; el("card").hidden = log; }
    if (S.panel && !log) ({ machine: pMachine, alarm: pAlarm, list: pList, sum: pSum, cmp: pCompare, match: pMatch })[S.panel]();
    el("hud").classList.toggle("off", !!((S.area && S.area !== sole) || S.panel));
    const on = { list: "list", sum: "sum", cmp: "cmp", log: "log", match: "log" }[S.panel] || "plant";
    all("[data-m]").forEach((b) => (b.dataset.m === on ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current")));
    crumbs(); relabel(); fly();
    if (S.panel) p.focus({ preventScroll: true });
  }
  const NONE = { area: null, m: null, i: null, panel: null };
  const toPlant = () => go({ ...NONE }), toArea = (id) => go({ ...NONE, area: id });
  const toMachine = (id) => go({ area: machine(id).areaId, m: id, i: null, panel: "machine" });
  const toAlarm = (i) => go({ area: machineOf[i].areaId, m: machineOf[i].id, i, panel: "alarm" });
  const inside = () => !!(S.panel || S.m || (S.area && S.area !== sole));
  const back = () => (S.panel === "alarm" ? toMachine(S.m) : S.m ? toArea(S.area) : toPlant());
  function crumbs() {
    const c = [["Plant", toPlant]];
    if (S.area && S.area !== sole) c.push([area(S.area).name, () => toArea(S.area)]);
    if (S.m) c.push([machine(S.m).name, () => toMachine(S.m)]);
    const list = small.matches ? c.slice(-2) : c, e = el("crumbs");
    e.innerHTML = !d ? "" : (inside() ? '<button class="back" aria-label="Back">&larr;</button>' : "") + list.map(([n]) => `<button>${esc(n)}</button>`).join("<i></i>");
    [...e.querySelectorAll("button:not(.back)")].forEach((b, k) => { b.onclick = list[k][1]; });
    const b = e.querySelector(".back");
    if (b) b.onclick = back;
  }

  // ---- panels --------------------------------------------------------------------------------------------
  function frame(title, body, foot = "") {
    el("card").innerHTML = `<div class="ph"><h2 class="swap">${title}</h2><button class="x" aria-label="Close">&times;</button></div>
      <div class="pb swap">${body}</div>${foot ? `<div class="pf">${foot}</div>` : ""}`;
    all("#card [data-i]").forEach((b) => { b.onclick = () => toAlarm(+b.dataset.i); });
  }
  const item = (i, sub, cls = "", n = now.counts[i], most = d.tags[0].count) => `<li><button data-i="${i}"><b>${esc(text(i))}</b><span class="${cls}">${esc(sub)}</span>
    <em class="${hot(now.counts[i]) ? "hot" : ""}">${num(n)}</em><u style="--w:${most ? n / most * 100 : 0}%"></u></button></li>`;
  const segment = (label, list, on) => `<div class="kind" role="group" aria-label="${label}">${list.map(([k, t, off]) => `<button data-k="${k}" aria-pressed="${k === on}"${off ? " disabled" : ""}>${t}</button>`).join("")}</div>`;
  const segments = (f) => all("#card [data-k]").forEach((b) => { b.onclick = () => f(b.dataset.k); });

  function pMachine() {
    const m = machine(S.m), n = load(m), pick = (list, v) => list.map(([k, t]) => `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(t)}</option>`).join("");
    frame(esc(m.name), `<p class="say"><b>${num(n)} alarm${n === 1 ? "" : "s"}</b> in ${period()}, ${now.total ? Math.round(n / now.total * 100) : 0}% of the whole log.</p>
      <ol class="li">${m.alarms.map((i) => item(i, decided[i] ? does(i) : facts[i].short, tone(i))).join("")}</ol>
      <details><summary>Not the right machine?</summary><p>AlarmLens guessed this from alarm names starting with “${esc(m.key)}”. Correct it here and this browser remembers.</p>
        <div class="opts"><label>Name<input id="e-name" maxlength="30" value="${esc(m.name)}"></label>
        <label>Looks like<select id="e-kind">${pick(Object.entries(Plant.KINDS).map(([k, v]) => [k, v[0]]), m.kind)}</select></label>
        <label>Area<select id="e-area">${pick(Plant.AREAS.map((a) => [a, a]), m.area)}</select></label></div>
        <button class="alt" id="e-save">Save</button></details>`);
    el("e-save").onclick = () => {
      names.set(m.key, { name: el("e-name").value.trim(), kind: el("e-kind").value, area: el("e-area").value });
      plant = Plant.from(d.tags, names.get()); build();
      toMachine(plant.machines.find((x) => x.key === m.key).id);
    };
  }
  function pList() {
    const list = order(), flood = rank === "flood", most = Math.max(...list.map((i) => (flood ? d.tags[i].in_flood : now.counts[i])));
    const part = flood ? list.reduce((a, i) => a + d.tags[i].in_flood, 0) / Math.max(1, d.tags.reduce((a, t) => a + t.in_flood, 0)) : list.reduce((a, i) => a + d.tags[i].count, 0) / base.total;
    const say = { count: `${first === 1 ? "It causes" : "They cause"} <b>${Math.round(part * 100)}%</b> of the noise.`,
      flood: part ? `<b>${Math.round(part * 100)}%</b> of the alarms that came in while operators already had too many at once.` : "There was never a moment with too many alarms at once.",
      serious: "By the priority in the log, or by your team's answers where you gave them." }[rank];
    frame(`Fix ${first === 1 ? "this one" : `these ${first}`} first`, `${segment("Order", Object.entries(RANK), rank)}<p class="say">${say} Click one to go to it.</p>
      <ol class="li">${list.map((i) => item(i, `${rank === "serious" && d.tags[i].priority !== "Unmapped" ? `${d.tags[i].priority}. ` : ""}${machineOf[i].name}. ${decided[i] ? does(i) : facts[i].short}`, tone(i), flood ? d.tags[i].in_flood : now.counts[i], most)).join("")}</ol>`);
    segments((k) => { rank = k; pList(); });
  }
  const nextOne = () => order().find((i) => !decided[i]);
  const mainChoice = (i) => (facts[i].kind === "cause" || (facts[i].kind === "follow" && d.tags[i].priority === "High") ? "cause" : "change"); // never lead with hiding a high-priority alarm

  function pAlarm() {
    const i = S.i, t = d.tags[i], f = facts[i], x = decided[i], open = !x || editing === i, n = nextOne(), main = mainChoice(i);
    if (pending) { pWhy(); return; }
    const others = ["change", "cause", "keep"].filter((c) => c !== main && (c !== "change" || f.kind !== "cause"));
    const answers = x && Review.priority(x.risk, x.act);
    frame(esc(text(i)), `<p class="say">${f.say}</p>
      ${open ? "" : `<div class="done"><b>${esc(does(i))}</b><span>${esc(x.why)}</span><span>${esc(x.who)}${x.role ? `, ${esc(x.role)}` : ""}, ${esc(Review.when(x.at))}</span></div>`}
      <div class="pic"><svg id="pic" role="img" aria-label="When this alarm was on"></svg></div>
      ${f.kind === "flicker" && open ? `${segment("Kind of delay", [["on", "Wait before it sounds"], ["off", "Wait before it clears"]], "on")}
        <div class="slide"><input id="wait" type="range" min="0" max="${Sim.STEPS.length - 1}" aria-label="Delay"><output id="waits" for="wait"></output></div>` : ""}
      ${f.kind === "cause" ? "" : '<p class="res" id="res"></p>'}
      ${t.priority === "High" ? '<p class="care">High priority. Check the time to respond before any change.</p>' : ""}
      <details><summary>Tag and details</summary><p>${esc(t.tag)}<br>Priority in the log: ${esc(t.priority === "Unmapped" ? "none" : t.priority)}${answers ? `<br>Priority from your answers: ${answers === "None" ? "may not need an alarm" : answers}` : ""}<br>${num(t.in_flood)} of ${num(t.count)} came in while there were too many alarms at once.${t.ack_min === null ? "" : `<br>Usually acknowledged after ${t.ack_min < 1 ? "less than a minute" : `${num(t.ack_min)} minutes`}.`}</p></details>`,
    open ? `<button class="go" data-c="${main}">${LABEL[main]}</button>${others.map((c) => `<button class="alt" data-c="${c}">${LABEL[c]}</button>`).join("")}`
      : `<button class="go" id="next">${n === undefined ? "See the review" : `Next: ${esc(text(n))}`}</button><button class="alt" id="undo">Change the decision</button>`);
    all("#card [data-c]").forEach((b) => { b.onclick = () => { pending = { choice: b.dataset.c, risk: x ? x.risk : null, act: x ? x.act : null, why: null }; pWhy(); }; });
    if (!open) {
      el("next").onclick = () => (n === undefined ? go({ ...NONE, panel: "sum" }) : toAlarm(n));
      el("undo").onclick = () => { editing = i; if (x.delay) delay[i] = x.delay; pAlarm(); };
    } else if (f.kind === "flicker") {
      const kind = () => ("off" in delay[i] ? "off" : "on"), set = (k, v) => { delay[i] = { [k]: v }; result(); draw(); };
      el("wait").value = Sim.STEPS.indexOf(delay[i][kind()]);
      el("wait").oninput = (e) => set(kind(), Sim.STEPS[e.target.value]);
      segments((k) => set(k, Sim.STEPS[el("wait").value]));
    }
    result(); draw();
  }
  const shown = (i) => (decided[i] && editing !== i && decided[i].choice === "change" ? decided[i].delay : delay[i]); // the delay on screen
  function result() {
    const i = S.i, r = el("res");
    if (!r) return;
    r.innerHTML = `<b>${num(Sim.replayTag(d, i, fixOf(i, shown(i))).length)}</b> alarms instead of ${num(d.tags[i].count)}`;
    if (!el("wait")) return;
    const k = "off" in delay[i] ? "off" : "on";
    el("waits").textContent = `${delay[i][k]} seconds`;
    all("#card [data-k]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.k === k));
    const b = document.querySelector('#card [data-c="change"]');
    if (b) b.disabled = !real(delay[i]);
  }

  // Before a decision counts: what is at risk, how fast to act, why, and who says so.
  function evidence(i, choice) {
    const t = d.tags[i], f = facts[i];
    if (choice === "keep") return "";
    if (choice === "change") return f.kind === "follow" ? `Mostly follows “${text(f.lead)}”.` : t.fleeting ? `${num(t.fleeting)} of ${num(t.count)} cleared by themselves within ${d.settings.fleeting_s} seconds.` : "It repeats within a short time.";
    return `${f.short}.`;
  }
  function pWhy() {
    const i = S.i, q = pending;
    if (q.why === null) q.why = evidence(i, q.choice);
    const radio = (name, list) => `<div class="chips" role="radiogroup" aria-label="${name}">${Object.entries(list).map(([k, [t]]) => `<label><input type="radio" name="${name}" value="${k}"${q[name] === k ? " checked" : ""}>${t}</label>`).join("")}</div>`;
    frame(esc(text(i)), `<p class="say"><b>${esc(words(i, q.choice))}</b></p>
      <h3>If nobody acts, what is at risk?</h3>${radio("risk", Review.RISK)}
      <div id="q-act"><h3>How soon must someone act?</h3>${radio("act", Review.ACT)}</div>
      <p id="q-say"></p>
      <h3><label for="q-why">Why this decision?</label></h3><textarea id="q-why" rows="2" maxlength="400" placeholder="One line the next person will understand">${esc(q.why)}</textarea>
      <div class="opts two-up"><label>Your name<input id="q-who" maxlength="60" autocomplete="off" value="${esc(me.who)}"></label><label>Your role<input id="q-role" maxlength="60" autocomplete="off" value="${esc(me.role)}"></label></div>
      <p class="mute" id="q-need"></p>`, '<button class="go" id="q-add">Add to the review</button><button class="alt" id="q-back">Back</button>');
    const sync = () => {
      const p = Review.priority(q.risk, q.act), t = d.tags[i], w = Review.warning({ choice: q.choice, delay: delay[i], behind: facts[i].kind === "follow" }, q.risk, q.act);
      el("q-act").hidden = !q.risk || q.risk === "none";
      el("q-say").className = w ? "care" : "mute";
      el("q-say").textContent = [w, p && p !== "None" ? `Your answers point to ${p} priority. The log says ${t.priority === "Unmapped" ? "nothing" : t.priority}. This is an example matrix, your site's own counts.` : ""].filter(Boolean).join(" ");
      const need = [!p && "both answers", !q.why.trim() && "a reason", !me.who.trim() && "your name"].filter(Boolean);
      el("q-need").textContent = need.length ? `Still needed: ${need.join(", ")}.` : "";
      el("q-add").disabled = need.length > 0;
    };
    all("#card input[type=radio]").forEach((b) => { b.onchange = () => { q[b.name] = b.value; if (q.risk === "none") q.act = null; sync(); }; });
    el("q-why").oninput = (e) => { q.why = e.target.value; sync(); };
    el("q-who").oninput = (e) => { me.who = e.target.value; sync(); };
    el("q-role").oninput = (e) => { me.role = e.target.value; };
    el("q-back").onclick = () => { pending = null; pAlarm(); };
    el("q-add").onclick = () => commit(i);
    sync();
  }
  function commit(i) {
    const q = pending, old = decided[i] ? does(i) : "No decision", at_ = new Date().toISOString();
    decided[i] = { choice: q.choice, delay: q.choice === "change" && facts[i].kind === "flicker" ? { ...delay[i] } : null, risk: q.risk, act: q.act, why: q.why.trim(), who: me.who.trim(), role: me.role.trim(), at: at_ };
    log.push({ at: at_, who: me.who.trim(), role: me.role.trim(), tag: d.tags[i].tag, from: old, to: does(i), why: q.why.trim() });
    pending = null; editing = null; keep(); replan(); paint(); pAlarm(); el("next").focus({ preventScroll: true });
  }

  const reviewed = () => Object.keys(decided).map(Number);
  function pSum() {
    const k = reviewed(), per = "Alarms per day", a = base.kpis[per].text, b = now.kpis[per].text;
    const mark = { ok: "OK", warn: "Watch", bad: "Too high", na: "" };
    frame("For the alarm review", `${k.length ? `<div class="two"><div><b>${a}</b><span class="mute">alarms a day now</span></div><div class="a"><b>${b}</b><span class="mute">with your changes</span></div></div>
      <ol class="li">${k.map((i) => item(i, `${does(i)}. ${decided[i].why}`, tone(i))).join("")}</ol>
      <p class="mute">Calculated by replaying the log. Not a safety assessment. Changes follow your site's own process.</p>
      <button class="go" id="pack-open">Open the review pack</button><button class="alt wide" id="copy">Copy as text</button>` : '<p class="say">Nothing decided yet. Pick what to do for an alarm and it shows up here, with who decided and why.</p><button class="go" id="start">Show what to fix first</button>'}
      ${log.length ? `<details><summary>Decision record (${log.length})</summary><ul class="rec">${log.slice().reverse().map((x) => `<li><b>${esc(x.tag)}</b><span>Was: ${esc(x.from)}</span><span>Now: ${esc(x.to)}</span><span>${esc(x.why)}</span><small>${esc(x.who)}${x.role ? `, ${esc(x.role)}` : ""}, ${esc(Review.when(x.at))}</small></li>`).join("")}</ul>
        <p>${file.sample ? "Made-up data is not kept." : "Kept in this browser only."} Names are typed in, so this is a working record and not an audit trail.</p><button class="alt" id="wipe">Clear this review</button></details>` : ""}
      <details><summary>Download the log's own report</summary><p>These describe the log as it is, without your changes.</p>
      <div class="samples"><button class="alt" data-dl="ws">Fix-list worksheet</button><button class="alt" data-dl="html">Report</button><button class="alt" data-dl="xlsx">Excel</button><button class="alt" data-dl="pdf">PDF</button></div></details>
      <details><summary>The log in numbers</summary><dl>${file.kpis.map((x) => `<div><dt>${esc(x.name)}<small>Target: ${esc(x.target)}</small></dt><dd class="${x.status}">${esc(x.display)}<small>${mark[x.status] || ""}</small></dd></div>`).join("")}</dl></details>`);
    if (el("start")) el("start").onclick = () => go({ ...NONE, panel: "list" });
    if (el("pack-open")) el("pack-open").onclick = openPack;
    if (el("wipe")) el("wipe").onclick = (e) => {
      if (!e.currentTarget.dataset.sure) { e.currentTarget.dataset.sure = 1; e.currentTarget.textContent = "Click again to clear every decision"; return; }
      decided = {}; log = []; keep(); replan(); paint(); pSum();
    };
    if (el("copy")) el("copy").onclick = async (e) => {
      const button = e.currentTarget;
      const lines = [`Alarm review, ${file.start} to ${file.end}${file.sample ? " (made-up data)" : ""}`, "", `Alarms a day: ${a} now, ${b} with the proposed changes`, "",
        ...k.map((i, j) => { const x = decided[i]; return `${j + 1}. ${text(i)} (${d.tags[i].tag}), ${num(d.tags[i].count)} alarms\n   ${does(i)}${x.choice === "change" ? `, ${num(d.tags[i].count)} to ${num(now.counts[i])}` : ""}\n   At risk: ${Review.RISK[x.risk][0]}${x.act ? `, act within: ${Review.ACT[x.act][0].toLowerCase()}` : ""}\n   Why: ${x.why} (${x.who}${x.role ? `, ${x.role}` : ""}, ${Review.when(x.at)})`; }),
        "", "Calculated by replaying the log in AlarmLens, which is not a certified tool. Not a safety assessment. Changes follow your site's own process."];
      try { await navigator.clipboard.writeText(lines.join("\n")); button.textContent = "Copied"; } catch { button.textContent = "Copy was blocked"; }
      setTimeout(() => { button.textContent = "Copy as text"; }, 1800);
    };
  }

  // Now, with the changes, and a log from after the change. The plant behind it shows the same three.
  const expected = (i) => (decided[i] && decided[i].choice === "change" ? now.counts[i] / days : null);
  const checkRows = () => reviewed().map((i) => ({ message: text(i), before: d.tags[i].count / days, expected: expected(i), after: later.cmp.rows[i].after }));
  function pCompare() {
    const L = later, runs = [["now", "Now", base], ["plan", "With changes", now], ["later", "Later log", L && L.run]];
    const rows = [["Alarms per day", "Alarms a day"], ["Time in flood", "Time with too many"], ["Peak in 10 min", "Most in 10 minutes"]];
    const name = (x) => (x.message && x.message !== "nan" ? x.message : x.tag), up = L ? [...L.cmp.fresh, ...L.cmp.worse] : [];
    const list = L ? (reviewed().length ? checkRows() : L.cmp.rows.slice(0, 5).map((x) => ({ message: name(x), before: x.before, expected: null, after: x.after }))) : [];
    frame("Before and after", `${segment("What the plant shows", runs.map(([k, t, r]) => [k, t, !r]), view)}
      <table class="cmp"><tbody>${rows.map(([k, t]) => `<tr><th>${t}</th>${runs.map(([v, , r]) => `<td class="${v === view ? "on" : ""}">${r ? r.kpis[k].text : "&ndash;"}</td>`).join("")}</tr>`).join("")}</tbody></table>
      ${!reviewed().length ? '<p class="mute">Nothing is decided yet, so “With changes” is the same as now.</p>' : ""}
      ${L ? `<h3>${reviewed().length ? "Did your changes work?" : "The five loudest alarms"}</h3><p class="mute">Alarms a day. Later log: ${esc(L.file.name)}, ${L.file.start.slice(0, 10)} to ${L.file.end.slice(0, 10)}.</p>
        ${L.file.start <= file.start ? '<p class="care">This log does not start after the first one. Check that you opened the right file.</p>' : ""}
        <ul class="chk">${list.map((x) => `<li><b>${esc(x.message)}</b><span>${Review.rate(x.before)} before${x.expected === null ? "" : `, ${Review.rate(x.expected)} expected`}</span><em class="${x.after > (x.expected ?? x.before) * 1.2 ? "o" : "t"}">${Review.rate(x.after)}</em></li>`).join("")}</ul>
        ${up.length ? `<h3>More often than before, or new</h3><ul class="chk">${up.slice(0, 6).map((x) => `<li><b>${esc(name(x))}</b><span>${x.before ? `${Review.rate(x.before)} before` : "New"}</span><em class="o">${Review.rate(x.after)}</em></li>`).join("")}</ul>` : '<p class="mute">No alarm comes clearly more often than before.</p>'}
        <p class="mute">A drop can have other causes, such as less production.</p>` : "<h3>Did it work?</h3><p class=\"mute\">Open a log from after the change was made. AlarmLens checks it against what you expected.</p>"}
      <div class="samples"><button class="alt" data-later>${L ? "Open another later log" : "Open a later log"}</button>${file.sample && !L ? '<button class="alt" data-sample="alarm_log_sample_after.csv" data-as="later">Try a made-up later log</button>' : ""}</div>`);
    segments((k) => { view = k; paint(); pCompare(); });
  }
  function showLater(r) {
    later = { file: r, run: Sim.run(r.data), cmp: Review.compare(d, r.data) };
    go({ ...NONE, panel: "cmp" }); view = "later"; paint(); pCompare();
  }

  // The pack for the meeting, on paper.
  function openPack() {
    const items = reviewed().map((i) => ({ ...decided[i], message: text(i), tag: d.tags[i].tag, logged: d.tags[i].priority, before: d.tags[i].count, after: now.counts[i], does: does(i), priority: Review.priority(decided[i].risk, decided[i].act) }));
    const up = later ? [...later.cmp.fresh, ...later.cmp.worse].slice(0, 10).map((x) => ({ message: x.message && x.message !== "nan" ? x.message : x.tag })) : [];
    el("paper").innerHTML = Review.pack({ file: file.name, start: file.start, end: file.end, sample: file.sample, notes: file.notes, now: base, plan: now, items, log, made: new Date().toISOString(),
      later: later && { file: later.file.name, start: later.file.start, end: later.file.end, run: later.run, rows: checkRows(), worse: up } });
    el("pack").hidden = false; el("pack").scrollTop = 0; el("pack-print").focus();
  }
  const closePack = () => { el("pack").hidden = true; };
  el("pack-close").onclick = closePack;
  el("pack-print").onclick = () => print();

  // Matching someone else's columns.
  let asked = null;
  function match(seen, why, done) { asked = { seen, why, done }; go({ ...NONE, panel: "match" }); }
  function pMatch() {
    const { seen, why, done } = asked, pick = { ...seen.guess };
    const ask = [["time", "When it happened"], ["tag", "Which alarm"], ["state", "Came in or cleared"], ["priority", "Priority (optional)"], ["message", "Description (optional)"]];
    const words = () => {
      const v = seen.values[pick.state];
      if (!pick.state) return "";
      if (!v) return '<p class="care">That column has too many different values to be the state. Pick another one.</p>';
      return `<h3>What do the words in “${esc(pick.state)}” mean?</h3><div class="opts">${v.map((x, i) => `<label>${esc(x.value)} (${num(x.count)} rows)<select data-word="${i}">
        ${[["", "Ignore it"], ["ACTIVE", "Alarm came in"], ["CLEARED", "Alarm cleared"], ["ACK", "Operator acknowledged"]].map(([k, t]) => `<option value="${k}"${x.guess === k ? " selected" : ""}>${t}</option>`).join("")}</select></label>`).join("")}</div>`;
    };
    frame("Match your columns", `<p class="say">${esc(why)}</p>
      <div class="scroll" tabindex="0" aria-label="First rows of your file"><table><tr>${seen.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>${seen.rows.map((x) => `<tr>${x.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</table></div>
      <div class="opts">${ask.map(([k, t]) => `<label>${t}<select id="m-${k}"><option value="">Choose a column</option>${seen.columns.map((c) => `<option${pick[k] === c ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>`).join("")}</div>
      <div id="m-words">${words()}</div><p class="mute">This browser remembers your answers for files with the same columns.</p>`, '<button id="m-go" class="go">Read my log</button>');
    const sync = () => {
      el("m-go").disabled = !(pick.time && pick.tag && pick.state && seen.values[pick.state]);
      all("#card th").forEach((th, i) => th.classList.toggle("on", [pick.time, pick.tag, pick.state].includes(seen.columns[i])));
    };
    ask.forEach(([k]) => { el("m-" + k).onchange = (e) => { pick[k] = e.target.value || null; if (k === "state") el("m-words").innerHTML = words(); sync(); }; });
    el("m-go").onclick = () => {
      const o = { state_map: {} };
      all("#card [data-word]").forEach((s) => { o.state_map[seen.values[pick.state][s.dataset.word].value] = s.value || "OTHER"; });
      ask.forEach(([k]) => { if (pick[k]) o["col_" + k] = pick[k]; });
      done(o);
    };
    sync();
  }

  // ---- the picture of one alarm: orange now, green with the change --------------------------------------
  function draw() {
    const s = el("pic"), w = s ? s.clientWidth : 0;
    if (S.panel !== "alarm" || !w) return;
    const i = S.i, f = facts[i], pairs = d.pairs[i], end = d.bins * Sim.BIN;
    let h, o = "";
    if (f.kind === "cause") { // one row per day, for the week with the most of it
      const shift = d.t0 % 86400, total = Math.ceil((end + shift) / 86400), rows = Math.min(7, total), perDay = new Array(total).fill(0), left = 56, row = 20;
      const spans = pairs.map(([a, b]) => [a + shift, (b ?? (d.tags[i].stale_hours !== null ? end : a + 60)) + shift]);
      spans.forEach(([a, b]) => { for (let y = Math.floor(a / 86400); y <= Math.min(total - 1, Math.floor(b / 86400)); y++) perDay[y]++; });
      let from = 0, best = -1;
      for (let y = 0; y + rows <= total; y++) { const n = perDay.slice(y, y + rows).reduce((a, b) => a + b, 0); if (n > best) { best = n; from = y; } }
      const X = (t) => left + t / 86400 * (w - left);
      h = rows * row + 22;
      for (let y = 0; y < rows; y++) o += `<text x="0" y="${y * row + 12}">${at((from + y) * 86400 - shift, { weekday: "short", day: "numeric" })}</text><rect x="${left}" y="${y * row + 1}" width="${w - left}" height="13" rx="3" fill="#eaf0ef"/>`;
      spans.forEach(([a, b]) => {
        for (let y = Math.max(from, Math.floor(a / 86400)); y < from + rows && y * 86400 < b; y++) {
          const x0 = X(Math.max(0, a - y * 86400)), x1 = X(Math.min(86400, b - y * 86400));
          o += `<rect x="${x0}" y="${(y - from) * row + 1}" width="${Math.min(Math.max(3, x1 - x0), w - x0)}" height="13" rx="2" fill="var(--noise)"/>`;
        }
      });
      for (const x of [0, 6, 12, 18]) o += `<text x="${X(x * 3600)}" y="${h - 2}">${String(x).padStart(2, "0")}:00</text>`;
    } else { // the busiest quarter of an hour (or hour, for two alarms) before and after the change
      const lead = f.kind === "follow" ? d.pairs[f.lead] : null, span = lead ? 3600 : 900, both = lead ? [...pairs, ...lead].sort((a, b) => a[0] - b[0]) : pairs;
      let from = 0, best = -1;
      for (let a = 0, b = 0; a < both.length; a++) {
        while (b < both.length && both[b][0] < both[a][0] + span * 0.88) b++;
        if (b - a > best) { best = b - a; from = both[a][0] - span * 0.12; }
      }
      const X = (t) => Math.max(0, Math.min(w, (t - from) / span * w));
      const lane = (y, name, list, colour) => {
        o += `<text x="0" y="${y + 11}">${esc(name)}</text><rect x="0" y="${y + 18}" width="${w}" height="28" rx="6" fill="#eaf0ef"/>`;
        list.forEach(([a, b]) => { const e = b ?? a + 30; if (e >= from && a <= from + span) o += `<rect x="${Math.min(w - 3, X(a))}" y="${y + 18}" width="${Math.max(3, X(e) - X(a))}" height="28" rx="2" fill="${colour}"/>`; });
      };
      let y = 0;
      if (lead) { lane(y, text(f.lead), lead, "var(--deep)"); y += 58; }
      lane(y, "Now", pairs, "var(--noise)"); y += 58;
      lane(y, "With the change", Sim.replayTag(d, i, fixOf(i, shown(i))), "var(--fix)"); h = y + 66;
      o += `<text x="0" y="${h - 3}">${at(from, { weekday: "short", day: "numeric" })}, ${clock(from)}</text><text x="${w}" y="${h - 3}" text-anchor="end">${clock(from + span)}</text>`;
    }
    s.setAttribute("viewBox", `0 0 ${w} ${h}`); s.style.height = h + "px"; s.innerHTML = o;
  }

  // ---- a new log ------------------------------------------------------------------------------------------
  function show(r, fresh) {
    const again = file && file.name === r.name && !fresh ? { items: Object.fromEntries(Object.entries(decided).map(([i, x]) => [d.tags[i].tag, x])), log } : null; // the same file with other settings
    file = r; d = r.data; days = d.bins / 144; delay = {}; decided = {}; log = []; later = null; view = "plan"; rank = "count"; pending = null; editing = null;
    if (!me.who) try { me = JSON.parse(localStorage.getItem("alarmlens-me")) || me; } catch { /* private window */ }
    readFacts();
    const old = again || (r.sample ? null : recall());
    if (old) {
      log = old.log;
      d.tags.forEach((t, i) => {
        const x = old.items[t.tag];
        if (x && (x.choice !== "change" || (fixOf(i, x.delay) && !!x.delay === (facts[i].kind === "flicker")))) decided[i] = x;
      });
    }
    base = Sim.run(d); replan();
    first = Math.min(5, d.tags.length); share = d.tags.slice(0, first).reduce((a, t) => a + t.count, 0) / base.total;
    plant = Plant.from(d.tags, names.get()); build();
    all("[data-m]").forEach((b) => { b.disabled = false; });
    const say = ["", "One alarm causes", "Two alarms cause", "Three alarms cause", "Four alarms cause", "Five alarms cause"];
    el("hud").innerHTML = `<p>${say[first]} ${Math.round(share * 100)}% of the noise in this log.</p><button class="go">Show me</button>
      ${r.notes.length ? `<button class="quiet" id="h-notes">${r.notes.length === 1 ? "1 note" : `${r.notes.length} notes`} about this file</button>` : ""}`;
    el("hud").querySelector(".go").onclick = () => go({ ...NONE, panel: "list" });
    if (el("h-notes")) el("h-notes").onclick = () => go({ ...NONE, panel: "log" });
    el("about").innerHTML = `<p class="say">Now open: <b>${esc(r.name)}</b>${r.sample ? ", made-up data" : ""}. ${num(r.activations)} alarm${r.activations === 1 ? "" : "s"} from ${r.start} to ${r.end}.</p>${r.notes.map((n) => `<p class="care">${esc(n)}</p>`).join("")}<h3>Open another log</h3>`;
    el("foot").textContent = `${r.sample ? "Made-up data. " : ""}Machines are guessed from alarm names. Not a certified tool.`;
    el("again").hidden = false;
    cam = null; enter();
  }
  function enter() {
    Object.assign(S, NONE, { area: sole });
    const end = aim();
    cam = { s: end.s * 0.72, x: innerWidth / 2 - (innerWidth / 2 - end.x) * 0.72, y: innerHeight / 2 - (innerHeight / 2 - end.y) * 0.72 };
    thin(cam); place(); go({}); fly(1400);
  }

  // ---- clicks -----------------------------------------------------------------------------------------------
  el("stage").addEventListener("click", (e) => {
    const m = e.target.closest("[data-id]"), a = e.target.closest("[data-a]");
    if (!d) { if (S.panel) toPlant(); return; }
    if (!a) { if (inside()) back(); return; }
    if (a.dataset.a !== S.area) toArea(a.dataset.a);
    else if (m) { if (m.dataset.id !== S.m) toMachine(m.dataset.id); } else if (S.m) back();
  });
  el("labels").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) (b.dataset.la ? toArea(b.dataset.la) : toMachine(b.dataset.lm)); });
  el("labels").addEventListener("pointerover", (e) => { const b = e.target.closest("button"), id = b && b.dataset.lm; all(".mach").forEach((g) => g.classList.toggle("hov", g.dataset.id === id)); });
  el("panel").addEventListener("click", (e) => { if (e.target.closest(".x")) (S.m ? toArea(S.area) : toPlant()); });
  all("[data-m]").forEach((b) => { b.onclick = () => (b.dataset.m === "plant" ? toPlant() : go({ ...NONE, panel: b.dataset.m })); });
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!el("pack").hidden) closePack(); else if (pending) { pending = null; pAlarm(); } else if (!document.fullscreenElement && inside()) back();
  });
  addEventListener("resize", () => { fly(0); draw(); crumbs(); });
  el("full").hidden = !document.fullscreenEnabled;
  el("full").onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => { el("full").hidden = true; });

  el("hud").innerHTML = '<p>See which machines cause the alarm noise.</p><div class="pair"><button class="go" id="h-open">Open an alarm log</button><button class="quiet" data-sample="alarm_log_sample.csv">Try made-up data</button><button class="quiet" data-tour>Watch the 2 minute tour</button></div>';
  el("h-open").onclick = () => go({ ...NONE, panel: "log" });
  build(); enter();
  el("checks").innerHTML = Review.checkList() + "<h3>Read more</h3>" + Review.sourceList();

  // What the guided tour (tour.js) needs to drive the same window.
  const tour = { ready: () => !!d, go, toAlarm, toPlant, openPack, closePack, NONE, el,
    facts: (i) => ({ ...facts[i], message: text(i), count: d.tags[i].count, fleeting: d.tags[i].fleeting, left: fixOf(i) ? Sim.replayTag(d, i, fixOf(i)).length : null }),
    log: () => ({ total: base.total, share, first, now: base.kpis, plan: now.kpis, later: later && later.run.kpis, tags: d.tags }),
    tryDelay(i, x) { const old = delay[i]; delay[i] = x; return old; },
    propose(i, q) { me = { who: "Demo user", role: "Automation" }; pending = { choice: "change", why: null, ...q }; pAlarm(); }, commit };
  return { show, showLater, match, comparing: () => S.panel === "cmp", openLog: () => go({ ...NONE, panel: "log" }), esc, tour };
})();
