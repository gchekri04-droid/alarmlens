// The 2 minute tour: tells the story on made-up data by driving the real window. Every number in it comes from the log.
"use strict";

const Tour = (() => {
  const T = UI.tour, SECONDS = 15, num = (n) => Math.round(n).toLocaleString("en-US");
  let wait = null, at = -1, playing = false, left = 0, tick = null, open = null, one = 0, turn = 0;

  // Each step puts the window in its state, then returns the caption.
  const steps = [
    () => { T.toPlant(); return `This is a made-up factory. In one week its operators got ${num(T.log().total)} alarms. Orange machines are the noisy ones.`; },
    () => { T.go({ ...T.NONE, panel: "list" }); const l = T.log(); return `${["", "One", "Two", "Three", "Four", "Five"][l.first]} alarms cause ${Math.round(l.share * 100)}% of the noise. That is where a review should start, not on line one of a long list.`; },
    () => {
      one = Math.max(0, T.log().tags.findIndex((_, i) => T.facts(i).kind === "flicker"));
      const f = T.facts(one), old = T.tryDelay(one, { on: 0 }); // first as it is, the delay comes in the next step
      if (old && (old.on || old.off)) wait = old;
      T.toAlarm(one);
      return `Take “${f.message}”. ${num(f.fleeting)} of ${num(f.count)} times it cleared by itself within seconds. Nobody can act that fast.`;
    },
    () => { T.tryDelay(one, wait); T.toAlarm(one); const f = T.facts(one); return `AlarmLens replays the same week with a short delay: ${num(f.left)} alarms instead of ${num(f.count)}. Nothing in the plant was touched.`; },
    () => { T.tryDelay(one, wait); T.toAlarm(one); T.propose(one, { risk: "output", act: "mid" }); return "Before it counts, a person says what is at risk, how fast someone must act, and why. AlarmLens never guesses that part."; },
    async () => {
      if (T.el("q-add")) T.commit(one);
      await open("alarm_log_sample_after.csv", true);
      const l = T.log();
      return `Four weeks later, open a new log: ${l.now["Alarms per day"].text} alarms a day became ${l.later["Alarms per day"].text}. You see which changes worked, and what got worse.`;
    },
    () => { T.openPack(); return "One pack for the meeting. The engineer sees the settings, safety and quality see the risks and the reasons, the site lead sees the load on operators."; },
    () => { T.closePack(); T.toPlant(); return "AlarmLens is not certified for anything, and it says so. The pack lists what to check before you rely on it. Now try it with your own log."; },
  ];

  async function show(i) {
    const mine = ++turn;
    if (i !== 6) T.closePack();
    at = i;
    let text;
    try { text = await steps[i](); } catch (e) { console.error(e); stop(); return; }
    if (mine !== turn) return;
    left = SECONDS; draw(text);
  }
  function draw(text) {
    const box = T.el("tour"), end = at === steps.length - 1;
    box.hidden = false;
    box.innerHTML = `<p aria-live="polite">${UI.esc(text)}</p><div><button data-t="back" aria-label="Back"${at ? "" : " disabled"}>&larr;</button><button data-t="play">${playing ? "Pause" : "Play"}</button><span>${at + 1} of ${steps.length}</span><button class="go" data-t="next">${end ? "Finish" : "Next"}</button><button data-t="stop" aria-label="End the tour">&times;</button></div><i></i>`;
    progress();
  }
  const progress = () => { const b = T.el("tour").querySelector("i"); if (b) b.style.width = `${(at + 1 - left / SECONDS) / steps.length * 100}%`; };
  function play(on) {
    playing = on; clearInterval(tick);
    const b = T.el("tour").querySelector('[data-t="play"]');
    if (b) b.textContent = on ? "Pause" : "Play";
    if (!on) return;
    tick = setInterval(() => {
      if (left <= 0) return; // the next step is still loading
      left -= 0.25; progress();
      if (left <= 0) { if (at < steps.length - 1) show(at + 1); else play(false); }
    }, 250);
  }
  // No way back to before the change was made: start again from the log as it was.
  async function move(i) {
    if (i === steps.length) { stop(); return; }
    if (i < at && at >= 5 && i <= 5) { await open("alarm_log_sample.csv", false, true); show(Math.min(i, 4)); return; }
    show(i);
  }
  function stop() { play(false); turn++; at = -1; T.closePack(); T.el("tour").hidden = true; document.body.classList.remove("touring"); }
  async function start(openSample) {
    open = openSample; document.body.classList.add("touring");
    try { await open("alarm_log_sample.csv", false, true); } catch { stop(); return; }
    if (!T.ready()) { stop(); return; }
    await show(0); play(true);
  }
  T.el("tour").addEventListener("click", (e) => {
    const b = e.target.closest("[data-t]");
    if (b) ({ back: () => move(at - 1), next: () => move(at + 1), play: () => play(!playing), stop })[b.dataset.t]();
  });
  // Clicking anywhere else means the user wants to look around, so wait for them.
  addEventListener("pointerdown", (e) => { if (playing && !e.target.closest("#tour")) play(false); });
  return { start };
})();
