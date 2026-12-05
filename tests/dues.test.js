const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../dues.js");

const cust = { name: "Apollo", opening: 1000, from: "2026-04-15", open: [{ no: "D2", date: "2026-10-01", due: "2026-10-16", amount: 500, bal: 300 }, { no: "D3", date: "2026-11-25", due: "2026-12-10", amount: 300, bal: 300 }],
  rows: [{ date: "2026-04-15", doc: "R1", what: "Payment", dr: 0, cr: 1000 }, { date: "2026-10-01", doc: "D2", what: "Tax invoice", dr: 500, cr: 0 },
    { date: "2026-11-02", doc: "R2", what: "Payment", dr: 0, cr: 200 }, { date: "2026-11-25", doc: "D3", what: "Tax invoice", dr: 300, cr: 0 }] };

test("statement window: opening, running balance, closing", () => {
  const all = H.stmtWindow(cust, "", "");
  assert.deepEqual(all.rows.map(r => r.bal), [0, 500, 300, 600]); assert.equal(all.closing, 600);
  const nov = H.stmtWindow(cust, "2026-11-01", "2026-11-30");
  assert.equal(nov.opening, 500); assert.equal(nov.rows.length, 2); assert.equal(nov.debit, 300); assert.equal(nov.credit, 200); assert.equal(nov.closing, 600);
});

test("unpaid invoices by days past due", () => {
  const a = H.ageDue(cust.open, "2026-12-05");
  assert.equal(a.d60, 300); assert.equal(a.notdue, 300); assert.equal(a.d30, 0);
});

test("quotation GST summary by rate, month, status, and the extra 5%", () => {
  const q = [
    { id: "a", no: "Q1", date: "2026-12-01", status: "open", intra: true, totals: { grand: 1680 }, lines: [
      { gstRate: 5, taxable: 500, cgst: 12.5, sgst: 12.5, igst: 0 }, { gstRate: 12, taxable: 1000, cgst: 60, sgst: 60, igst: 0 }] },
    { id: "b", no: "Q2", date: "2026-12-03", status: "accepted", intra: false, totals: { grand: 1170, extraGst: 50 }, lines: [{ gstRate: 12, taxable: 1000, cgst: 0, sgst: 0, igst: 120 }] },
    { id: "c", no: "Q3", date: "2026-11-30", status: "open", lines: [{ gstRate: 12, taxable: 9999, cgst: 600, sgst: 600 }] },
  ];
  const g = H.quoteGst(q, "2026-12", "all");
  assert.equal(g.docs.length, 2);
  const r12 = g.rows.find(r => r.rate === 12 && !r.extra);
  assert.equal(r12.taxable, 2000); assert.equal(r12.cgst, 60); assert.equal(r12.igst, 120); assert.equal(r12.gst, 240); assert.equal(r12.docs, 2);
  const x5 = g.rows.find(r => r.extra); assert.equal(x5.igst, 50, "inter-state extra 5% is IGST"); assert.equal(g.rows[g.rows.length - 1], x5, "extra row last");
  assert.equal(g.total.gst, 315); assert.equal(g.total.taxable, 2500);
  assert.equal(H.quoteGst(q, "2026-12", "accepted").docs.length, 1);
});

test("D Field loads dues.js, routes the two screens and exposes the bridges", () => {
  const h = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(h.indexOf('src="dues.js') > 0 && h.indexOf('src="dues.js') < h.indexOf('src="firebase-runtime.js'));
  for (const v of ["dues", "qgst"]) { assert.ok(h.includes(`data-v="${v}"`)); assert.ok(h.includes(`view==="${v}"`)); }
  for (const b of ["__fieldDb", "__fieldView", "__fieldAdmin", "__fieldGquotes", "__fieldQStatus", "__fieldExecs"]) assert.ok(h.includes("window." + b + "="), b);
});

test("sales target: booked orders in the month (PO received or later), pipeline, % and amount to go", () => {
  const at = d => Date.parse(d + "T10:00:00Z");
  const orders = [
    { execId: "E01", stage: "po", poDate: "2026-12-02", finalAmount: 200000 },
    { execId: "E01", stage: "paid", poDate: "2026-11-28", finalAmount: 99999 },
    { execId: "E01", stage: "delivered", history: [{ stage: "po", at: at("2026-12-04") }], quoteAmount: 50000 },
    { execId: "E01", stage: "signed", quoteAmount: 70000 },
    { execId: "E01", stage: "lost", quoteAmount: 1 },
    { execId: "E02", stage: "po", poDate: "2026-12-03", finalAmount: 5 },
  ];
  const p = H.targetProgress(orders, "2026-12", "E01", 500000);
  assert.equal(p.booked, 250000); assert.equal(p.orders, 2); assert.equal(p.pct, 50); assert.equal(p.left, 250000); assert.equal(p.pipeline, 70000);
  assert.equal(H.targetProgress(orders, "2026-12", "E01", 0).pct, null);
});

test("dues: executives see only their customers once the office links them; admin sees all", () => {
  const L = [{ name: "A", exec: "E01" }, { name: "B", exec: "e02" }, { name: "C" }];
  assert.deepEqual(H.duesFor(L, "E02", false).list.map(c => c.name), ["B"]);
  assert.equal(H.duesFor(L, "ADMIN", true).list.length, 3);
  const none = H.duesFor([{ name: "A" }, { name: "B" }], "E01", false); assert.equal(none.assigned, false); assert.equal(none.list.length, 2);
});
