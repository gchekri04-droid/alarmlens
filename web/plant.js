// Turns the alarm names in a log into a small plant: which machine each alarm belongs to, what that machine
// probably is, and the blocks to draw it with. A log holds no plant drawing, so all of this is a guess the
// user can correct. Plain functions, no page code, so tests can run them in Node.
"use strict";

const Plant = (() => {
  const AREAS = ["Preparation", "Packing", "Sorting", "Utilities", "Other machines"];
  const row = (n, f) => Array.from({ length: n }, (_, i) => f(i));

  // kind: [name, area, start of the tag, words in the alarm text, width, depth, height, parts]
  // parts: b = block [x, y, z, width, depth, height, tone], c = cylinder [x, y, z, radius, height, tone]
  const KINDS = {
    mixer: ["Mixer", 0, /^(MIX|BLEND|AGIT)/, /\bmix(er|ing)\b|blender|agitator/i, 5, 5, 5.2, [["b", 0, 0, 0, 5, 5, 0.6], ["b", 0.2, 0.2, 0.6, 1.2, 1.6, 3], ["c", 2.8, 2.7, 0.6, 1.9, 2.7], ["c", 2.8, 2.7, 3.3, 0.6, 1.3, "k"]]],
    washer: ["Washer", 0, /^(WSH|WASH)/, /\bwash/i, 6, 5, 4, [["b", 0, 0, 0, 6, 5, 1.4], ["b", 0.4, 0.4, 1.4, 5.2, 2.6, 2.2], ["b", 0.9, 3, 1.4, 4.2, 0.1, 1.6, "g"], ...row(6, (i) => ["c", 0.9 + i * 0.8, 4, 1.4, 0.22, 0.6, "w"])]],
    oven: ["Oven", 0, /^(OVEN|OVN|TUN|TNL|FURN|KILN|DRY)/, /\boven\b|tunnel|furnace|\bkiln\b|\bdryer\b/i, 8.5, 4.5, 4.6, [["b", 0, 0, 0, 8.5, 4.5, 1.2], ["b", 0.5, 0.3, 1.2, 2, 3.9, 2], ["b", 2.5, 0.3, 1.2, 3.5, 3.9, 2.8], ["b", 6, 0.3, 1.2, 2, 3.9, 2], ["c", 3.4, 2, 4, 0.5, 1.3, "k"], ["c", 5, 2, 4, 0.5, 1.3, "k"]]],
    robot: ["Robot", 1, /^(ROB|RBT)/, /\brobot/i, 4.6, 5, 4.8, [["b", 0, 0, 0, 4.6, 5, 0.6], ["c", 2.1, 1.6, 0.6, 1, 1.3], ["b", 1.6, 1.1, 1.9, 1, 1, 2.1], ["b", 1.6, 1.1, 4, 1, 3, 0.7], ["c", 2.1, 3.7, 2.9, 0.28, 1.1, "k"], ["b", 1.3, 3.1, 0.6, 1.6, 1.3, 1, "w"]]],
    filler: ["Filler", 1, /^(FIL|FLR)/, /\bfill(er|ing)\b/i, 6.5, 5.5, 4.4, [["b", 0, 0, 0, 6.5, 5.5, 1.2], ["b", 0.4, 0.4, 1.2, 1.4, 1.4, 3], ["b", 0.4, 0.4, 4.2, 5.6, 1.2, 0.6], ...row(5, (i) => ["c", 2.4 + i * 0.8, 1.1, 2.7, 0.1, 1.5, "k"]), ["c", 1.6, 3.7, 1.2, 1.1, 1.5, "w"], ...row(5, (i) => ["c", 3.4 + i * 0.65, 3.8, 1.2, 0.22, 0.7, "w"])]],
    capper: ["Capper", 1, /^(CAP(?!A))/, /\bcapper/i, 4, 4.6, 4.8, [["b", 0, 0, 0, 4, 4.6, 1.2], ["c", 2, 2, 1.2, 1.4, 1.2], ["c", 2, 2, 2.4, 0.5, 1, "k"], ["c", 2, 2, 3.4, 1.2, 0.8]]],
    labeller: ["Labeller", 1, /^(LAB|LBL)/, /\blabel/i, 4.6, 4.6, 4.4, [["b", 0, 0, 0, 4.6, 4.6, 1.2], ["b", 0.3, 0.3, 1.2, 1.5, 1.5, 2.8], ["c", 3.1, 1.3, 1.2, 1.05, 0.9, "w"], ["c", 3.1, 1.3, 2.1, 0.4, 0.8, "k"], ...row(4, (i) => ["c", 0.8 + i * 1, 3.7, 1.2, 0.26, 0.8, "w"])]],
    packer: ["Packer", 1, /^(PACK|PKG|CART|PAL)/, /carton|pallet|packer|packing/i, 6, 4.5, 3.6, [["b", 0, 0, 0, 6, 4.5, 1.2], ["b", 0.4, 0.5, 1.2, 2.4, 3.2, 2.2], ...row(3, (i) => ["b", 3.3 + i * 0.85, 1.6, 1.2, 0.6, 1.2, 0.8, "w"])]],
    sorter: ["Sorter", 2, /^(SORT|SRT)/, /\bsort(er|ing)\b/i, 7.5, 5, 4.2, [["b", 0, 0.4, 0, 7.5, 2.2, 1.2], ["b", 2.2, 0, 1.2, 1.3, 3, 2.8], ["b", 2.5, 3, 1.9, 0.7, 0.1, 1, "k"], ...row(3, (i) => ["b", 0.4 + i * 2.4, 3.2, 0, 1.8, 1.6, 1.1, "w"]), ...row(3, (i) => ["b", 4.1 + i * 1.1, 1, 1.2, 0.7, 0.8, 0.6, "w"])]],
    inspection: ["Inspection", 2, /^(INS|VIS|CAM)/, /inspection|camera/i, 7, 5, 4.6, [["b", 0, 0, 0, 7, 5, 1.2], ["b", 0.4, 0.4, 1.2, 3, 3.6, 2.6], ["b", 4, 0.8, 1.2, 2.6, 2.6, 1.6], ["b", 1.2, 4, 1.8, 1.4, 0.1, 1.2, "k"], ["b", 5.2, 3.7, 0, 1.5, 1.6, 2, "w"]]],
    conveyor: ["Conveyor", 2, /^(CONV|CNV|ACC)/, /conveyor|accumulation/i, 7.5, 5, 2.4, [["b", 0, 1, 0, 7.5, 0.3, 1], ["b", 0, 3.5, 0, 7.5, 0.3, 1], ["b", 0, 0.8, 1, 7.5, 3.2, 0.35], ...row(3, (j) => row(9, (i) => ["c", 0.6 + i * 0.78, 1.4 + j * 0.95, 1.35, 0.24, 0.7, "w"])).flat()]],
    tank: ["Tank", 3, /^(BOIL|CHIL|TK|TNK|TANK|VES|REA|WATER)/, /\btank|vessel|reactor|boiler|chiller|water/i, 3.6, 3.6, 5.4, [["c", 1.8, 1.8, 0, 1.6, 4.2], ["c", 1.8, 1.8, 4.2, 0.5, 0.6, "k"]]],
    air: ["Air system", 3, /^(AIR|AHU|HVAC|COMP)/, /\bair\b|compressor|hvac/i, 3.6, 4, 3.6, [["b", 0, 0, 0, 3.6, 4, 0.4], ["b", 0.3, 0.3, 0.4, 2.9, 1.8, 2.6], ["c", 1.8, 3, 0.4, 0.8, 2]]],
    gas: ["Gas supply", 3, /^(N2|O2|CO2|NIT|GAS)/, /nitrogen|oxygen|\bgas\b/i, 3, 3.6, 5, [["c", 0.8, 0.8, 0, 0.65, 4], ["c", 2.2, 0.8, 0, 0.65, 4], ["c", 0.8, 2.3, 0, 0.65, 4], ["c", 2.2, 2.3, 0, 0.65, 4]]],
    machine: ["Machine", 4, /^$/, /^$/, 4.4, 4.4, 3.8, [["b", 0, 0, 0, 4.4, 4.4, 1], ["b", 0.4, 0.4, 1, 3.6, 2.4, 2.6], ["b", 0.9, 2.8, 1.6, 1.4, 0.1, 1.2, "k"]]],
  };
  const MOST = 20; // more machines than this would be too small to click

  const split = (tag) => tag.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);

  // The part of each tag that says which machine it is: "PACK3" in PACK3_INFEED_JAM, "FILLER 2" in FILLER_2_DOOR,
  // or the number series for instrument tags such as TT-4012, where the letters only say what is measured.
  function keys(tags) {
    let parts = tags.map(split);
    while (parts.length > 1 && parts.every((p) => p.length > 1 && p[0] === parts[0][0] && /[A-Z]/.test(p[1]))) parts = parts.map((p) => p.slice(1));
    const found = parts.map((p) => {
      const [a = "?", b = ""] = p, loop = /^[A-Z]{1,4}(\d{3,})/.exec(a) || (/^[A-Z]{1,4}$/.test(a) && /^(\d{3,})/.exec(b));
      if (loop) return `${loop[1].slice(0, -2)}00 SERIES`;
      return /^[A-Z]+$/.test(a) && /^\d{1,2}$/.test(b) ? `${a} ${b}` : a;
    });
    // when nearly every alarm would be its own machine, try the letters in front: PUMPA12, PUMPA31 -> PUMPA
    if (tags.length > MOST && new Set(found).size > tags.length * 0.7) {
      const letters = found.map((k) => (/^[A-Z]+/.exec(k) || [k])[0]), n = new Set(letters).size;
      if (n > 1 && n < tags.length / 2) return letters;
    }
    return found;
  }

  function guess(key, messages) {
    const names = Object.keys(KINDS);
    const byTag = names.find((k) => KINDS[k][2].test(key));
    if (byTag) return byTag;
    return names.find((k) => messages.filter((m) => KINDS[k][3].test(m)).length > messages.length / 2) || "machine";
  }
  function nameOf(key, kind) {
    const [name, area] = KINDS[kind], n = /(\d{1,2})$/.exec(key);
    if (/SERIES$/.test(key)) return `Tags ${key.replace(" SERIES", "")}`;
    return area > 2 || !n ? (kind === "machine" || area > 2 ? key : name) : `${name} ${n[1]}`;
  }

  // tags: [{tag, message, count}]. saved: what the user changed, {key: {name, kind, area}}.
  function from(tags, saved = {}) {
    const groups = new Map();
    keys(tags.map((t) => t.tag)).forEach((k, i) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); });
    let list = [...groups].map(([key, alarms]) => ({ key, alarms, count: alarms.reduce((a, i) => a + tags[i].count, 0) })).sort((a, b) => b.count - a.count);
    if (list.length > MOST) {
      const rest = list.slice(MOST - 1);
      list = [...list.slice(0, MOST - 1), { key: "EVERYTHING ELSE", rest: true, alarms: rest.flatMap((m) => m.alarms), count: 0 }];
    }
    const machines = list.map((m, i) => {
      const own = saved[m.key] || {}, kind = KINDS[own.kind] ? own.kind : m.rest ? "machine" : guess(m.key, m.alarms.map((j) => tags[j].message));
      return { id: `m${i}`, key: m.key, alarms: m.alarms.sort((a, b) => a - b), kind, name: own.name || (m.rest ? "Everything else" : nameOf(m.key, kind)),
        area: AREAS.includes(own.area) ? own.area : AREAS[KINDS[kind][1]] };
    });
    return arrange(machines);
  }

  // Put the machines in rows inside their area, and the areas in two columns.
  function arrange(machines) {
    const areas = AREAS.map((name) => ({ name, machines: machines.filter((m) => m.area === name) })).filter((a) => a.machines.length);
    const GAP = 1.6, EDGE = 1.5;
    for (const a of areas) {
      const wide = Math.max(20, 1.35 * Math.sqrt(a.machines.reduce((n, m) => n + (KINDS[m.kind][4] + GAP) * (KINDS[m.kind][5] + GAP), 0)));
      let x = EDGE, y = 2.4, deep = 0;
      a.w = 0;
      for (const m of a.machines) {
        const [, , , , w, dd, h, parts] = KINDS[m.kind];
        if (x > EDGE && x + w > wide) { x = EDGE; y += deep + GAP; deep = 0; }
        Object.assign(m, { rx: x, ry: y, w, d: dd, h, parts });
        x += w + GAP; deep = Math.max(deep, dd); a.w = Math.max(a.w, x - GAP + EDGE);
      }
      a.d = y + deep + EDGE;
    }
    const w = Math.max(12, ...areas.map((a) => a.w));
    let y = 0;
    for (let i = 0; i < areas.length; i += 2) {
      const pair = areas.slice(i, i + 2), d = Math.max(...pair.map((a) => a.d));
      pair.forEach((a, k) => { Object.assign(a, { id: `a${i + k}`, x: k * (w + 2), y, w, d }); a.machines.forEach((m) => { m.x = a.x + m.rx; m.y = a.y + m.ry; m.areaId = a.id; }); });
      y += d + 2;
    }
    return { areas, machines, w: areas.length > 1 ? 2 * w + 2 : w, d: y - 2 };
  }

  // ---- drawing blocks from the corner, as SVG text ----
  const p = (x, y, z) => [(x - y) * 0.866, (x + y) * 0.5 - z];
  const shade = (c, k) => `rgb(${c.map((v) => Math.round(Math.min(255, v * k)))})`;
  const poly = (pts, fill, extra) => `<polygon points="${pts.map((q) => q.map((v) => v.toFixed(2)).join()).join(" ")}" fill="${fill}" ${extra}/>`;
  function box(x, y, z, w, d, h, c, extra = "") {
    const X = x + w, Y = y + d, Z = z + h;
    return poly([p(x, Y, z), p(X, Y, z), p(X, Y, Z), p(x, Y, Z)], shade(c, 0.8), extra) +
      poly([p(X, y, z), p(X, Y, z), p(X, Y, Z), p(X, y, Z)], shade(c, 0.62), extra) + poly([p(x, y, Z), p(X, y, Z), p(X, Y, Z), p(x, Y, Z)], shade(c, 1), extra);
  }
  function cylinder(x, y, z, r, h, c) {
    const [a, b] = p(x, y, z), R = r * 1.2247, S = R / 2 + r * 0.08, t = b - h;
    return `<path d="M${a - R} ${t}V${b}A${R} ${S} 0 0 0 ${a} ${b + S}V${t}Z" fill="${shade(c, 0.86)}"/><path d="M${a + R} ${t}V${b}A${R} ${S} 0 0 1 ${a} ${b + S}V${t}Z" fill="${shade(c, 0.68)}"/><ellipse cx="${a}" cy="${t}" rx="${R}" ry="${S}" fill="${shade(c, 1)}"/>`;
  }
  const DARK = [52, 98, 94], WHITE = [250, 252, 251], GLASS = [150, 226, 218], FLOOR = [26, 112, 106], WALL = [70, 150, 143];
  const drawMachine = (m, colour) => m.parts.map(([t, x, y, z, ...r]) => {
    const tone = r[t === "b" ? 3 : 2], c = { k: DARK, w: WHITE, g: GLASS }[tone] || colour;
    return t === "c" ? cylinder(m.x + x, m.y + y, z, r[0], r[1], c) : box(m.x + x, m.y + y, z, r[0], r[1], r[2], c, tone === "g" ? 'opacity=".55"' : "");
  }).join("");
  const drawFloor = (a) => box(a.x, a.y, -0.7, a.w, a.d, 0.7, FLOOR) + box(a.x, a.y, 0, a.w, 0.25, 2.4, WALL, 'opacity=".7"') + box(a.x, a.y, 0, 0.25, a.d, 2.4, WALL, 'opacity=".7"');
  function bounds(x, y, w, d, h) {
    const q = [p(x, y, h), p(x + w, y, h), p(x, y + d, h), p(x + w, y, 0), p(x, y + d, 0), p(x + w, y + d, 0)], X = q.map((a) => a[0]), Y = q.map((a) => a[1]);
    return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)];
  }

  return { AREAS, KINDS, from, keys, point: p, drawMachine, drawFloor, bounds };
})();

if (typeof module !== "undefined") module.exports = Plant;
