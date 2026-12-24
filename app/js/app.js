const CONFIG = {
  workspace: "tradelicensezone",
  api: "Get_IFZA_Invoices",
  publicKey: "",
  createBillApi: "create_zb_bill",
  tlzApi: "get_tlz_products",
  tlzPublicKey: "",
  searchApi: "search_tlz_invoice",
  saveApi: "save_ifza_match",
  approveApi: "approve_ifza_invoice",
  processApi: "process_ifza_invoice",
  deleteApi: "delete_ifza_invoice",
  reportApi: "generate_IFZA_Pilot_Findings_For_Week1",
  crm: "https://crm.zoho.com/crm/org682300086/tab/Accounts/",
  form: "IFZA_Invoices",
  report: "IFZA_Invoices_Report",
  field: "Invoice_Attachment"
};

/* ---- State and helpers ------------------------------------------------- */
const $ = id => document.getElementById(id);
let invoices = [], catalogue = [], filter = "all", target = null, deleteTarget = null, billQueue = [], visibleReady = [];
// let lastWarning = /details_missing/.test(text)
//       ? "Match saved, but its product details (SKU, account, category) weren’t found."
//       :  "";
const openRows = new Set(), selected = new Set(), tlzRows = new Map();
let lastWarning = "";

const esc = v => String(v ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = v => "AED " + Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const friendly = t => String(t).match(/error\W+([^"\\]+)/)?.[1] || t;
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const toDate = v => new Date(String(v).slice(0, 10) + "T00:00:00");
const nice = v => isNaN(toDate(v)) ? (v || "—") : toDate(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
// Handles Creator's "19-Dec-2026 17:32:49" and shows "19 Dec 2026 · 5:32 PM".
function when(v) {
  const m = String(v || "").match(/(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2})/);
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const idx = m ? months.indexOf(m[2].toLowerCase()) : -1;
  const d = idx >= 0 ? new Date(+m[3], idx, +m[1], +m[4], +m[5]) : new Date(v);
  if (isNaN(d)) return v || "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) +
    " · " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
}
const total = rows => rows.reduce((t, r) => t + Number(r.invoice_amount || 0), 0);

const vendorOf = r => r.vendor_name || r.jurisdiction || "Unknown vendor";
const isOpen = p => !p.tlz_product || !p.tlz_invoice_number;
const openCount = r => (r.products || []).filter(isOpen).length;
const isDup = r => invoices.filter(x => x.invoice_no === r.invoice_no && vendorOf(x) === vendorOf(r)).length > 1;
const isPushed = r => Boolean(r.books_bill_id);
const isApproved = r => Boolean(r.approved_by);
const isReady = r => !isPushed(r) && !isDup(r) && (r.products || []).length > 0 && isApproved(r);
const pickHint = r =>
  isPushed(r) ? "Bill already created"
  : isDup(r) ? "Duplicate invoice number"
  : !isApproved(r) ? "Approve the matches first"
  : openCount(r) ? "Has unmatched products. You’ll be asked to confirm."
  : "Select to create a bill";

const EXT = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 2H3.75A1.75 1.75 0 0 0 2 3.75v8.5A1.75 1.75 0 0 0 3.75 14h8.5A1.75 1.75 0 0 0 14 12.25V9.5M9 2h5v5M14 2 7 9"/></svg>`;

const between = (from, to) => invoices.filter(r => {
  const d = String(r.invoice_date || "").slice(0, 10);
  return (!from || d >= from) && (!to || d <= to);
});
const inRange = () => between($("dateFrom").value, $("dateTo").value)
  .filter(r => !$("vendor").value || vendorOf(r) === $("vendor").value);

// Monday to Friday. offset 0 = this week, 1 = last week.
function weekDates(offset) {
  const monday = new Date();
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7 - 7 * offset);
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);
  return [iso(monday), iso(friday)];
}

function rangeLabel() {
  const from = $("dateFrom").value, to = $("dateTo").value;
  return from && to ? `${nice(from)} to ${nice(to)}` : from ? `From ${nice(from)}` : to ? `Up to ${nice(to)}` : "All dates";
}

function toast(msg, type = "info") {
  const el = $("toast");
  const icon = { success: "✓", error: "!", warning: "!", info: "i" }[type];
  el.innerHTML = `<i>${icon}</i><span>${esc(msg)}</span>`;
  clearTimeout(toast.t);
  clearTimeout(toast.h);
  el.className = type;
  el.hidden = false;
  void el.offsetWidth; // restarts the animation
  el.classList.add("show");
  toast.t = setTimeout(() => {
    el.classList.remove("show");
    toast.h = setTimeout(() => el.hidden = true, 300);
  }, type === "success" || type === "info" ? 3500 : 6000);
}

const stat = {
  busy: false,
  show(state, title, text = "", o = {}) {
    $("statusIcon").className = "sicon " + state;
    $("statusIcon").textContent = state === "ok" ? "✓" : state === "fail" ? "!" : "";
    $("statusTitle").textContent = title;
    $("statusText").textContent = text;
    $("statusSteps").innerHTML = (o.steps || [])
      .map((s, i) => `<li class="${i < o.at ? "done" : i === o.at ? "active" : ""}">${s}</li>`).join("");
    $("statusMeter").hidden = o.progress == null;
    $("statusMeter").firstElementChild.style.width = (o.progress || 0) + "%";
    $("statusClose").hidden = state === "busy";
    this.busy = state === "busy";
    if (!$("statusDlg").open) $("statusDlg").showModal();
  }
};

// If anything breaks while the page starts, say what, instead of loading forever.
window.addEventListener("error", e => {
  const list = $("list");
  if (list && list.textContent.includes("Loading invoices")) {
    list.innerHTML = `<p class="empty">The page hit an error: ${esc(e.message)} (line ${e.lineno}).</p>`;
  }
});

/* ---- API helpers ------------------------------------------------------- */
function call(api_name, http_method, extra) {
  return ZOHO.CREATOR.DATA.invokeCustomApi({ api_name, workspace_name: CONFIG.workspace, http_method, ...extra });
}

// The invoices function returns dates without quotes, which is not valid JSON.
function parse(res) {
  if (typeof res === "string") {
    res = JSON.parse(res.replace(/("invoice_(?:due_)?date"\s*:\s*)(?!null)([^",}\s][^,}]*)/g, '$1"$2"'));
  }
  if (res?.error) throw new Error(res.error);
  if (res?.records) return res.records;
  if (res?.result) return parse(res.result);
  throw new Error("The response has no records.");
}

async function fetchTlzProducts(controlNo, jurisdiction = "") {
  const cfg = { api_name: CONFIG.tlzApi, workspace_name: CONFIG.workspace, http_method: "GET",
    query_params: "control_no=" + encodeURIComponent(controlNo) + "&jurisdiction=" + encodeURIComponent(jurisdiction) };
  if (CONFIG.tlzPublicKey) cfg.public_key = CONFIG.tlzPublicKey;
  return netRows(parse(await ZOHO.CREATOR.DATA.invokeCustomApi(cfg)));
}

async function searchTlzInvoice(invoiceNo) {
  const raw = await call(CONFIG.searchApi, "POST", {
    payload: {
      invoice_no: invoiceNo
    }
  });

  console.log("SEARCH API RAW RESPONSE:", raw);

  const rows = parse(raw);

  console.log("SEARCH API PARSED RESPONSE:", rows);
  console.log("SEARCH API PARSED COUNT:", rows?.length);

  if (Array.isArray(rows)) {
    rows.forEach((r, i) => {
      console.log(
        `ROW ${i + 1} FULL DATA:`,
        JSON.stringify(r, null, 2)
      );

      console.log(`ROW ${i + 1} PRODUCT:`, r.product);
      console.log(`ROW ${i + 1} INVOICE:`, r.invoice_no);
      console.log(`ROW ${i + 1} DESCRIPTION:`, r.description);
      console.log(`ROW ${i + 1} ITEM PRICE:`, r.item_price);
    });
  }

  return rows;
}


// One option per product and TLZ invoice; fully reversed entries are hidden.
function netRows(rows) {
  return rows;
}

// Returns "" when saved, otherwise the reason it failed. Empty values remove a match.
async function saveMatch(invoiceId, lineIndex, product) {
  const line = invoices.find(r => r.id === invoiceId)?.products?.[lineIndex];
  if (!line?.id) return "get_ifza_invoices isn’t returning the line ID. Update that function, then refresh.";

  try {
    const res = await call(CONFIG.saveApi, "POST", { payload: {
      invoice_id: invoiceId,
      line_id: line.id,
      product: product.product,
      tlz_invoice: product.invoice_no,
      source: product.fromSearch ? "invoice_search" : "catalogue",
      sku: product.sku || "",
      account: product.account || "",
      category: product.product_category || "",
      department: product.department || "",
      exemption: product.tax_category || ""
    } });

    const text = typeof res === "string" ? res : JSON.stringify(res);
    lastWarning = /details_missing/.test(text)
      ? "Match saved, but its product details (SKU, account, category) weren’t found."
      : "";
    return /status\W+saved/i.test(text) ? "" : friendly(text);
  } catch (e) {
    console.error(e);
    return friendly(e.message || e.description || e.responseText || JSON.stringify(e));
  }
}

// Returns "" on success, otherwise the server's message.
async function invoiceAction(api, id, done, extra = {}) {
  try {
    const res = await call(api, "POST", { payload: { invoice_id: id, ...extra } });
    const text = typeof res === "string" ? res : JSON.stringify(res);
    lastWarning = /zb_sync_failed/.test(text)
  ? "Approved, but the Zoho Books details couldn’t be updated."
  : text.match(/warning\W+(Bill created[^"\\]*)/)?.[1] || "";                                                   
    return new RegExp(`status\\W+${done}`).test(text) ? "" : friendly(text);
  } catch (e) {
    console.error(e);
    return friendly(e.message || e.description || e.responseText || JSON.stringify(e));
  }
}

async function addInvoice(file) {
  const created = await ZOHO.CREATOR.DATA.addRecords({
    form_name: CONFIG.form, payload: { data: { Company_Name: "Processing…" } } });
  const id = created?.data?.ID || created?.data?.[0]?.data?.ID;
  if (!id) throw new Error("The record wasn’t created. " + JSON.stringify(created));
  await ZOHO.CREATOR.FILE.uploadFile({ report_name: CONFIG.report, id, field_name: CONFIG.field, file });
  return id;
}

async function generateReport(from, to) {
  let body = await call(CONFIG.reportApi, "POST", { payload: { week_monday_text: from, week_friday_text: to } });
  if (typeof body === "string") body = JSON.parse(body);
  if (body?.result != null) body = typeof body.result === "string" ? JSON.parse(body.result) : body.result;
  if (body?.status !== "success") throw new Error(body?.message || "The report could not be generated.");
  return body;
}

// Return the ids that Zoho Books accepted. Nothing is sent until this is wired in.
let billErrors = [], billWarnings = [];

async function pushBills(ids) {
  const created = [];
  billErrors = [];
  billWarnings = [];

  for (const [n, id] of ids.entries()) {
    const inv = invoices.find(r => r.id === id);
    stat.show("busy", ids.length === 1 ? "Creating bill…" : "Creating bills…",
      `${n + 1} of ${ids.length}: ${inv.company_name}\n${inv.invoice_no}`,
      { progress: Math.round(((n + 0.5) / ids.length) * 100) });

    const error = await invoiceAction(CONFIG.createBillApi, id, "created");
    if (error) billErrors.push(`${inv.invoice_no}: ${error}`);
    else {
      created.push(id);
      if (lastWarning) billWarnings.push(`${inv.invoice_no}: ${lastWarning}`);
    }
  }
  return created;
}

function fillVendors() {
  const names = [...new Set(invoices.map(vendorOf))].sort((a, b) => a.localeCompare(b));
  const current = $("vendor").value;
  $("vendor").innerHTML = `<option value="">All vendors</option>` + names.map(n => `<option>${esc(n)}</option>`).join("");
  $("vendor").value = names.includes(current) ? current : "";
}

async function load() {
  try {
    const cfg = { api_name: CONFIG.api, workspace_name: CONFIG.workspace, http_method: "GET" };
    if (CONFIG.publicKey) cfg.public_key = CONFIG.publicKey;
    invoices = parse(await ZOHO.CREATOR.DATA.invokeCustomApi(cfg));
    invoices.sort((a, b) => String(b.invoice_date).localeCompare(String(a.invoice_date)));
    fillVendors();
    render();
  } catch (e) {
    console.error(e);
    $("list").innerHTML = `<p class="empty">Couldn’t load invoices. ${esc(e.message || e.description || JSON.stringify(e))} Refresh to try again.</p>`;
  }
}

/* ---- Checks ------------------------------------------------------------ */
async function ensureTlz(r) {
  const key = r.account_control_no;
  if (!key || tlzRows.has(key)) return;
  try { tlzRows.set(key, await fetchTlzProducts(key, r.jurisdiction)); } catch (e) { console.error(e); }
}

// Billed (all lines sharing a TLZ row) minus accrued. Null when it can't be checked.

// Billed (all lines sharing a TLZ row) minus accrued. Null when it can't be checked.
function amountCheck(r, p) {
  if (p.match_source === "invoice_search") return null;
  // Skip variance checks for products matched through TLZ Invoice Search.
  if (p.match_source === "invoice_search") return null;

  const rows = tlzRows.get(r.account_control_no);
  if (!rows || isOpen(p) || p.tlz_product.includes("Letters & NOC")) return null;

  const row = rows.find(x => x.product === p.tlz_product && x.invoice_no === p.tlz_invoice_number);
  if (!row) return { bad: true, text: "Not found in this account’s TLZ rows" };

  const billed = r.products
    .filter(x => x.tlz_product === p.tlz_product && x.tlz_invoice_number === p.tlz_invoice_number)
    .reduce((t, x) => t + Number(x.amount || 0), 0);
  const accrued = Math.abs(Number(String(row.accrued_cost).replace(/,/g, "")));
  const diff = billed - accrued;

  return Math.abs(diff) < 0.01
    ? { text: `Reconciled: IFZA billed ${money(billed)} matches TLZ net accrued ${money(accrued)}.` }
    : { bad: true, text: `Variance: IFZA billed ${money(billed)} vs TLZ net accrued ${money(accrued)} (${money(Math.abs(diff))} ${diff > 0 ? "over" : "under"}).` };
}


function notes(r, p) {
  const check = amountCheck(r, p);

  return (check
    ? `<small class="${check.bad ? "warn" : ""}">${check.bad ? "⚠" : "✓"} ${esc(check.text)}</small>`
    : "") +
    (p.matched_by
      ? `<small>Changed by ${esc(p.matched_by)} · ${esc(when(p.matched_on))}</small>`
      : "");
}

async function exportExceptions() {
  const rows = inRange();
  const out = [["Company", "Vendor invoice", "Line", "Amount", "Issue"]];

  try {
    stat.show("busy", "Preparing export", "Comparing invoices with TLZ accruals. Please wait.", { progress: 0 });

    for (const [n, r] of rows.entries()) {
      await ensureTlz(r);
      stat.show("busy", "Preparing export", `Checking invoice ${n + 1} of ${rows.length}`,
        { progress: Math.round(((n + 1) / rows.length) * 100) });

      if (isDup(r)) out.push([r.company_name, r.invoice_no, "", r.invoice_amount, "Duplicate invoice number"]);
      (r.products || []).forEach(p => {
        const check = amountCheck(r, p);
        const issue = [isOpen(p) && "Needs matching", check?.bad && check.text].filter(Boolean).join("; ");
        if (issue) out.push([r.company_name, r.invoice_no, p.item_description, p.amount, issue]);
      });
    }

    if (out.length === 1) { stat.show("ok", "Nothing to export", "No exceptions were found for this selection."); return; }

    const cell = v => `"${String(v ?? "").replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["\ufeff" + out.map(row => row.map(cell).join(",")).join("\n")], { type: "text/csv" }));
    link.download = "ifza-exceptions.csv";
    link.click();
    stat.show("ok", "Export ready", `${out.length - 1} exceptions were saved to ifza-exceptions.csv.`);
  } catch (e) {
    console.error(e);
    stat.show("fail", "Export failed", e.message || "Please try again.");
  }
}

/* ---- Bills ------------------------------------------------------------- */
async function openBills(key) {
  const rows = key === "selected" ? invoices.filter(r => selected.has(r.id)) : invoices.filter(r => r.id === key);

  billQueue = rows.filter(isReady);
  for (const r of billQueue) await ensureTlz(r)
  const skipped = rows.filter(r => !isPushed(r) && !isReady(r)).length;
  const gaps = billQueue.filter(r => openCount(r));
  const gapLines = gaps.reduce((t, r) => t + openCount(r), 0);
  const doubtful = billQueue.filter(r => r.products.some(p => amountCheck(r, p)?.bad)).length;
  const scope = key === "selected" ? `Date range: ${rangeLabel()}` : `Invoice date: ${nice(rows[0]?.invoice_date)}`;
  const n = billQueue.length;

  $("billSummary").innerHTML = `
    <p class="context">${esc(scope)}</p>
    <ul class="billlist">${billQueue.map(r => `
      <li>
        <span>${esc(r.company_name)}<small>${esc(r.invoice_no)}${openCount(r) ? ` · <b class="gap">${openCount(r)} unmatched</b>` : ""}</small></span>
        <b>${money(r.invoice_amount)}</b>
      </li>`).join("")}</ul>
    <p><b>${n} ${n === 1 ? "bill" : "bills"}</b> · <b>${money(total(billQueue))}</b></p>
    ${skipped ? `<p class="context">${skipped} invoice(s) excluded because they aren’t approved, are duplicates or already have a bill.</p>` : ""}
    ${doubtful ? `<p class="warn">${doubtful} invoice(s) have reconciliation warnings. Review them before creating bills.</p>` : ""}
    ${gaps.length ? `
      <div class="gapbox">
        <b>Some products aren’t matched yet</b>
        <p>${gapLines} product line(s) on ${gaps.length} invoice(s) have no TLZ match. The bills will still be created, but those lines won’t be reconciled against TLZ accruals. Do you want to proceed?</p>
        <label class="ack"><input type="checkbox" id="ackGaps"> I understand and want to create these bills anyway</label>
      </div>` : ""}`;

  $("confirmBill").textContent = `Create ${n} ${n === 1 ? "bill" : "bills"}${gaps.length ? " anyway" : ""}`;
  $("confirmBill").disabled = n === 0 || gaps.length > 0;
  $("billDlg").showModal();
}

/* ---- Rendering --------------------------------------------------------- */
function render() {
  $("dateTo").min = $("dateFrom").value;
  $("dateFrom").max = $("dateTo").value;

  const inScope = inRange();
  const sum = key => inScope.reduce((t, r) => t + Number(r[key] || 0), 0);

  $("stats").innerHTML =
    `<div>Invoices<b>${inScope.length}</b></div>` +
    `<div>Invoiced<b>${money(sum("invoice_amount"))}</b></div>` +
    `<div>Balance due<b>${money(sum("balance"))}</b></div>` +
    `<div>Lines to match<b>${inScope.reduce((t, r) => t + openCount(r), 0)}</b></div>`;

  $("tabs").innerHTML = [["all", "All"], ["open", "Needs matching"], ["done", "Matched"]]
    .map(([key, label]) => `<button class="btn" data-filter="${key}" aria-pressed="${filter === key}">${label}</button>`).join("");

  const query = $("search").value.trim().toLowerCase();
  const rows = inScope.filter(r =>
    (filter === "all" || (filter === "open") === (openCount(r) > 0)) &&
    (!query || `${r.company_name || ""} ${r.invoice_no || ""}`.toLowerCase().includes(query)));

  const ready = rows.filter(isReady);
  visibleReady = ready;
  for (const id of [...selected]) if (!ready.some(r => r.id === id)) selected.delete(id);
  const allPicked = ready.length > 0 && ready.every(r => selected.has(r.id));

  $("pushbar").innerHTML = `
    <label class="selall">
      <input type="checkbox" id="selectAll" ${allPicked ? "checked" : ""} ${ready.length ? "" : "disabled"}>
      Select all showing
    </label>
    <span>${selected.size
      ? `<b>${selected.size} selected</b> · ${money(total(invoices.filter(r => selected.has(r.id))))}`
      : ""}</span>
    <button class="btn" data-act="export" hidden>Export exceptions</button>
    <button class="btn primary" data-push="selected" ${selected.size ? "" : "disabled"}>
      ${selected.size ? `Create ${selected.size} ${selected.size === 1 ? "bill" : "bills"}` : "Create bills"}
    </button>`;
  $("selectAll").indeterminate = !allPicked && selected.size > 0;

  $("list").innerHTML = rows.map(r => {
    const unmatched = openCount(r);
    const status =
      (isPushed(r) ? "Billed" : isApproved(r) ? "Approved" : unmatched ? `${unmatched} Unmatched` : "To approve") +
      (isDup(r) ? " · Duplicate invoice" : "");

    const approved = r.approved_by
      ? `${esc(when(r.approved_on))}<small>by ${esc(r.approved_by)}</small>`
      : "Not approved yet";

    const facts = [
      ["Vendor", esc(vendorOf(r)) + (r.supplier_trn ? " · TRN " + esc(r.supplier_trn) : "")],
      ["Invoice date", esc(nice(r.invoice_date))],
      ["Due date", esc(nice(r.invoice_due_date))],
      ["Matches approved", approved],
      ["Invoice amount", esc(money(r.invoice_amount))],
      ["Balance", esc(money(r.balance))]
    ].map(([key, html]) => `<div><dt>${key}</dt><dd>${html}</dd></div>`).join("");

    const lineSum = key => money((r.products || []).reduce((t, p) => t + Number(p[key] || 0), 0));
    const cannotApprove = !isApproved(r) && unmatched > 0;

    return `<details data-id="${esc(r.id)}" ${openRows.has(r.id) ? "open" : ""}>
      <summary>
        <input type="checkbox" class="pick" data-sel="${esc(r.id)}"
          ${selected.has(r.id) ? "checked" : ""} ${isReady(r) ? "" : "disabled"}
          title="${esc(pickHint(r))}" aria-label="Select ${esc(r.invoice_no)} to create a bill">
        <span class="summary-main">
          <span class="summary-title">
            <b>${esc(r.company_name)}</b>
            ${r.account_id ? `<a class="summary-link" href="${esc(CONFIG.crm + encodeURIComponent(r.account_id))}"
              target="_blank" rel="noopener" aria-label="Open ${esc(r.account_name || r.company_name)} in Zoho CRM"
              title="Open account in Zoho CRM">${EXT}</a>` : ""}
          </span>
          <small>${esc(r.invoice_no)}
            ${r.invoice_attachment_url ? `<a class="summary-link" href="${esc(r.invoice_attachment_url)}"
              target="_blank" rel="noopener" aria-label="Open invoice attachment for ${esc(r.invoice_no)}"
              title="Open invoice attachment">${EXT}</a>` : ""}
          </small>
        </span>
        <span class="opt">${nice(r.invoice_date)}<small>Invoice date</small></span>
        <span class="opt num">${money(r.invoice_amount)}<small>Amount</small></span>
        <span class="opt num">${money(r.balance)}<small>Balance</small></span>
        <span class="pill ${isApproved(r) ? "ok" : unmatched ? "open" : ""}">${status}</span>
      </summary>

      <dl class="info">${facts}</dl>

      <div class="pairs">
        <div class="pair head"><span>IFZA billed</span><span></span><span>TLZ match</span></div>

        ${(r.products || []).map((p, i) => `
          <div class="pair ${isOpen(p) ? "open" : ""}">
            <div class="side">
              <div class="title"><b>${esc(p.item_description)}</b><b class="num">${money(p.amount)}</b></div>
              ${p.applicant_name ? `<p>${esc(p.applicant_name)}</p>` : ""}
              <small>Qty ${esc(p.qty)}, rate ${money(p.rate)}, taxable ${money(p.taxable_amount)}, tax ${money(p.tax_amount)}</small>
            </div>
            <div class="joint" title="${isOpen(p) ? "Needs matching" : "Matched"}"><i>${isOpen(p) ? "?" : "✓"}</i></div>
            <div class="side tlzside">
              <div>
                <b>${esc(p.tlz_product || "No TLZ product yet")}</b>
                <small>${p.tlz_invoice_number ? "TLZ invoice " + esc(p.tlz_invoice_number) : "No TLZ invoice"}</small>
                ${notes(r, p)}
              </div>
              ${isPushed(r)
                ? `<span class="locked" title="A bill was created in Zoho Books, so this match is final">In Zoho Books</span>`
                : `<button class="btn ${isOpen(p) ? "primary" : ""}" data-line="${i}">${isOpen(p) ? "Match" : "Change"}</button>`}
            </div>
          </div>`).join("")}

        <div class="foot">
          <span>Taxable <b>${lineSum("taxable_amount")}</b> &nbsp; Tax <b>${lineSum("tax_amount")}</b> &nbsp; Total <b>${lineSum("amount")}</b></span>
          ${isPushed(r) ? "" : `
            <button class="btn" data-del="${esc(r.id)}">Delete invoice</button>
            <button class="btn" data-approve="${esc(r.id)}" ${cannotApprove ? "disabled" : ""}
              title="${cannotApprove ? "Match every product first" : ""}">
              ${isApproved(r) ? "Revoke approval" : unmatched ? `Match ${unmatched} more to approve` : "Approve matches"}
            </button>`}
          <button class="btn primary" data-push="${esc(r.id)}" ${isReady(r) ? "" : "disabled"} title="${esc(pickHint(r))}">
            ${isPushed(r) ? "Created in Zoho Books" : isApproved(r) ? "Create bill" : "Approve to create bill"}
          </button>
        </div>
      </div>
    </details>`;
  }).join("") || `<p class="empty">No invoices match. Change the dates, search or filter.</p>`;
}



function renderOptions() {
  const query = $("productSearch").value.trim().toLowerCase();

  // Keep the existing search filter for account-specific products.
  const accountProducts = catalogue.filter(c =>
    !c.fromSearch &&
    `${c.product} ${c.invoice_no} ${c.description || ""}`.toLowerCase().includes(query)
  );

  // Display all invoice-search results, including records without product names.
  const invoiceProducts = catalogue.filter(c => c.fromSearch);

  const gap = c =>
    Math.abs(new Date(c.date) - toDate(target.invoice.invoice_date)) || 0;

  accountProducts.sort((a, b) => gap(a) - gap(b));

  const accountHtml = accountProducts.map(c =>
    `<button class="btn option" data-pick="${catalogue.indexOf(c)}">
      ${esc(c.product)}
      <small>${esc(c.invoice_no || "No invoice number")}, ${esc(c.date)}, accrued ${money(Math.abs(Number(String(c.accrued_cost).replace(/,/g, ""))))}</small>
    </button>`
  ).join("");

  const invoiceHtml = invoiceProducts.map(c =>
    `<button class="btn option" data-pick="${catalogue.indexOf(c)}">
      ${esc(c.product || c.description || "Unnamed product")}
      <small>Invoice: ${esc(c.invoice_no || "—")}</small>
      <small>${esc(c.description || "No description")}</small>
    </button>`
  ).join("");

  $("options").innerHTML =
    (accountHtml || `<p class="empty">No account-specific products found.</p>`) +
    (invoiceHtml
      ? `<div class="invoice-results">
          <p class="muted-note">Invoice search results</p>
          ${invoiceHtml}
        </div>`
      : "");
}



/* ---- Report ------------------------------------------------------------ */
function summarizeReport() {
  const from = $("reportFrom").value, to = $("reportTo").value;
  if (!from || !to || from > to) {
    $("reportSummary").textContent = "Choose a start date on or before the end date.";
    $("confirmReport").disabled = true;
    return;
  }
  $("confirmReport").disabled = false;
  const rows = between(from, to);
  const open = rows.reduce((t, r) => t + openCount(r), 0);
  $("reportSummary").textContent = `${rows.length} invoices, ${money(total(rows))}. ` +
    (open ? `${open} lines are still unmatched and will be blank in the report.` : "All lines are matched.");
}

function openReport() {
  const [monday, friday] = weekDates(0);
  $("reportFrom").value = $("dateFrom").value || monday;
  $("reportTo").value = $("dateTo").value || friday;
  summarizeReport();
  $("reportDlg").showModal();
}

/* ---- Events ------------------------------------------------------------ */
function applyPeriod() {
  const value = $("period").value;
  $("customRange").hidden = value !== "custom";

  if (value === "all") {
    $("dateFrom").value = "";
    $("dateTo").value = "";
  } else if (value === "this" || value === "last") {
    [$("dateFrom").value, $("dateTo").value] = weekDates(value === "this" ? 0 : 1);
  } else if (value === "30") {
    const to = new Date(), from = new Date();
    from.setDate(to.getDate() - 29);
    $("dateFrom").value = iso(from);
    $("dateTo").value = iso(to);
  }
  render();
}

// Adds the "search by TLZ invoice number" box to the match panel if the page doesn't have it yet.
if (!$("lookupInput")) {
  $("options").insertAdjacentHTML("afterend", `
    <div class="lookup">
      <p><b>Can’t find it?</b> Search by TLZ invoice number.</p>
      <div class="lookup-row">
        <input id="lookupInput" type="search" placeholder="e.g. INV-022347" aria-label="TLZ invoice number">
        <button class="btn primary" id="lookupBtn" type="button">Search</button>
      </div>
      <p id="lookupResults" class="muted-note" role="status"></p>
    </div>`);
}

if (!$("vendor")) {
  $("period").closest("label").insertAdjacentHTML("afterend",
    `<label class="field" for="vendor">Vendor <select id="vendor"><option value="">All vendors</option></select></label>`);
}
$("vendor").onchange = render;
$("invoiceFile").multiple = true;
$("uploadDlg").querySelector("p").textContent =
  "Upload one or more invoices (up to 10 at a time). The system reads each one and adds it to the list.";
$("statusText").style.whiteSpace = "pre-line";

$("statusClose").onclick = () => $("statusDlg").close();
$("statusDlg").oncancel = e => { if (stat.busy) e.preventDefault(); };
$("period").onchange = applyPeriod;
$("dateFrom").onchange = render;
$("dateTo").onchange = render;
$("search").oninput = render;
$("productSearch").oninput = renderOptions;
$("reportBtn").onclick = openReport;
$("reportFrom").onchange = summarizeReport;
$("reportTo").onchange = summarizeReport;

$("lookupBtn").onclick = async () => {
  const no = $("lookupInput").value.trim();
  const out = $("lookupResults");

  if (!no) {
    out.textContent = "Enter an invoice number first.";
    return;
  }

  $("lookupBtn").disabled = true;
  out.textContent = "Searching…";

  try {
    const rows = await searchTlzInvoice(no);

    console.log("1. TOTAL RETURNED:", rows.length);

    rows.forEach((r, i) => {
      console.log(`2. CHECKING ROW ${i + 1}:`, r);

      if (!r.product) {
        console.log(`SKIPPED ROW ${i + 1}: Missing product`);
      }

      if (!r.invoice_no) {
        console.log(`SKIPPED ROW ${i + 1}: Missing invoice number`);
      }

      if (!r.product || !r.invoice_no) {
        console.log(`ROW ${i + 1} FIELD VALUES:`, {
          product: r.product,
          invoice_no: r.invoice_no,
          description: r.description,
          item_price: r.item_price
        });
      }
    });

    const validRows = rows.filter(r => r.product || r.description);

    console.log("3. TOTAL VALID PRODUCTS:", validRows.length);

    const added = validRows.map(r => ({
      ...r,
      product: r.product,
      invoice_no: r.invoice_no || no,
      description: r.description || "",
      item_price: r.item_price || 0,
      fromSearch: true
    }));

    console.log("4. NEW ROWS TO ADD:", added);

    catalogue = catalogue.filter(c => !c.fromSearch);
    catalogue.push(...added);

    console.log(
      "5. TOTAL INVOICE SEARCH PRODUCTS IN CATALOGUE:",
      catalogue.filter(c => c.fromSearch).length
    );

    renderOptions();

    console.log(
      "6. RENDERED INVOICE PRODUCTS:",
      document.querySelectorAll("#options .invoice-results .option").length
    );

    out.textContent = `${added.length} product(s) added from ${no}.`;

  } catch (e) {
    console.error("INVOICE SEARCH ERROR:", e);

    const msg = String(
      e.message || e.description || e.responseText || ""
    );

    out.textContent = /exist|draft|disabled/i.test(msg)
      ? "Invoice search isn’t available yet."
      : "Search failed. " + friendly(msg || "Please try again.");
  }

  $("lookupBtn").disabled = false;
};

$("lookupInput").onkeydown = e => { if (e.key === "Enter") $("lookupBtn").click(); };

$("confirmBill").onclick = async () => {
  const queue = [...billQueue];
  $("confirmBill").disabled = true;
  $("billDlg").close();

  const created = await pushBills(queue.map(r => r.id));
  queue.filter(r => created.includes(r.id)).forEach(r => {
    r.books_bill_id = r.books_bill_id || "created";
    selected.delete(r.id);
  });
  render();

  const problems = [...billErrors, ...billWarnings];
  if (!problems.length) {
    $("statusDlg").close();
    stat.busy = false;
    toast(created.length === 1 ? "Bill created in Zoho Books" : `${created.length} bills created in Zoho Books`, "success");
    return;
  }

  stat.show("fail",
    billErrors.length ? `${created.length} of ${queue.length} bills created` : "Bills created with warnings",
    problems.join("\n"));
};

$("confirmReport").onclick = async () => {
  const from = $("reportFrom").value, to = $("reportTo").value;
  if (!from || !to || from > to) return;

  const button = $("confirmReport");
  button.disabled = true;
  button.textContent = "Generating report...";

  try {
    await generateReport(from, to);
    $("reportDlg").close();
    toast("Report generated and emailed");
  } catch (e) {
    console.error(e);
    $("reportSummary").textContent = `Report generation failed: ${e.message || "Please try again."}`;
  } finally {
    button.disabled = false;
    button.textContent = "Generate report";
  }
};

$("addInvoiceBtn").onclick = () => {
  $("invoiceFile").value = "";
  $("uploadStatus").textContent = "";
  $("confirmUpload").disabled = false;
  $("uploadDlg").showModal();
};

const MAX_BATCH = 10;

$("confirmUpload").onclick = async () => {
  const files = [...$("invoiceFile").files];
  const msg = $("uploadStatus");
  if (!files.length) { msg.textContent = "Choose at least one invoice file first."; return; }
  if (files.length > MAX_BATCH) { msg.textContent = `Choose up to ${MAX_BATCH} files at a time.`; return; }
  const tooBig = files.find(f => f.size > 50 * 1024 * 1024);
  if (tooBig) { msg.textContent = `${tooBig.name} is over 50 MB.`; return; }

  $("uploadDlg").close();
  const added = [], failed = [];

  for (const [n, file] of files.entries()) {
    const label = `Invoice ${n + 1} of ${files.length}: ${file.name}`;
    const progress = Math.round((n / files.length) * 100);

    stat.show("busy", "Adding invoices", `${label}\nUploading…`, { progress });
    let id;
    try {
      id = await addInvoice(file);
    } catch (e) {
      console.error(e);
      failed.push(`${file.name}: the upload failed`);
      continue;
    }

    stat.show("busy", "Adding invoices", `${label}\nReading the invoice (up to a minute)…`, { progress });
    const error = await invoiceAction(CONFIG.processApi, id, "processed");
    if (error) failed.push(`${file.name}: uploaded, but not fully read`);
    else added.push(file.name);
  }

  stat.show("busy", "Adding invoices", "Updating the list…", { progress: 100 });
  await load();

  const summary = `${added.length} of ${files.length} added.` +
    (failed.length ? `\n\nNeeds attention:\n${failed.join("\n")}\nOpen these in the list, or delete them and upload again.` : "");
  stat.show(failed.length ? "fail" : "ok",
    failed.length ? "Some invoices need attention" : files.length === 1 ? "Invoice added" : "All invoices added", summary);
};

$("confirmDelete").onclick = async () => {
  const inv = deleteTarget;
  $("deleteDlg").close();
  stat.show("busy", "Deleting invoice", `Removing ${inv.invoice_no}…`);

  const error = await invoiceAction(CONFIG.deleteApi, inv.id, "deleted");
  if (error) { stat.show("fail", "Couldn’t delete the invoice", error); return; }

  invoices = invoices.filter(r => r.id !== inv.id);
  openRows.delete(inv.id);
  selected.delete(inv.id);
  render();
  stat.show("ok", "Invoice deleted", `${inv.invoice_no} for ${inv.company_name} was removed.`);
};

document.addEventListener("change", e => {
  const box = e.target;

  if (box.id === "selectAll") {
    visibleReady.forEach(r => box.checked ? selected.add(r.id) : selected.delete(r.id));
    render();
    $("selectAll")?.focus();
  } else if (box.dataset.sel) {
    const id = box.dataset.sel;
    box.checked ? selected.add(id) : selected.delete(id);
    render();
    document.querySelector(`[data-sel="${CSS.escape(id)}"]`)?.focus();
  } else if (box.id === "ackGaps") {
    $("confirmBill").disabled = !box.checked;
  }
});

document.addEventListener("click", async e => {
  if (e.target.closest("a, input")) return;

  const t = e.target.closest("button, summary");
  if (!t) return;

  if (t.hasAttribute("data-close")) return t.closest("dialog").close();

  if (t.tagName === "SUMMARY") {
    const row = t.parentElement;
    row.open ? openRows.delete(row.dataset.id) : openRows.add(row.dataset.id);
    const opened = invoices.find(r => r.id === row.dataset.id);
    if (openRows.has(opened.id) && !tlzRows.has(opened.account_control_no)) ensureTlz(opened).then(render);
  } else if (t.dataset.filter) {
    filter = t.dataset.filter;
    render();
  } else if (t.dataset.act === "export") {
    await exportExceptions();
  } else if (t.dataset.del !== undefined) {
    deleteTarget = invoices.find(r => r.id === t.dataset.del);
    if (!deleteTarget || isPushed(deleteTarget)) return;
    $("deleteText").textContent =
      `Delete ${deleteTarget.invoice_no} for ${deleteTarget.company_name} (${money(deleteTarget.invoice_amount)}, ${(deleteTarget.products || []).length} lines)? This can’t be undone.`;
    $("deleteDlg").showModal();
  } else if (t.dataset.approve !== undefined) {
    const inv = invoices.find(r => r.id === t.dataset.approve);
    const revoke = isApproved(inv);
    if (!revoke && openCount(inv)) {
      toast(`${openCount(inv)} product(s) still need a match before this invoice can be approved.`);
      return;
    }
    t.disabled = true;

    const error = await invoiceAction(CONFIG.approveApi, inv.id, revoke ? "revoked" : "approved",
      { approve: revoke ? "no" : "yes" });

    if (error) {
      t.disabled = false;
      stat.show("fail", "Couldn’t update the approval", error);
      return;
    }
    await load();
    toast(revoke ? "Approval removed" : lastWarning || "Matches approved", lastWarning ? "warning" : "success");
  } else if (t.dataset.push !== undefined) {
    openBills(t.dataset.push);
  } else if (t.dataset.line !== undefined) {
    const invoice = invoices.find(r => r.id === t.closest("details").dataset.id);
    if (isPushed(invoice)) {
      toast("This invoice already has a bill, so its matches are locked.");
      return;
    }
    target = { invoice, index: Number(t.dataset.line) };

    const p = invoice.products[target.index];
    $("matchLine").innerHTML =
      `<strong class="match-company">${esc(invoice.company_name)}</strong>` +
      `<span class="match-product">: ${esc(p.item_description)}, ${money(p.amount)}</span>`;

    $("removeMatch").hidden = isOpen(p);
    $("removeMatch").disabled = false;
    $("removeMatch").textContent = "Remove match";
    $("productSearch").value = "";
    $("lookupInput").value = "";
    $("lookupResults").textContent = "";
    catalogue = [];
    $("options").innerHTML = `<p class="empty">Loading this account’s products…</p>`;
    $("matchDlg").showModal();

    const asked = target;
    try {
      const rows = invoice.account_control_no ? await fetchTlzProducts(invoice.account_control_no, invoice.jurisdiction) : [];
      if (asked !== target) return;
      catalogue = rows;
      renderOptions();
    } catch (err) {
      console.error(err);
      $("options").innerHTML = `<p class="empty">Couldn’t load TLZ products from ${CONFIG.tlzApi}.<br>${esc(err.message || err.description || err.responseText || JSON.stringify(err))}</p>`;
    }
  } else if (t.id === "removeMatch") {
    const { invoice, index } = target;
    const line = invoice.products[index];

    t.disabled = true;
    t.textContent = "Removing match...";

    const error = await saveMatch(invoice.id, index, { product: "", invoice_no: "" });
    if (error) {
      t.disabled = false;
      t.textContent = "Remove match";
      $("options").innerHTML = `<p class="empty">Couldn’t remove the match. ${esc(error)}</p>`;
      return;
    }

    Object.assign(line, { tlz_product: "", tlz_invoice_number: "" });
    delete line.matched_by;
    delete line.matched_on;
    invoice.approved_by = "";
    invoice.approved_on = "";

    $("matchDlg").close();
    render();
    toast("Match removed", "success");
  } else if (t.dataset.pick !== undefined) {
    const c = catalogue[t.dataset.pick];
    const { invoice, index } = target;

    $("options").innerHTML = `<p class="empty">Saving…</p>`;

    const error = await saveMatch(invoice.id, index, c);
    if (error) {
      $("options").innerHTML = `<p class="empty">Not saved. ${esc(error)}</p>`;
      return;
    }

    Object.assign(invoice.products[index], {
      tlz_product: c.product,
      tlz_invoice_number: c.invoice_no,
      match_source: c.fromSearch ? "invoice_search" : "catalogue"
    });
    invoice.approved_by = "";
    invoice.approved_on = "";

    $("matchDlg").close();
    render();
    toast(lastWarning || "Match saved", lastWarning ? "warning" : "success");

  }
});

load();