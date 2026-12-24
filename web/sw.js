// Keeps a copy of AlarmLens in this browser, so the installed app opens without internet.
// It only sees files the page downloads. A log you open is read by the page itself and never passes through here.
"use strict";
const CACHE = "alarmlens";
const SHELL = ["./", "style.css", "sim.js", "plant.js", "review.js", "ui.js", "tour.js", "app.js", "files.json", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "fonts/schibsted-grotesk-latin-400-normal.woff2",
  "fonts/schibsted-grotesk-latin-500-normal.woff2", "fonts/schibsted-grotesk-latin-600-normal.woff2", "sample/alarm_log_sample.csv",
  "sample/alarm_log_sample_after.csv"];
const FIXED = ["cdn.jsdelivr.net", "files.pythonhosted.org"]; // the version is in the address, so a copy never goes out of date
const FRESH = ["pypi.org", self.location.hostname];           // ask the internet first, use the copy when there is none

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const host = new URL(e.request.url).hostname;
  if (e.request.method !== "GET" || ![...FIXED, ...FRESH].includes(host)) return;
  e.respondWith(FIXED.includes(host) ? copyFirst(e) : netFirst(e));
});

function keep(e, res) {
  if (res.status === 200) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {})); }
  return res;
}
async function copyFirst(e) {
  return (await caches.match(e.request)) || keep(e, await fetch(e.request));
}
async function netFirst(e) {
  try {
    return keep(e, await fetch(e.request));
  } catch (err) {
    const copy = await caches.match(e.request, { ignoreSearch: e.request.mode === "navigate" });
    if (copy) return copy;
    throw err;
  }
}
