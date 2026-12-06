// Fire door cut sheet core: read order PDF (pdf.js), calculate, draw sheet (pdf-lib).
// Same logic as the Python version (reader.py / calc.py / sheet_pdf.py).

export const DEFAULTS = {
  door_w: -14, door_h: -9.8, frame_w: -2, frame_h: -6,
  type_by_minutes: { "60": 54, "90": 64 },
  expand_qty: true,
};

const HEADER_KEYS = {
  N: "n", NO: "n", WIDTH: "w", LENGTH: "h", HEIGHT: "h",
  COLORE: "color", COLOR: "color", COLOUR: "color", "DESIGN CODE": "design",
  QTY: "qty", WALL: "wall", TIME: "minutes", EXTERA: "extra", EXTRA: "extra",
};
const NUM_RE = /^-?\d+(?:[.,]\d+)?$/;
const MIN_RE = /(\d{2,3})\s*-?\s*(?:min|mint|minute)/i;
const WALL_RE = /(\d+(?:\.\d+)?)\s*CM\s*WALL|WALL\s*[:=]?\s*(\d+(?:\.\d+)?)/i;

const num = (s) => {
  if (s == null) return null;
  s = String(s).trim().replace(",", ".");
  return NUM_RE.test(s) ? parseFloat(s) : null;
};
const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
export function toCm(v) {
  if (v == null) return null;
  if (v < 10) v *= 100;        // metres
  else if (v > 400) v /= 10;   // millimetres
  return r1(v);
}
export function fmt(v) {
  if (v == null || v === "") return "";
  v = Math.round(Number(v) * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
export const signed = (v) => (v > 0 ? "+" : "") + fmt(v);

// ---------------------------------------------------------------- words
async function pageWords(page) {
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const words = [];
  for (const it of tc.items) {
    const str = it.str || "";
    if (!str.trim()) continue;
    const [a, b, c, d, e, f] = it.transform;
    const size = Math.hypot(c, d) || it.height || 10;
    const [vx, vy] = vp.convertToViewportPoint(e, f);
    const charW = (it.width || size * 0.5 * str.length) / str.length;
    const re = /\S+/g;
    let m;
    while ((m = re.exec(str))) {
      const x0 = vx + m.index * charW;
      words.push({ text: m[0], x0, x1: x0 + m[0].length * charW, top: vy - size * 0.8, bottom: vy + size * 0.2 });
    }
  }
  return { words, height: vp.height };
}

function textLines(words) {
  const sorted = [...words].sort((p, q) => p.bottom - q.bottom);
  const lines = [];
  for (const w of sorted) {
    const ln = lines.find((l) => Math.abs(l.y - w.bottom) < 3);
    if (ln) ln.ws.push(w); else lines.push({ y: w.bottom, ws: [w] });
  }
  return lines.map((l) => l.ws.sort((p, q) => p.x0 - q.x0).map((w) => w.text).join(" ")).join("\n");
}

function headerFields(text) {
  const find = (re) => { const m = text.match(re); return m ? m[1].trim() : ""; };
  return {
    name: find(/NAME:\s*(.+?)\s+ORDER DATE:/i),
    code: find(/CODE:\s*(.+?)\s+ADDRESS:/i),
    address: find(/ADDRESS:\s*(.+?)\s+DELIVERY DATE:/i),
    order_date: find(/ORDER DATE:\s*([\d/\-.]+)/i),
    delivery_date: find(/DELIVERY DATE:\s*([\d/\-.]+)/i),
    total: find(/TOTAL:\s*(\d+)/i),
    wall_size: find(/wall size:\s*(\d+(?:\.\d+)?)/i),
  };
}

function columns(words) {
  const anchor = words.find((w) => w.text.toUpperCase() === "WIDTH");
  if (!anchor) return null;
  const line = words.filter((w) => Math.abs(w.top - anchor.top) < 4).sort((p, q) => p.x0 - q.x0);
  const cols = [];
  for (let i = 0; i < line.length; i++) {
    const t = line[i].text.toUpperCase();
    if (t === "DESIGN" && line[i + 1] && line[i + 1].text.toUpperCase() === "CODE") {
      cols.push(["design", line[i].x0, line[i + 1].x1]); i++; continue;
    }
    cols.push([HEADER_KEYS[t] || t.toLowerCase(), line[i].x0, line[i].x1]);
  }
  return { cols, top: anchor.top + 8 };
}

function assign(w, cols) {
  const xc = (w.x0 + w.x1) / 2;
  const ctr = (c) => (c[1] + c[2]) / 2;
  const hits = cols.filter((c) => c[1] - 9 <= xc && xc <= c[2] + 9);
  if (hits.length) return hits.reduce((p, q) => (Math.abs(ctr(p) - xc) <= Math.abs(ctr(q) - xc) ? p : q))[0];
  const extra = cols.filter((c) => c[0] === "extra");
  if (extra.length && xc > Math.min(...extra.map((c) => c[1])) - 40) return "extra";
  return cols.reduce((p, q) => (Math.abs(ctr(p) - xc) <= Math.abs(ctr(q) - xc) ? p : q))[0];
}

export async function readOrder(pdfjsLib, data) {
  const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
  let info = null;
  const rows = [], warnings = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const { words, height } = await pageWords(page);
    if (!words.length) continue;
    if (!info) info = headerFields(textLines(words));
    const found = columns(words);
    if (!found) continue;
    const { cols, top } = found;
    const ncol = cols.find((c) => c[0] === "n");
    if (!ncol || !cols.some((c) => c[0] === "w") || !cols.some((c) => c[0] === "h")) continue;
    const right = Math.max(...cols.map((c) => c[2])) + 110;
    const stops = words.filter((w) => ["TOTAL:", "SELLER:"].includes(w.text.toUpperCase()) && w.top > top).map((w) => w.top);
    const stop = stops.length ? Math.min(...stops) : height;
    const body = words.filter((w) => w.top >= top && w.top < stop - 2 && w.x0 < right);
    const mid = (w) => (w.top + w.bottom) / 2;
    const anchors = body.filter((w) => /^\d+$/.test(w.text) && ncol[1] - 9 <= (w.x0 + w.x1) / 2 && (w.x0 + w.x1) / 2 <= ncol[2] + 9)
      .sort((p, q) => mid(p) - mid(q));
    const groups = new Map(anchors.map((a) => [a, { y: mid(a), n: parseInt(a.text, 10), ws: [] }]));
    const headings = [];
    for (const w of body) {
      if (groups.has(w)) continue;
      let near = null;
      for (const a of anchors) if (!near || Math.abs(mid(a) - mid(w)) < Math.abs(mid(near) - mid(w))) near = a;
      if (near && Math.abs(mid(near) - mid(w)) <= 7) groups.get(near).ws.push(w);
      else headings.push(w);
    }
    const hl = new Map();
    for (const w of headings) { const k = Math.round(mid(w) / 4); if (!hl.has(k)) hl.set(k, []); hl.get(k).push(w); }
    const headingList = [...hl.values()].map((ws) => ({
      y: ws.reduce((s, w) => s + mid(w), 0) / ws.length,
      t: ws.sort((p, q) => p.x0 - q.x0).map((w) => w.text).join(" "),
    })).sort((p, q) => p.y - q.y);

    for (const a of anchors) {
      const g = groups.get(a);
      const cells = {};
      for (const w of g.ws.sort((p, q) => p.x0 - q.x0)) {
        const f = assign(w, cols);
        cells[f] = cells[f] ? cells[f] + " " + w.text : w.text;
      }
      const w_ = toCm(num(cells.w)), h_ = toCm(num(cells.h));
      if (w_ == null && h_ == null) continue;
      let heading = "";
      for (const h of headingList) if (h.y < g.y) heading = h.t;
      const extra = cells.extra || "";
      let minutes = num(cells.minutes);
      if (minutes == null) { const m = extra.match(MIN_RE) || heading.match(MIN_RE); minutes = m ? parseFloat(m[1]) : null; }
      let wall = num(cells.wall), wallSrc = "WALL column";
      if (wall == null) { const m = extra.match(WALL_RE); if (m) { wall = parseFloat(m[1] || m[2]); wallSrc = "EXTERA text"; } }
      if (wall == null && info && info.wall_size) { wall = parseFloat(info.wall_size); wallSrc = "form default"; }
      const qty = num(cells.qty);
      rows.push({ n: g.n, w: w_, h: h_, qty: qty ? Math.round(qty) : 1, wall, wall_src: wallSrc,
        minutes: minutes ? Math.round(minutes) : null, color: cells.color || "", design: cells.design || "",
        extra, group: heading, type: null });
    }
  }
  if (!info) throw new Error("NO_TEXT");
  if (!rows.length) throw new Error("NO_ROWS");
  return { info, rows, warnings: checkRows(info, rows) };
}

export function checkRows(info, rows) {
  const out = [];
  for (const r of rows) {
    if (r.w == null || r.h == null) { out.push({ n: r.n, k: "missing" }); continue; }
    if (r.w < 40 || r.w > 300 || r.h < 150 || r.h > 400) out.push({ n: r.n, k: "unusual" });
    if (r.w > r.h) out.push({ n: r.n, k: "swapped" });
    if (r.wall_src === "form default") out.push({ n: r.n, k: "wall_default" });
    if (r.minutes == null && r.type == null) out.push({ n: r.n, k: "no_minutes" });
  }
  const nums = rows.map((r) => r.n);
  if (new Set(nums).size !== nums.length) out.push({ n: null, k: "dup" });
  return out;
}

// ---------------------------------------------------------------- calc
export function calcRow(r, s) {
  r.door_w = r.w == null ? null : r1(r.w + s.door_w);
  r.door_h = r.h == null ? null : r1(r.h + s.door_h);
  r.frm_w = r.w == null ? null : r1(r.w + s.frame_w);
  r.frm_h = r.h == null ? null : r1(r.h + s.frame_h);
  r.type_out = r.type != null && r.type !== "" ? r.type
    : (r.minutes == null ? null : (s.type_by_minutes[String(r.minutes)] ?? null));
  return r;
}

export function blocks(rows, s) {
  const out = [];
  for (const r of rows) {
    calcRow(r, s);
    const q = Math.max(1, parseInt(r.qty || 1, 10));
    if (s.expand_qty && q > 1) for (let k = 0; k < q; k++) out.push({ ...r, part: `${k + 1}/${q}` });
    else out.push({ ...r, part: q > 1 ? `x${q}` : "" });
  }
  return out;
}

// ---------------------------------------------------------------- sheet PDF (A4, 2 x 10)
export async function makeSheet(PDFLib, info, bl, s, sourceName = "") {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  const BLACK = rgb(0, 0, 0), DOOR = hex("#C8DDF5"), FRM = hex("#FDEBD3"), TYPE = hex("#E6E6E6"),
    HEAD = hex("#D9D9D9"), ORGT = hex("#4D4D4D");
  const doc = await PDFDocument.create();
  const BOLD = await doc.embedFont(StandardFonts.HelveticaBold);
  const REG = await doc.embedFont(StandardFonts.Helvetica);
  doc.setTitle(`Cut sheet ${info.code || ""}`);
  const PW = 595.28, PH = 841.89, MX = 22, MT = 22, MB = 20, PER_COL = 10, PER_PAGE = 20;
  const UNITS = [8, 17, 17, 7], GAP = 2.2;
  const usable = PW - 2 * MX, unit = usable / (UNITS.reduce((a, b) => a + b) * 2 + GAP);
  const cw = UNITS.map((u) => u * unit), bw = cw.reduce((a, b) => a + b);
  const colX = [MX, MX + bw + GAP * unit];
  const headH = 22, subH = 14, chH = 22, footH = 26;
  const topY = PH - MT, tableTop = topY - headH - subH - 4 - chH;
  const bh = (tableTop - (MB + footH)) / PER_COL;
  const rh = [bh * 0.30, bh * 0.35, bh * 0.35];
  const pages = Math.max(1, Math.ceil(bl.length / PER_PAGE));
  const fit = (t, f, size, maxw) => { while (size > 6 && f.widthOfTextAtSize(t, size) > maxw) size -= 0.5; return size; };
  const centre = (pg, t, x, y, w, h, f, size, color = BLACK) => {
    t = String(t);
    pg.drawText(t, { x: x + (w - f.widthOfTextAtSize(t, size)) / 2, y: y + h / 2 - size * 0.35, size, font: f, color });
  };
  const box = (pg, x, y, w, h, fill, bw_ = 0.6) => pg.drawRectangle({ x, y, width: w, height: h, color: fill || undefined, borderColor: BLACK, borderWidth: bw_ });

  for (let p = 0; p < pages; p++) {
    const pg = doc.addPage([PW, PH]);
    let y = topY - headH;
    pg.drawText(`QUOTATION:  ${info.code || ""}`, { x: MX, y: y + 6, size: 16, font: BOLD });
    const pt = `PAGE  ${p + 1} / ${pages}`;
    pg.drawText(pt, { x: PW - MX - BOLD.widthOfTextAtSize(pt, 12), y: y + 7, size: 12, font: BOLD });
    const name = info.name || "", ns = fit(name, BOLD, 12, usable * 0.36);
    pg.drawText(name, { x: PW / 2 + 30 - BOLD.widthOfTextAtSize(name, ns) / 2, y: y + 7, size: ns, font: BOLD });
    y -= subH;
    pg.drawText(`ORDER: ${info.order_date || ""}     DELIVERY: ${info.delivery_date || ""}     ADDRESS: ${info.address || ""}     DOORS: ${bl.length}`,
      { x: MX, y: y + 3, size: 9, font: REG });
    y -= 4 + chH;
    const onPage = bl.slice(p * PER_PAGE, (p + 1) * PER_PAGE).length;
    for (const bx of onPage > PER_COL ? colX : [colX[0]]) {
      let x = bx;
      [["NO.", ""], ["W", "width"], ["H", "length"], ["OR", "TYPE"]].forEach(([t1, t2], k) => {
        box(pg, x, y, cw[k], chH, HEAD, 1.2);
        if (k === 3) {
          pg.drawText(t1, { x: x + (cw[k] - BOLD.widthOfTextAtSize(t1, 8)) / 2, y: y + chH - 9, size: 8, font: BOLD });
          pg.drawText(t2, { x: x + (cw[k] - BOLD.widthOfTextAtSize(t2, 8)) / 2, y: y + 4, size: 8, font: BOLD });
        } else {
          pg.drawText(t1, { x: x + (cw[k] - BOLD.widthOfTextAtSize(t1, 11)) / 2, y: y + (t2 ? 9 : 7), size: 11, font: BOLD });
          if (t2) pg.drawText(t2, { x: x + (cw[k] - REG.widthOfTextAtSize(t2, 6.5)) / 2, y: y + 2.5, size: 6.5, font: REG });
        }
        x += cw[k];
      });
    }
    bl.slice(p * PER_PAGE, (p + 1) * PER_PAGE).forEach((b, i) => {
      const bx = i < PER_COL ? colX[0] : colX[1];
      const btop = tableTop - (i % PER_COL) * bh, ybot = btop - bh;
      const xw = bx + cw[0], xh = xw + cw[1], xo = xh + cw[2];
      let yy = btop;
      [[b.w, b.h, null, REG, 15, ORGT], [b.door_w, b.door_h, DOOR, BOLD, 20, BLACK], [b.frm_w, b.frm_h, FRM, BOLD, 20, BLACK]]
        .forEach(([vw, vh, fill, f, fs, col], k) => {
          yy -= rh[k];
          [[xw, vw, cw[1]], [xh, vh, cw[2]]].forEach(([x, v, w]) => {
            box(pg, x, yy, w, rh[k], fill);
            centre(pg, fmt(v), x, yy, w, rh[k], f, fs, col);
          });
        });
      const half = bh / 2, wt = fmt(b.wall);
      box(pg, xo, ybot + half, cw[3], half, null);
      centre(pg, wt, xo, ybot + half, cw[3], half, BOLD, fit(wt, BOLD, 14, cw[3] - 4));
      box(pg, xo, ybot, cw[3], half, TYPE);
      centre(pg, b.type_out == null ? "?" : fmt(b.type_out), xo, ybot, cw[3], half, BOLD, 14);
      box(pg, bx, ybot, cw[0], bh, null);
      const no = String(b.n);
      if (b.part) {
        centre(pg, no, bx, ybot + 7, cw[0], bh - 7, BOLD, fit(no, BOLD, 30, cw[0] - 6));
        pg.drawText(b.part, { x: bx + (cw[0] - BOLD.widthOfTextAtSize(b.part, 8)) / 2, y: ybot + 4, size: 8, font: BOLD });
      } else centre(pg, no, bx, ybot, cw[0], bh, BOLD, fit(no, BOLD, 30, cw[0] - 6));
      pg.drawRectangle({ x: bx, y: ybot, width: bw, height: bh, borderColor: BLACK, borderWidth: 2 });
      pg.drawLine({ start: { x: xw, y: ybot }, end: { x: xw, y: btop }, thickness: 2, color: BLACK });
    });
    const fy = MB + footH - 11;
    const l1 = "TOP = ORG (original)     MIDDLE = DOOR (blue)     BOTTOM = FRM (orange)          RIGHT:  TOP = OR (wall)     BOTTOM = TYPE (grey)";
    pg.drawText(l1, { x: (PW - BOLD.widthOfTextAtSize(l1, 8)) / 2, y: fy, size: 8, font: BOLD });
    const l2 = `DOOR = W ${signed(s.door_w)} / H ${signed(s.door_h)}      FRM = W ${signed(s.frame_w)} / H ${signed(s.frame_h)}      (cm)      source: ${sourceName}`;
    pg.drawText(l2, { x: (PW - REG.widthOfTextAtSize(l2, 7.5)) / 2, y: fy - 11, size: 7.5, font: REG });
  }
  return doc.save();
}
