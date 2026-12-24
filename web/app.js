// AlarmLens web app: runs the alarmlens Python package in the browser with Pyodide.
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
let py = null, ready = null, lastName = "alarm_log", lastHtml = "";

function loadScript(src) {
  return new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => fail(new Error("Could not load " + src));
    document.head.appendChild(s);
  });
}

async function boot() {
  busy("Loading AlarmLens (the first time takes 10 to 30 seconds)...");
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
  status("Ready. Pick an alarm log or a sample.");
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
    // the samples use standard column names, so typed names only apply to your own file
    ...(sample ? {} : { col_time: $("o-ctime").value.trim(), col_tag: $("o-ctag").value.trim(),
      col_state: $("o-cstate").value.trim(), col_priority: $("o-cprio").value.trim() }),
  };
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function pyError(e) {
  const msg = String(e && e.message || e);
  const lines = msg.trim().split("\n");
  const last = lines[lines.length - 1].replace(/^[\w.]*Error: /, "");
  return last || "Something went wrong reading this file.";
}

async function analyze(bytes, name, sample) {
  try {
    await getReady();
  } catch (e) {
    status(""); showError("AlarmLens could not load. Check your internet connection and try again. (" + esc(e.message) + ")");
    return;
  }
  busy("Analyzing " + esc(name) + "...");
  $("result").hidden = true; $("report").hidden = true;
  try {
    py.FS.writeFile("/tmp/input.csv", bytes);
    const opts = py.toPy(options(sample));
    const r = py.globals.get("bridge").analyze_file("/tmp/input.csv", name, opts).toJs({ dict_converter: Object.fromEntries });
    opts.destroy();
    lastName = name.replace(/\.[^.]+$/, "") || "alarm_log"; lastHtml = r.html;
    $("meta").textContent = `${name} · ${r.activations.toLocaleString()} alarm activation${r.activations === 1 ? "" : "s"} · ${r.start} to ${r.end}`;
    $("notes").innerHTML = r.notes.map((n) => `<p class="note">${esc(n)}</p>`).join("");
    $("kpis").innerHTML = r.kpis.map((k) =>
      `<div class="kpi ${esc(k.status)}"><small>${esc(k.name)}</small><b>${esc(k.display)}</b><small>${k.status === "na" ? "" : "Target: "}${esc(k.target)}</small></div>`).join("");
    $("report").srcdoc = r.html;
    $("result").hidden = false; $("report").hidden = false;
    status("Done. The full report is below.");
    $("result").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  } catch (e) {
    status(""); showError(esc(pyError(e)));
  }
}

function showError(html) {
  $("notes").innerHTML = ""; $("kpis").innerHTML = ""; $("meta").textContent = "";
  $("status").innerHTML = `<p class="err" role="alert">${html}</p>`;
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
  } catch (e) {
    status(`<p class="err" role="alert">That download did not work: ${esc(pyError(e))}</p>`);
  } finally {
    button.disabled = false;
  }
}

function pickFile(file) {
  if (!file) return;
  if (file.size > 200 * 1024 * 1024) { showError("That file is over 200 MB. Export a shorter period and try again."); return; }
  file.arrayBuffer().then((buf) => analyze(new Uint8Array(buf), file.name, false));
}

const drop = $("drop");
drop.addEventListener("click", () => $("file").click());
drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("file").click(); } });
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); pickFile(e.dataTransfer.files[0]); });
$("file").addEventListener("change", (e) => { pickFile(e.target.files[0]); e.target.value = ""; });

document.querySelectorAll("[data-sample]").forEach((b) => b.addEventListener("click", async () => {
  const name = b.dataset.sample;
  b.disabled = true;
  try {
    const res = await fetch("sample/" + name);
    if (!res.ok) throw new Error("sample not found");
    await analyze(new Uint8Array(await res.arrayBuffer()), name, true);
  } catch (e) {
    showError("Could not load the sample: " + esc(e.message));
  } finally { b.disabled = false; }
}));

$("dl-html").addEventListener("click", () => save(new Blob([lastHtml], { type: "text/html" }), lastName + "_alarmlens.html"));
$("dl-xlsx").addEventListener("click", (e) => exportFile("xlsx", e.currentTarget));
$("dl-ws").addEventListener("click", (e) => exportFile("ws", e.currentTarget));
$("dl-pdf").addEventListener("click", (e) => exportFile("pdf", e.currentTarget));

// Start loading in the background right away, so the first analysis is quicker.
getReady().catch(() => status("AlarmLens could not load yet. It will try again when you pick a file."));
