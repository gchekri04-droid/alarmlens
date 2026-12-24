// The review itself: priority from the team's own answers, a log from after the change, and the printed pack.
// Plain functions, no page code, so tests can run them in Node.
"use strict";

const Review = (() => {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const num = (n) => Math.round(n).toLocaleString("en-US");
  const LABEL = { change: "Propose the change", cause: "Find the cause first", keep: "Leave as it is" };
  // The two questions of an alarm rationalization. Nobody but the site can answer them, so AlarmLens never guesses.
  const RISK = { people: ["People", 3], product: ["Product or batch", 2], output: ["Output or equipment", 1], none: ["Nothing serious", 0] };
  const ACT = { fast: ["Under 5 minutes", 2], mid: ["5 to 30 minutes", 1], slow: ["Over 30 minutes", 0] };

  // An example matrix (consequence and time to respond). The site's alarm philosophy has the real one.
  function priority(risk, act) {
    if (!risk || (risk !== "none" && !act)) return null;
    if (risk === "none") return "None";
    const n = RISK[risk][1] + ACT[act][1];
    return n >= 4 ? "High" : n >= 2 ? "Medium" : "Low";
  }

  // What the team should hear before it records this, or "".
  function warning(d, risk, act) {
    const serious = risk === "people" || risk === "product";
    if (d.choice === "change" && serious) {
      return `${d.behind ? "Hiding this alarm" : d.delay && d.delay.on ? "This delay also delays the warning" : "This change"}${d.behind ? " removes a warning" : ""} about ${risk === "people" ? "people" : "the product"}. ${act === "fast" ? "Someone must act in under 5 minutes, so check that enough time is left." : "Check with quality and safety that enough time is left to respond."}`;
    }
    if (risk === "none") return "If nothing serious happens when nobody acts, ask whether this needs to be an alarm at all.";
    return "";
  }

  // Two logs side by side, per day, because they rarely cover the same number of days.
  function compare(a, b) {
    const da = a.bins / 144, db = b.bins / 144, after = new Map(b.tags.map((t) => [t.tag, t])), before = new Set(a.tags.map((t) => t.tag));
    const rows = a.tags.map((t) => ({ tag: t.tag, message: t.message, before: t.count / da, after: after.has(t.tag) ? after.get(t.tag).count / db : 0 }));
    const fresh = b.tags.filter((t) => !before.has(t.tag)).map((t) => ({ tag: t.tag, message: t.message, before: 0, after: t.count / db }));
    const worse = rows.filter((r) => r.after > r.before * 1.2 && r.after - r.before >= 0.5).sort((x, y) => (y.after - y.before) - (x.after - x.before));
    return { rows, fresh, worse, scaled: rows.map((r) => r.after * da) };
  }

  const when = (iso, zone) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short", ...(zone ? { timeZone: zone } : {}) });
  const rate = (n) => (n >= 10 ? num(n) : n.toFixed(1));

  const VALIDATE = [
    ["Say what it is for", "Write the intended use and requirements. For example: a tool that helps a team prepare an alarm review. It takes no decisions about a batch."],
    ["Assess the risk", "Decide what could go wrong if a number is wrong, and set the amount of testing from that."],
    ["Fix the version", "Run one approved, controlled copy on a company server. The public web page can change at any time."],
    ["Test it against the requirements", "Check the numbers against logs with known answers from your own system, and keep the evidence."],
    ["Prove the log is complete", "Show that the alarm export holds every alarm and was not changed on the way."],
    ["Add real users and a real audit trail", "AlarmLens has no login. Names are typed in and the decision record sits in the browser, so it is a working note, not an audit trail or an electronic signature."],
    ["Put it under procedures", "Write the procedure, train the users, assess the supplier, control changes and review it at set times."],
  ];
  const SOURCES = [
    ["EU GMP Annex 11, Computerised Systems (January 2011)", "https://health.ec.europa.eu/system/files/2016-11/annex11_01-2011_en_0.pdf"],
    ["Draft revision of Annex 11 (2025 consultation, sections 8 and 12). A draft, check its status before you rely on it", "https://health.ec.europa.eu/document/download/40231f18-e564-4043-94de-c031f813d38b_en"],
    ["ISA-TR18.2.2, alarm identification and rationalization", "https://www.isa.org/standard/isa-tr18-2-2"],
  ];
  const validateList = () => `<ol class="steps">${VALIDATE.map(([a, b]) => `<li><b>${a}</b> ${b}</li>`).join("")}</ol>`;
  const sourceList = () => `<ul>${SOURCES.map(([a, b]) => `<li><a href="${b}">${a}</a></li>`).join("")}</ul>`;

  // p: {file, start, end, sample, notes, now, plan, later, items, log, made, zone}. items and log hold plain text from the user.
  function pack(p) {
    const k = (r, name) => r.kpis[name].text, changes = p.items.filter((x) => x.choice === "change"), serious = p.items.filter((x) => x.risk === "people" || x.risk === "product");
    const differ = p.items.filter((x) => x.priority && x.logged !== "Unmapped" && x.priority !== x.logged), causes = p.items.filter((x) => x.choice === "cause");
    const list = (a, none) => (a.length ? `<ul>${a.map((x) => `<li>${x}</li>`).join("")}</ul>` : `<p>${none}</p>`);
    const figures = [["Alarms per day", "Alarms a day"], ["Time in flood", "Time with too many alarms"], ["Peak in 10 min", "Most in 10 minutes"]];
    const people = [...new Set(p.log.map((x) => `${x.who}${x.role ? `, ${x.role}` : ""}`))];
    return `<article><header><p class="stamp">Draft for review. Not approved.${p.sample ? " Made-up data." : ""}</p><h1>Alarm review pack</h1>
      <p>${esc(p.file)}, ${esc(p.start)} to ${esc(p.end)}.${people.length ? ` Prepared by ${esc(people.join("; "))}.` : ""} Printed ${esc(when(p.made, p.zone))}.</p></header>
    <table class="fig"><thead><tr><td></td><th>In this log</th><th>With the proposed changes</th>${p.later ? "<th>In the later log</th>" : ""}</tr></thead><tbody>${figures.map(([name, label]) => `<tr><th>${label}</th><td>${k(p.now, name)}</td><td class="t">${k(p.plan, name)}</td>${p.later ? `<td>${k(p.later.run, name)}</td>` : ""}</tr>`).join("")}</tbody></table>
    <div class="who"><section><h2>For automation</h2>${list(changes.map((x) => `${esc(x.message)}: ${esc(x.does)}`), "No settings change is proposed.")}</section>
      <section><h2>For quality</h2>${list([...serious.map((x) => `${esc(x.message)}: ${x.risk === "people" ? "people" : "product or batch"} at risk, ${esc(x.does)}`), ...differ.map((x) => `${esc(x.message)}: logged as ${esc(x.logged)}, answers point to ${x.priority === "None" ? "no alarm" : x.priority}`)], "No decision touches an alarm that protects product or people.")}</section>
      <section><h2>For the site lead</h2><p>Operators got ${k(p.now, "Alarms per day")} alarms a day. The proposed changes bring that to ${k(p.plan, "Alarms per day")}.</p>${causes.length ? `<p>${causes.length} alarm${causes.length > 1 ? "s need" : " needs"} someone to find the cause: ${esc(causes.map((x) => x.message).join(", "))}.</p>` : ""}</section></div>
    <h2>Decisions</h2>${p.items.length ? `<table><thead><tr><th>Alarm</th><th>Alarms</th><th>Decision</th><th>At risk if nobody acts</th><th>Priority</th><th>Why</th></tr></thead><tbody>${p.items.map((x) => `<tr><td><b>${esc(x.message)}</b><br><small>${esc(x.tag)}</small></td><td>${num(x.before)}${x.choice === "change" ? ` to ${num(x.after)}` : ""}</td><td>${esc(x.does)}</td><td>${RISK[x.risk][0]}${x.act ? `<br><small>Act: ${ACT[x.act][0].toLowerCase()}</small>` : ""}</td><td>${x.logged === "Unmapped" ? "Not in log" : esc(x.logged)}<br><small>Answers: ${x.priority === "None" ? "no alarm" : x.priority}</small></td><td>${esc(x.why)}</td></tr>`).join("")}</tbody></table>` : "<p>No decisions yet.</p>"}
    ${p.later ? `<h2>Did it work?</h2><p>Later log: ${esc(p.later.file)}, ${esc(p.later.start)} to ${esc(p.later.end)}. Alarms a day. A drop can have other causes, such as less production.</p>
      <table><thead><tr><th>Alarm</th><th>Before</th><th>Expected</th><th>Later log</th></tr></thead><tbody>${p.later.rows.map((x) => `<tr><td>${esc(x.message)}</td><td>${rate(x.before)}</td><td>${x.expected === null ? "Not calculated" : rate(x.expected)}</td><td>${rate(x.after)}</td></tr>`).join("")}</tbody></table>${p.later.worse.length ? `<p>More often than before, or new: ${esc(p.later.worse.map((x) => x.message).join(", "))}.</p>` : ""}` : ""}
    <h2>Approval</h2><table class="sign"><thead><tr><th>Role</th><th>Name</th><th>Signature</th><th>Date</th></tr></thead><tbody>${["Automation", "Quality", "Site or production"].map((r) => `<tr><td>${r}</td><td></td><td></td><td></td></tr>`).join("")}</tbody></table>
    <h2>Decision record</h2>${p.log.length ? `<table><thead><tr><th>When</th><th>Who</th><th>Alarm</th><th>From</th><th>To</th><th>Why</th></tr></thead><tbody>${p.log.map((x) => `<tr><td>${esc(when(x.at, p.zone))}</td><td>${esc(x.who)}${x.role ? `<br><small>${esc(x.role)}</small>` : ""}</td><td>${esc(x.tag)}</td><td>${esc(x.from)}</td><td>${esc(x.to)}</td><td>${esc(x.why)}</td></tr>`).join("")}</tbody></table><p>Names are typed in by the user. This is a working record, not an audit trail or an electronic signature.</p>` : "<p>Empty.</p>"}
    <h2>How the numbers were made</h2><p>AlarmLens replayed the log with each proposed change and counted the alarms that were left. This is arithmetic on past alarms, not a safety assessment. Priority from the answers uses a simple example matrix, so use your site's own alarm philosophy. Changes go through change control.</p>${p.notes.length ? list(p.notes.map(esc), "") : ""}
    <h2>What it would take to validate AlarmLens</h2><p>AlarmLens is not a validated system. Before a site relies on it for regulated decisions, it would need at least this:</p>${validateList()}<h3>Read more</h3>${sourceList()}</article>`;
  }

  return { LABEL, RISK, ACT, priority, warning, compare, when, rate, pack, validateList, sourceList };
})();

if (typeof module !== "undefined") module.exports = Review;
