/* D Field – customer dues & statements (published by D Cart to catalog/ledger) and the
   monthly GST summary of quotations. Pure functions first (tests/dues.test.js), then screens. */
(function (root) {
  "use strict";
  const r2 = n => Math.round(((+n || 0) + Number.EPSILON) * 100) / 100;

  /* Statement rows between two dates from one published customer entry {opening, rows[{date,doc,what,dr,cr}]}. */
  function stmtWindow(c, from, to) {
    let opening = r2(c.opening), bal, dr = 0, cr = 0; const rows = [];
    const f = from || "0000", t = to || "9999";
    for (const e of c.rows || []) if (e.date < f) opening = r2(opening + e.dr - e.cr);
    bal = opening;
    for (const e of c.rows || []) {
      if (e.date < f || e.date > t) continue;
      bal = r2(bal + e.dr - e.cr); dr = r2(dr + e.dr); cr = r2(cr + e.cr); rows.push({ ...e, bal });
    }
    return { opening, rows, debit: dr, credit: cr, closing: bal };
  }

  /* Unpaid invoices by days past their due date. */
  function ageDue(open, asOf) {
    const b = { notdue: 0, d30: 0, d60: 0, d90: 0, d90p: 0 };
    for (const x of open || []) {
      const late = x.due ? Math.round((Date.parse(asOf) - Date.parse(x.due)) / 864e5) : 0;
      const k = late <= 0 ? "notdue" : late <= 30 ? "d30" : late <= 60 ? "d60" : late <= 90 ? "d90" : "d90p";
      b[k] = r2(b[k] + x.bal);
    }
    return b;
  }

  /* GST summary of quotations dated in `month` (YYYY-MM), by GST rate, from the saved line values.
     A "GST at 5%" added on top (opts.extra5) is a separate row. status: "all" or one status. */
  function quoteGst(list, month, status) {
    const by = {}, docs = [];
    for (const q of list || []) {
      if (!(q.date || "").startsWith(month) || (status && status !== "all" && q.status !== status)) continue;
      let tx = 0, g = 0;
      for (const l of q.lines || []) {
        const rate = +l.gstRate || 0, gst = r2((+l.cgst || 0) + (+l.sgst || 0) + (+l.igst || 0));
        const b = by[rate] = by[rate] || { rate, label: rate + "%", taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, docs: new Set() };
        b.taxable = r2(b.taxable + (+l.taxable || 0)); b.cgst = r2(b.cgst + (+l.cgst || 0)); b.sgst = r2(b.sgst + (+l.sgst || 0)); b.igst = r2(b.igst + (+l.igst || 0)); b.gst = r2(b.gst + gst); b.docs.add(q.id || q.no);
        tx += +l.taxable || 0; g += gst;
      }
      const ex = +(q.totals && q.totals.extraGst) || 0;
      if (ex) {
        const b = by.x5 = by.x5 || { rate: 5, label: "5% added on top", taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0, docs: new Set(), extra: true };
        const half = r2(ex / 2);
        if (q.intra === false) b.igst = r2(b.igst + ex); else { b.cgst = r2(b.cgst + half); b.sgst = r2(b.sgst + r2(ex - half)); }
        b.gst = r2(b.gst + ex); b.docs.add(q.id || q.no); g += ex;
      }
      docs.push({ id: q.id, no: q.no || "", date: q.date, exec: q.execName || q.exec || "", party: (q.customer && q.customer.name) || q.hospital || q.doctor || "", status: q.status || "", kind: q.type === "GQTN" || q.general ? "General" : "Quotation", taxable: r2(tx), gst: r2(g), grand: +(q.totals && q.totals.grand) || 0 });
    }
    const rows = Object.values(by).sort((a, b) => (a.extra ? 1 : 0) - (b.extra ? 1 : 0) || a.rate - b.rate).map(b => ({ ...b, docs: b.docs.size }));
    const sum = k => r2(rows.reduce((n, x) => n + x[k], 0));
    docs.sort((a, b) => (a.date || "").localeCompare(b.date || "") || a.no.localeCompare(b.no));
    return { rows, docs, total: { taxable: sum("taxable"), cgst: sum("cgst"), sgst: sum("sgst"), igst: sum("igst"), gst: sum("gst"), grand: r2(docs.reduce((n, d) => n + d.grand, 0)) } };
  }

  /* Orders booked in a month (PO received, delivered or paid) against an executive's target. */
  const BOOKED = ["po", "delivered", "paid"];
  function bookedDate(o) {
    if (o.poDate) return o.poDate;
    const h = (o.history || []).find(x => BOOKED.includes(x.stage)); if (h && h.at) return new Date(h.at).toISOString().slice(0, 10);
    return o.updated ? new Date(o.updated).toISOString().slice(0, 10) : "";
  }
  function targetProgress(orders, month, execId, target) {
    const mine = (orders || []).filter(o => !execId || o.execId === execId);
    const won = mine.filter(o => BOOKED.includes(o.stage) && bookedDate(o).startsWith(month));
    const booked = r2(won.reduce((n, o) => n + (+o.finalAmount || +o.quoteAmount || +o.estAmount || 0), 0));
    const pipe = mine.filter(o => o.stage === "quote" || o.stage === "signed");
    const pipeline = r2(pipe.reduce((n, o) => n + (+o.quoteAmount || +o.estAmount || 0), 0));
    const t = +target || 0;
    return { month, target: t, booked, orders: won.length, pipeline, pipeCount: pipe.length, pct: t ? Math.round(booked / t * 1000) / 10 : null, left: t ? r2(Math.max(0, t - booked)) : null };
  }
  /* Which customers' dues an executive sees: their own; if the office hasn't assigned anyone yet, everyone. */
  function duesFor(list, execId, isAdmin) {
    if (isAdmin || !execId) return { list: list || [], assigned: true };
    const any = (list || []).some(c => c.exec);
    return any ? { list: (list || []).filter(c => String(c.exec || "").toUpperCase() === String(execId).toUpperCase()), assigned: true } : { list: list || [], assigned: false };
  }

  const api = { stmtWindow, ageDue, quoteGst, targetProgress, bookedDate, duesFor, r2 };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  /* ---------------- screens ---------------- */
  const G = n => root[n];                         // index.html globals (classic-script functions)
  const st = { q: "", only: "all", cust: "", from: "", to: "", month: "", qs: "all", qe: "all" };
  let ledger = null, ledAt = "", ledErr = "", started = false;
  const fy = () => { const t = G("today")(); const y = +t.slice(0, 4), m = +t.slice(5, 7); return (m >= 4 ? y : y - 1) + "-04-01"; };
  const fd = s => { if (!s) return ""; const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }); };
  const money = n => G("inr2")(n);
  const balTxt = n => n > 0.5 ? money(n) + " Dr" : n < -0.5 ? money(-n) + " Cr" : money(0);
  const rer = () => { try { if (["dues", "qgst"].includes(root.__fieldView())) G("render")(); } catch (_) { } };

  function start() {
    const db = root.__fieldDb(); if (started || !db) return; started = true;
    db.doc("catalog/ledger").onSnapshot(s => { const d = s.exists ? s.data() : null; ledger = (d && d.list) || []; ledAt = (d && d.updatedAt) || ""; ledErr = d ? "" : "missing"; rer(); },
      e => { ledErr = /permission/i.test((e && (e.code || e.message)) || "") ? "denied" : "error"; ledger = []; rer(); });
  }

  function vDues() {
    start(); const esc = G("esc");
    if (st.cust) return vStatement();
    let h = `<h2>Customer dues</h2>`;
    if (!ledger) return h + `<div class="grid"><div class="skel"></div><div class="skel"></div></div>`;
    if (ledErr === "missing") return h + `<div class="notice">The dues list hasn't been sent yet. In <b>D Cart → Sell Order → Field app &amp; quotations</b>, connect with the Field admin login; dues are sent with the product list.</div>`;
    if (ledErr) return h + `<div class="notice">Couldn't load the dues (${esc(ledErr)}).</div>`;
    const scope = duesFor(ledger, root.__fieldSession(), root.__fieldAdmin()); const base = scope.list;
    if (!scope.assigned) h += `<div class="notice info">The office hasn't linked customers to executives yet, so you see every customer. (D Cart → Company data → Customers → Field executive.)</div>`;
    const q = st.q.toLowerCase();
    const list = base.filter(c => (!q || (c.name + " " + c.city).toLowerCase().includes(q)) && (st.only === "all" || (st.only === "over" ? c.overdue > 0.5 : c.balance > 0.5)));
    const tot = base.reduce((n, c) => n + Math.max(0, c.balance), 0), over = base.reduce((n, c) => n + c.overdue, 0);
    h = `<div class="stats"><div class="stat"><b>${G("inr")(tot)}</b><span>Total outstanding</span></div><div class="stat"><b style="color:#c0392b">${G("inr")(over)}</b><span>Overdue</span></div>
      <div class="stat"><b>${base.filter(c => c.overdue > 0.5).length}</b><span>Customers overdue</span></div><div class="stat"><b>${ledAt ? fd(ledAt.slice(0, 10)) : "—"}</b><span>Updated from D Cart</span></div></div>` + h;
    h += `<div class="row" style="margin-bottom:10px"><input type="search" data-dq placeholder="Search hospital / customer / city…" style="flex:1;min-width:180px" value="${esc(st.q)}"></div>
      <div class="seg" style="margin-bottom:14px">${[["all", "All"], ["due", "Has dues"], ["over", "Overdue"]].map(([k, l]) => `<button type="button" data-donly="${k}" class="${st.only === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
    if (!list.length) return h + `<div class="empty">No customers here.</div>`;
    return h + `<div class="grid">` + list.map(c => `<div class="card doc" data-dcust="${esc(c.id || c.name)}" style="cursor:pointer">
      <div class="row" style="align-items:flex-start"><div class="grow"><div class="t">${esc(c.name)}</div><div class="h">${esc(c.city || "")}${c.open.length ? ` · ${c.open.length} unpaid invoice${c.open.length > 1 ? "s" : ""}` : ""}</div></div>
      <div style="text-align:right"><b style="font-size:17px;color:var(--navy)">${balTxt(c.balance)}</b>${c.overdue > 0.5 ? `<div class="small" style="color:#c0392b;font-weight:600">Overdue ${money(c.overdue)}</div>` : ""}</div></div></div>`).join("") + `</div>`;
  }

  const findCust = () => (ledger || []).find(c => (c.id || c.name) === st.cust);
  function vStatement() {
    const esc = G("esc"), c = findCust(); const back = `<button class="btn sm" data-dback>← All customers</button>`;
    if (!c) return back + `<div class="empty">Customer not found.</div>`;
    const to = st.to || G("today")(), from = st.from || fy();
    const s = stmtWindow(c, from, to), ag = ageDue(c.open, G("today")());
    const BK = [["notdue", "Not due"], ["d30", "1–30 days"], ["d60", "31–60"], ["d90", "61–90"], ["d90p", "90+ days"]];
    return `<div class="row" style="margin-bottom:12px">${back}<span class="grow"></span><button class="btn sm" data-dpdf>⬇ PDF</button><button class="btn sm wa" data-dwa>WhatsApp</button></div>
      <h2 style="margin:0 0 2px">${esc(c.name)}</h2><div class="small muted" style="margin-bottom:12px">${esc(c.city || "")}${c.phone ? " · " + esc(c.phone) : ""}</div>
      <div class="stats"><div class="stat"><b>${balTxt(c.balance)}</b><span>Balance today</span></div><div class="stat"><b style="color:#c0392b">${money(c.overdue)}</b><span>Overdue</span></div></div>
      ${c.open.length ? `<h3 style="margin:14px 0 6px">Unpaid invoices</h3><div class="tbl"><table><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th style="text-align:right">Amount</th><th style="text-align:right">Balance</th></tr></thead><tbody>
        ${c.open.map(x => `<tr><td class="mono">${esc(x.no)}</td><td style="white-space:nowrap">${fd(x.date)}</td><td style="white-space:nowrap;${x.due < G("today")() ? "color:#c0392b;font-weight:600" : ""}">${fd(x.due)}</td><td style="text-align:right">${money(x.amount)}</td><td style="text-align:right"><b>${money(x.bal)}</b></td></tr>`).join("")}</tbody></table></div>
        <div class="row small" style="margin-top:6px;gap:14px">${BK.map(([k, l]) => `<span>${l}: <b style="${k !== "notdue" && ag[k] ? "color:#c0392b" : ""}">${ag[k] ? money(ag[k]) : "—"}</b></span>`).join("")}</div>` : ""}
      <h3 style="margin:16px 0 6px">Statement of account</h3>
      <div class="row" style="margin-bottom:8px"><label class="small">From <input type="date" data-dfrom value="${esc(from)}" min="${esc(c.from || "")}"></label><label class="small">To <input type="date" data-dto value="${esc(to)}"></label></div>
      <div class="tbl"><table><thead><tr><th>Date</th><th>Particulars</th><th style="text-align:right">Debit</th><th style="text-align:right">Credit</th><th style="text-align:right">Balance</th></tr></thead><tbody>
        <tr><td style="white-space:nowrap">${fd(from)}</td><td><i>Opening balance</i></td><td></td><td></td><td style="text-align:right">${balTxt(s.opening)}</td></tr>
        ${s.rows.map(e => `<tr><td style="white-space:nowrap">${fd(e.date)}</td><td><b>${esc(e.doc)}</b> <span class="small muted">${esc(e.what)}</span></td><td style="text-align:right">${e.dr ? money(e.dr) : ""}</td><td style="text-align:right;color:#1f9d6f">${e.cr ? money(e.cr) : ""}</td><td style="text-align:right">${balTxt(e.bal)}</td></tr>`).join("")}
        <tr style="font-weight:700;background:#f3f6f9"><td></td><td>Total / closing balance</td><td style="text-align:right">${money(s.debit)}</td><td style="text-align:right">${money(s.credit)}</td><td style="text-align:right">${balTxt(s.closing)}</td></tr></tbody></table></div>
      <p class="small muted">Statement kept from ${fd(c.from)}; older entries are in the opening balance. Payments show once DHH records them in D Cart.</p>`;
  }

  function statementPdf() {
    const c = findCust(); if (!c || !root.jspdf) return G("toast")("PDF tool didn't load. Check the internet connection.");
    const to = st.to || G("today")(), from = st.from || fy(), s = stmtWindow(c, from, to);
    const { jsPDF } = root.jspdf; const doc = new jsPDF({ unit: "mm", format: "a4" }); const n = v => (+v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const bt = v => v > 0.5 ? n(v) + " Dr" : v < -0.5 ? n(-v) + " Cr" : "0.00";
    doc.setFontSize(14); doc.setFont(undefined, "bold"); doc.text("Dr. Han Health Care Private Limited", 14, 16);
    doc.setFontSize(9); doc.setFont(undefined, "normal"); doc.text("GSTIN 33AAICD8859P1ZS · Chennai", 14, 21);
    doc.setFontSize(12); doc.setFont(undefined, "bold"); doc.text("Statement of account", 196, 16, { align: "right" });
    doc.setFontSize(9); doc.setFont(undefined, "normal"); doc.text(c.name, 196, 21, { align: "right" }); doc.text(`${fd(from)} to ${fd(to)} (amounts in Rs.)`, 196, 26, { align: "right" });
    const ra = cols => d => { if (cols.includes(d.column.index)) d.cell.styles.halign = "right"; };
    doc.autoTable({ startY: 32, didParseCell: ra([2, 3, 4]), head: [["Date", "Particulars", "Debit", "Credit", "Balance"]], styles: { fontSize: 8.5 }, headStyles: { fillColor: [11, 110, 117] },
      columnStyles: { 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" } },
      body: [[fd(from), "Opening balance", "", "", bt(s.opening)], ...s.rows.map(e => [fd(e.date), `${e.doc}  ${e.what}`, e.dr ? n(e.dr) : "", e.cr ? n(e.cr) : "", bt(e.bal)])],
      foot: [["", "Total / closing balance", n(s.debit), n(s.credit), bt(s.closing)]], footStyles: { fillColor: [225, 241, 242], textColor: 20, halign: "right" } });
    if (c.open.length) doc.autoTable({ startY: doc.lastAutoTable.finalY + 8, didParseCell: ra([3, 4]), head: [["Unpaid invoice", "Date", "Due date", "Amount", "Balance"]], styles: { fontSize: 8.5 }, headStyles: { fillColor: [80, 90, 100] },
      columnStyles: { 3: { halign: "right" }, 4: { halign: "right" } }, body: c.open.map(x => [x.no, fd(x.date), fd(x.due), n(x.amount), n(x.bal)]) });
    doc.save(`Statement_${c.name.replace(/[^\w]+/g, "_")}_${to}.pdf`);
  }
  function waText() {
    const c = findCust(); if (!c) return;
    const lines = [`Dear ${c.name},`, "", `Your outstanding with Dr. Han Health Care is ${money(c.balance)}.`, ...c.open.map(x => `• Invoice ${x.no} dated ${fd(x.date)} – ${money(x.bal)} (due ${fd(x.due)})`), "", "Kindly arrange the payment. Thank you."];
    root.open("https://wa.me/?text=" + encodeURIComponent(lines.join("\n")), "_blank", "noopener");
  }

  function vQgst() {
    const esc = G("esc"), admin = root.__fieldAdmin();
    const month = st.month || G("today")().slice(0, 7);
    let list = (G("myQuotes") ? G("myQuotes")() : []).map(q => ({ ...q }));
    if (admin) list = list.concat((root.__fieldGquotes() || []).map(q => ({ ...q, general: true })));
    if (admin && st.qe !== "all") list = list.filter(q => q.exec === st.qe);
    const g = quoteGst(list, month, st.qs);
    const [yy, mm] = month.split("-"); const label = new Date(+yy, +mm - 1, 1).toLocaleString("en-IN", { month: "long", year: "numeric" });
    const ST = root.__fieldQStatus() || {};
    let h = `<div class="stats"><div class="stat"><b>${g.docs.length}</b><span>Quotations in ${esc(label)}</span></div><div class="stat"><b>${G("inr")(g.total.taxable)}</b><span>Taxable value</span></div>
      <div class="stat"><b>${G("inr")(g.total.gst)}</b><span>GST</span></div><div class="stat"><b>${G("inr")(g.total.grand)}</b><span>Quoted value</span></div></div>
      <h2>${admin ? "Quotation GST summary" : "My quotation GST summary"}</h2>
      <div class="row" style="margin-bottom:10px"><input type="month" data-qgm value="${esc(month)}" style="max-width:180px">
        ${admin ? `<select data-qge style="max-width:230px"><option value="all">All executives</option>${(root.__fieldExecs() || []).map(e => `<option value="${esc(e.id)}" ${st.qe === e.id ? "selected" : ""}>${esc(e.id)} · ${esc(e.name)}</option>`).join("")}</select>` : ""}
        <span class="grow"></span><button class="btn sm" data-qgx>⬇ Excel</button></div>
      <div class="seg" style="margin-bottom:14px">${[["all", "All"], ...Object.entries(ST)].map(([k, l]) => `<button type="button" data-qgs="${esc(k)}" class="${st.qs === k ? "on" : ""}">${esc(l)}</button>`).join("")}</div>`;
    if (!g.rows.length) return h + `<div class="empty">No quotations in ${esc(label)}${st.qs !== "all" ? " with this status" : ""}.</div>`;
    h += `<div class="tbl"><table><thead><tr><th>GST rate</th><th style="text-align:right">Quotations</th><th style="text-align:right">Taxable value</th><th style="text-align:right">CGST</th><th style="text-align:right">SGST</th><th style="text-align:right">IGST</th><th style="text-align:right">Total GST</th></tr></thead><tbody>
      ${g.rows.map(r => `<tr><td><b>${esc(r.label)}</b></td><td style="text-align:right">${r.docs}</td><td style="text-align:right">${r.extra ? "—" : money(r.taxable)}</td><td style="text-align:right">${money(r.cgst)}</td><td style="text-align:right">${money(r.sgst)}</td><td style="text-align:right">${money(r.igst)}</td><td style="text-align:right"><b>${money(r.gst)}</b></td></tr>`).join("")}
      <tr style="font-weight:700;background:#f3f6f9"><td>Total</td><td></td><td style="text-align:right">${money(g.total.taxable)}</td><td style="text-align:right">${money(g.total.cgst)}</td><td style="text-align:right">${money(g.total.sgst)}</td><td style="text-align:right">${money(g.total.igst)}</td><td style="text-align:right">${money(g.total.gst)}</td></tr></tbody></table></div>
      <h3 style="margin:16px 0 6px">Quotations</h3><div class="tbl"><table><thead><tr><th>Date</th><th>No.</th><th>Customer</th>${admin ? "<th>Executive</th>" : ""}<th>Status</th><th style="text-align:right">Taxable</th><th style="text-align:right">GST</th><th style="text-align:right">Total</th></tr></thead><tbody>
      ${g.docs.map(d => `<tr><td style="white-space:nowrap">${fd(d.date)}</td><td class="mono">${esc(d.no)}${d.kind === "General" ? ' <span class="small muted">(general)</span>' : ""}</td><td>${esc(d.party)}</td>${admin ? `<td>${esc(d.exec)}</td>` : ""}<td>${esc(ST[d.status] || d.status)}</td><td style="text-align:right">${money(d.taxable)}</td><td style="text-align:right">${money(d.gst)}</td><td style="text-align:right">${money(d.grand)}</td></tr>`).join("")}</tbody></table></div>
      <p class="small muted">Quotations are offers, not sales: use this to see the GST in what was quoted. Filed GST comes from D Cart's tax invoices.</p>`;
    return h;
  }
  function qgstExcel() {
    if (!root.XLSX) return G("toast")("Excel tool didn't load.");
    const admin = root.__fieldAdmin(), month = st.month || G("today")().slice(0, 7);
    let list = G("myQuotes")(); if (admin) list = list.concat((root.__fieldGquotes() || []).map(q => ({ ...q, general: true })));
    if (admin && st.qe !== "all") list = list.filter(q => q.exec === st.qe);
    const g = quoteGst(list, month, st.qs); const X = root.XLSX, wb = X.utils.book_new();
    const r = g.rows.map(x => ({ "GST rate": x.label, Quotations: x.docs, "Taxable value": x.extra ? "" : x.taxable, CGST: x.cgst, SGST: x.sgst, IGST: x.igst, "Total GST": x.gst }));
    r.push({ "GST rate": "Total", Quotations: "", "Taxable value": g.total.taxable, CGST: g.total.cgst, SGST: g.total.sgst, IGST: g.total.igst, "Total GST": g.total.gst });
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(r), "By rate");
    X.utils.book_append_sheet(wb, X.utils.json_to_sheet(g.docs.map(d => ({ Date: d.date, No: d.no, Type: d.kind, Customer: d.party, Executive: d.exec, Status: d.status, Taxable: d.taxable, GST: d.gst, Total: d.grand }))), "Quotations");
    X.writeFile(wb, `Quotation_GST_${month}.xlsx`);
  }

  /* ---------- targets ---------- */
  let targets = null, tgStarted = false; const tst = { month: "", edits: {} };
  function startTargets() {
    const db = root.__fieldDb(); if (tgStarted || !db) return; tgStarted = true;
    db.doc("catalog/targets").onSnapshot(s => { targets = (s.exists && s.data().months) || {}; rer2(); }, () => { targets = {}; rer2(); });
  }
  const rer2 = () => { try { const v = root.__fieldView(); if (v === "targets" || v === "visits") G("render")(); } catch (_) { } };
  const monthLabel = m => { const [y, mm] = m.split("-"); return new Date(+y, +mm - 1, 1).toLocaleString("en-IN", { month: "long", year: "numeric" }); };
  const bar = p => `<div style="height:10px;border-radius:6px;background:#e6ecf1;overflow:hidden"><div style="height:100%;width:${Math.min(100, p || 0)}%;background:${(p || 0) >= 100 ? "#1f9d6f" : (p || 0) >= 60 ? "#0b6e75" : "#e0a100"}"></div></div>`;
  function targetCard() {
    startTargets(); if (!targets || root.__fieldAdmin()) return "";
    const me = root.__fieldSession(); const m = G("today")().slice(0, 7); const t = (targets[m] || {})[me]; if (!(+t > 0)) return "";
    const p = targetProgress(root.__fieldOrders(), m, me, t);
    const [y, mm] = m.split("-"); const daysLeft = new Date(+y, +mm, 0).getDate() - +G("today")().slice(8, 10);
    return `<div class="card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between;align-items:baseline"><b>🎯 ${esc2(monthLabel(m))} target</b><span class="small muted">${daysLeft} day${daysLeft === 1 ? "" : "s"} left</span></div>
      <div class="row" style="margin:6px 0;align-items:baseline;gap:8px"><b style="font-size:22px;color:var(--navy)">${G("inr")(p.booked)}</b><span class="small muted">of ${G("inr")(p.target)} · ${p.pct}%</span></div>${bar(p.pct)}
      <div class="small" style="margin-top:6px">${p.left > 0 ? `<b>${G("inr")(p.left)}</b> to go` : "<b style='color:#1f9d6f'>Target reached 🎉</b>"} · ${p.orders} order${p.orders === 1 ? "" : "s"} booked · ${G("inr")(p.pipeline)} in quotations (${p.pipeCount})</div></div>`;
  }
  const esc2 = v => G("esc")(v);
  function vTargets() {
    startTargets(); const esc = G("esc");
    if (!root.__fieldAdmin()) return `<div class="empty">Only the admin sets targets.</div>`;
    if (!targets) return `<div class="grid"><div class="skel"></div></div>`;
    const m = tst.month || G("today")().slice(0, 7); const cur = targets[m] || {}; const ex = root.__fieldExecs() || [];
    const rows = ex.map(e => { const t = tst.edits[e.id] != null ? tst.edits[e.id] : cur[e.id] || ""; return { e, t, p: targetProgress(root.__fieldOrders(), m, e.id, t) }; });
    const all = rows.reduce((n, r) => n + (+r.t || 0), 0), got = rows.reduce((n, r) => n + r.p.booked, 0);
    return `<div class="stats"><div class="stat"><b>${G("inr")(all)}</b><span>Team target · ${esc(monthLabel(m))}</span></div><div class="stat"><b>${G("inr")(got)}</b><span>Booked (PO received or later)</span></div><div class="stat"><b>${all ? Math.round(got / all * 100) : 0}%</b><span>Achieved</span></div></div>
      <h2>Sales targets</h2>
      <div class="row" style="margin-bottom:10px"><input type="month" data-tgm value="${esc(m)}" style="max-width:180px"><span class="grow"></span><button class="btn sm" data-tgcopy>Copy last month's targets</button><button class="btn pri" data-tgsave>Save targets</button></div>
      <div class="tbl"><table><thead><tr><th>Executive</th><th style="text-align:right">Target (₹)</th><th style="text-align:right">Booked</th><th style="min-width:160px">Progress</th><th style="text-align:right">In quotations</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td><b>${esc(r.e.name)}</b> <span class="small muted mono">${esc(r.e.id)}</span></td><td style="text-align:right"><input type="number" min="0" step="1000" data-tgv="${esc(r.e.id)}" value="${esc(r.t)}" style="width:130px;text-align:right"></td>
        <td style="text-align:right">${G("inr")(r.p.booked)}<div class="small muted">${r.p.orders} order${r.p.orders === 1 ? "" : "s"}</div></td><td>${r.p.pct == null ? '<span class="small muted">no target</span>' : bar(r.p.pct) + `<div class="small">${r.p.pct}%</div>`}</td><td style="text-align:right">${G("inr")(r.p.pipeline)}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">No executives yet.</td></tr>`}</tbody></table></div>
      <p class="small muted">Booked = orders at "Order / PO received", "Delivered" or "Payment collected", counted in the month of the PO date. Each executive sees their own target on their Visits page.</p>`;
  }
  async function saveTargets(copy) {
    const db = root.__fieldDb(); if (!db) return; const m = tst.month || G("today")().slice(0, 7);
    let next;
    if (copy) { const d = new Date(+m.slice(0, 4), +m.slice(5, 7) - 2, 1); const pm = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; next = { ...(targets[pm] || {}) }; if (!Object.keys(next).length) return G("toast")("No targets in the month before."); }
    else { next = { ...(targets[m] || {}) }; for (const [k, v] of Object.entries(tst.edits)) { if (+v > 0) next[k] = +v; else delete next[k]; } }
    try { await db.doc("catalog/targets").set({ months: { ...targets, [m]: next }, updatedAt: new Date().toISOString() }); tst.edits = {}; G("toast")("Targets saved."); }
    catch (e) { G("toast")("Couldn't save: " + (e.code || e.message)); }
  }

  if (root.document) {
    const keepFocus = sel => { G("render")(); const x = root.document.querySelector(sel); if (x) { x.focus(); try { x.setSelectionRange(x.value.length, x.value.length); } catch (_) { } } };
    let t;
    root.document.addEventListener("input", e => { const d = e.target.dataset || {}; if (d.tgv) { tst.edits[d.tgv] = e.target.value; return; } if (d.dq !== undefined) { st.q = e.target.value; clearTimeout(t); t = setTimeout(() => keepFocus("[data-dq]"), 250); } });
    root.document.addEventListener("change", e => { const d = e.target.dataset || {};
      if (d.dfrom !== undefined) { st.from = e.target.value; G("render")(); } else if (d.dto !== undefined) { st.to = e.target.value; G("render")(); }
      else if (d.tgm !== undefined) { tst.month = e.target.value; tst.edits = {}; G("render")(); }
      else if (d.qgm !== undefined) { st.month = e.target.value; G("render")(); } else if (d.qge !== undefined) { st.qe = e.target.value; G("render")(); } });
    root.document.addEventListener("click", e => { const tb = e.target.closest && e.target.closest("[data-tgsave],[data-tgcopy]"); if (tb) return saveTargets(tb.dataset.tgcopy !== undefined);
      const b = e.target.closest && e.target.closest("[data-donly],[data-dcust],[data-dback],[data-dpdf],[data-dwa],[data-qgs],[data-qgx]"); if (!b) return; const d = b.dataset;
      if (d.donly) st.only = d.donly; else if (d.dcust) { st.cust = d.dcust; st.from = st.to = ""; root.scrollTo(0, 0); } else if (d.dback !== undefined) st.cust = "";
      else if (d.dpdf !== undefined) return statementPdf(); else if (d.dwa !== undefined) return waText(); else if (d.qgx !== undefined) return qgstExcel(); else if (d.qgs) st.qs = d.qgs;
      G("render")(); });
  }
  root.HanDues = { ...api, vDues, vQgst, vTargets, targetCard, start, st };
})(typeof window !== "undefined" ? window : globalThis);
