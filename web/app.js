// AlarmLens web app: runs the alarmlens Python package in the browser with Pyodide. ui.js draws the result.
// The chosen file is read in this tab only. Nothing is uploaded.
"use strict";

const PYODIDE_VERSION = "0.27.7";
// For local testing a same-origin copy can be used: ?pyodide=/pyodide/
const override = new URLSearchParams(location.search).get("pyodide");
const PYODIDE_BASE = override && override.startsWith("/") && !override.startsWith("//")
  ? override : `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

const $ = (id) => document.getElementById(id);
const status = (html) => { $("status").innerHTML = html; };
const busy = (text) => status(`<span class="spin" aria-hidden="true"></span>${text}`);
let py = null, ready = null, lastName = "alarm_log", lastHtml = "", last = null;

// sw.js keeps a copy of the app's own files (never of your log), so it opens without internet next time.
// Wait for it briefly, so the first visit already fills that copy.
const offlineCopy = !("serviceWorker" in navigator) ? null : Promise.race([
  navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.controller ||
    new Promise((ok) => navigator.serviceWorker.addEventListener("controllerchange", ok, { once: true }))),
  new Promise((ok) => setTimeout(ok, 3000)),
]).catch(() => null);

function loadScript(src) {
  return new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = src; s.crossOrigin = "anonymous"; s.onload = ok; s.onerror = () => fail(new Error("Could not load " + src));
    document.head.appendChild(s);
  });
}

async function boot() {
  await offlineCopy;
  busy("Getting AlarmLens ready. The first time takes 10 to 30 seconds. You can pick a file now.");
  await loadScript(PYODIDE_BASE + "pyodide.js");
  py = await loadPyodide({ indexURL: PYODIDE_BASE });
  await py.loadPackage(["pandas"]);
  const files = await (await fetch("files.json")).json();
  py.FS.mkdirTree("/home/pyodide/alarmlens");
  for (const f of files) {
    const text = await (await fetch(f)).text();
    py.FS.writeFile("/home/pyodide/" + f, text);
  }
  py.runPython("import sys; sys.path.insert(0, '/home/pyodide'); import bridge");
  status("");
}

function getReady() {
  if (!ready) ready = boot().catch((e) => { ready = null; throw e; });
  return ready;
}

function options(sample) {
  return {
    format: $("o-format").value, flood_threshold: $("o-flood").value, stale_hours: $("o-stale").value,
    fleeting_s: $("o-fleet").value, priority_map: $("o-prio").value.trim(),
    alarm_values: $("o-alarm").value.trim(), normal_values: $("o-normal").value.trim(), sample,
  };
}

const esc = UI.esc;

// Answers from "Match your columns", kept in this browser only and found again by the file's header row.
const memory = {
  key: (columns) => "alarmlens:" + columns.join("|"),
  get(columns) { try { return JSON.parse(localStorage.getItem(this.key(columns))); } catch { return null; } },
  set(columns, answers) { try { localStorage.setItem(this.key(columns), JSON.stringify(answers)); } catch { /* private window */ } },
};

function pyError(e) {
  const msg = String(e && e.message || e);
  const lines = msg.trim().split("\n");
  const last = lines[lines.length - 1].replace(/^[\w.]*Error: /, "");
  return last || "Something went wrong reading this file.";
}

// later: a log from after the change, to compare with the one that is open. It leaves the open one alone.
async function analyze(bytes, name, sample, answers, later, fresh) {
  if (!later) last = { bytes, name, sample, answers };
  try {
    await getReady();
  } catch (e) {
    showError("AlarmLens could not load. Check your internet connection and try again. (" + esc(e.message) + ")");
    return;
  }
  busy("Reading " + esc(name) + "...");
  await new Promise((ok) => setTimeout(ok, 30)); // let the message appear before Python takes over
  let seen = null;
  try {
    py.FS.writeFile("/tmp/input.csv", bytes);
    if (!sample) {
      seen = call("peek", "/tmp/input.csv");
      answers = answers || memory.get(seen.columns);
      if (!later) last.answers = answers;
    }
    const r = call(later ? "compare_file" : "analyze_file", "/tmp/input.csv", name, { ...options(sample), ...answers });
    if (answers && seen) memory.set(seen.columns, answers);
    if (later) { status(""); UI.showLater({ ...r, name, sample }); return; }
    lastName = name.replace(/\.[^.]+$/, "") || "alarm_log"; lastHtml = r.html;
    status("");
    UI.show({ ...r, name, sample }, fresh);
  } catch (e) {
    const why = pyError(e);
    if (!seen || seen.columns.length < 3) { if (!later) UI.openLog(); showError(esc(why)); return; }
    status("");
    UI.match(seen, answers ? why : "AlarmLens could not tell which column is which. Three answers are enough.",
      (o) => analyze(bytes, name, sample, o, later));
  }
}

function call(name, ...args) {
  const sent = args.map((a) => (typeof a === "object" ? py.toPy(a) : a));
  const out = py.globals.get("bridge")[name](...sent);
  sent.forEach((a) => a && a.destroy && a.destroy());
  return noUndefined(out.toJs({ dict_converter: Object.fromEntries }));
}

// Pyodide hands over Python's None as undefined. The page asks for null everywhere ("no clear seen", "not stale").
function noUndefined(x) {
  if (x === undefined) return null;
  if (Array.isArray(x)) return x.map(noUndefined);
  if (x && Object.getPrototypeOf(x) === Object.prototype) for (const k in x) x[k] = noUndefined(x[k]);
  return x;
}

function showError(html) {
  status(`<p class="err" role="alert">${html}</p>`);
}

function save(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

let excelReady = null, pdfReady = null;
async function needExcel() {
  if (!excelReady) excelReady = (async () => {
    await py.loadPackage("micropip");
    await py.runPythonAsync("import micropip; await micropip.install(['et_xmlfile==2.0.0', 'openpyxl==3.1.5'])");
  })().catch((e) => { excelReady = null; throw e; });
  return excelReady;
}
async function needPdf() {
  if (!pdfReady) pdfReady = (async () => {
    await py.loadPackage(["micropip", "pillow", "charset-normalizer"]);
    await py.runPythonAsync("import micropip; await micropip.install('reportlab==4.4.4')");
  })().catch((e) => { pdfReady = null; throw e; });
  return pdfReady;
}

async function exportFile(kind, button) {
  const make = { xlsx: ["make_excel", needExcel], ws: ["make_worksheet", needExcel], pdf: ["make_pdf", needPdf] }[kind];
  button.disabled = true;
  busy("Preparing your download...");
  try {
    await make[1]();
    const path = py.globals.get("bridge")[make[0]]();
    const data = py.FS.readFile(path);
    const type = kind === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    save(new Blob([data], { type }), path.split("/").pop());
    status("Downloaded " + esc(path.split("/").pop()) + ".");
    const said = $("status").innerHTML;
    setTimeout(() => { if ($("status").innerHTML === said) status(""); }, 5000);
  } catch (e) {
    status(`<p class="err" role="alert">That download did not work: ${esc(pyError(e))}</p>`);
  } finally {
    button.disabled = false;
  }
}

function pickFile(file, later) {
  if (!file) return;
  if (file.size > 200 * 1024 * 1024) { showError("That file is over 200 MB. Export a shorter period and try again."); return; }
  file.arrayBuffer().then((buf) => analyze(new Uint8Array(buf), file.name, false, null, later));
}

$("drop").addEventListener("click", () => $("file").click());
// A file can be dropped anywhere in the window, on any screen.
addEventListener("dragover", (e) => { e.preventDefault(); document.body.classList.add("over"); });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("over"); });
addEventListener("drop", (e) => { e.preventDefault(); document.body.classList.remove("over"); pickFile(e.dataTransfer.files[0], UI.comparing()); });
$("file").addEventListener("change", (e) => { pickFile(e.target.files[0]); e.target.value = ""; });
$("file-later").addEventListener("change", (e) => { pickFile(e.target.files[0], true); e.target.value = ""; });

async function openSample(name, later, fresh) {
  const res = await fetch("sample/" + name);
  if (!res.ok) throw new Error("sample not found");
  await analyze(new Uint8Array(await res.arrayBuffer()), name, true, null, later, fresh);
}
document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-later]")) { $("file-later").click(); return; }
  if (e.target.closest("[data-tour]")) { Tour.start(openSample); return; }
  const b = e.target.closest("[data-sample]");
  if (!b) return;
  b.disabled = true;
  try {
    await openSample(b.dataset.sample, b.dataset.as === "later");
  } catch (err) {
    showError("Could not load the sample: " + esc(err.message));
  } finally { b.disabled = false; }
});

$("again").addEventListener("click", () => { if (last) analyze(last.bytes, last.name, last.sample, last.answers); });
$("panel").addEventListener("click", (e) => {
  const b = e.target.closest("[data-dl]");
  if (!b) return;
  if (b.dataset.dl === "html") save(new Blob([lastHtml], { type: "text/html" }), lastName + "_alarmlens.html");
  else exportFile(b.dataset.dl, b);
});

// The browser offers to install the page as an app with its own window. Show that offer as a button.
let offer = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); offer = e; $("install").hidden = false; });
addEventListener("appinstalled", () => { offer = null; $("install").hidden = true; });
$("install").addEventListener("click", async () => { if (!offer) return; const o = offer; offer = null; $("install").hidden = true; await o.prompt(); });

// Start loading in the background right away, so the first analysis is quicker.
getReady().catch(() => status("AlarmLens could not load yet. It will try again when you pick a file."));
