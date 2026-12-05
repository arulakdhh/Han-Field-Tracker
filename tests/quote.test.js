"use strict";
/* Tests for the quotation maths in quote-pdf.js (GST options, separate 5%, totals). Run: npm test */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), path = require("path"), vm = require("vm");
const ctx = { window: {}, console, Math, Number, Object, Array, String, JSON, Date, Set, Map, RegExp };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "quote-pdf.js"), "utf8"), ctx);
const H = ctx.window.HanQuote;
const L = [{ qty: 2, rate: 1000, gstRate: 5 }, { qty: 1, rate: 2500, gstRate: 12 }, { qty: 4, rate: 100, gstRate: 18 }];
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.011, `expected ${b}, got ${a}`);

test("each product's own GST rate (default, and older quotations without a GST setting)", () => {
  const t = H.calcDoc(L, true, "QTN", { gstOn: true, gstMode: "line" });
  near(t.cgst + t.sgst, 100 + 300 + 72); assert.equal(t.taxable, 4900);
  assert.equal(JSON.stringify(t.byRate.map(b => b.rate)), "[5,12,18]");
  const old = H.calcDoc(L, true, "QTN", {});
  assert.equal(old.cgst + old.sgst, t.cgst + t.sgst);
});
test("all products at 5%", () => {
  const t = H.calcDoc(L, false, "QTN", { gstOn: true, gstMode: "five", gstPct: 5 });
  near(t.igst, 245); assert.equal(t.byRate.length, 1);
});
test("same typed GST % for every product (also older quotations with one %)", () => {
  near(H.calcDoc(L, false, "QTN", { gstOn: true, gstMode: "all", gstPct: 18 }).igst, 882);
  near(H.calcDoc(L, false, "QTN", { gstOn: true, gstPct: 12 }).igst, 588);
});
test("GST switched off", () => {
  const t = H.calcDoc(L, true, "QTN", { gstOn: false });
  assert.equal(t.cgst + t.sgst + t.igst, 0); assert.equal(t.grand, 4900); assert.equal(t.byRate.length, 0);
});
test("GST at 5%: a separate 5% of the taxable value on top of product GST", () => {
  const a = H.calcDoc(L, true, "QTN", { gstOn: true, gstMode: "line" }), b = H.calcDoc(L, true, "QTN", { gstOn: true, gstMode: "line", extra5: true });
  assert.equal(a.extraGst, 0); assert.equal(b.extraGst, 245); near(b.exact, a.exact + 245); assert.equal(b.grand, Math.round(b.exact));
});
test("discounts come off before GST; grand total rounds to the rupee", () => {
  const t = H.calcDoc([{ qty: 1, rate: 1000.6, gstRate: 5 }], true, "QTN", { hospOn: true, hospPct: 10, gstOn: true, gstMode: "line" });
  assert.equal(t.taxable, 900.54); near(t.cgst + t.sgst, 45.02); assert.ok(Math.abs(t.roundOff) <= 0.5);
});
