/**
 * Digital Angkor Library — Streamlined Circulation & Borrowing Desk (v9)
 * Organized 7-tab workflow designed for fast daily library counter operations.
 */
window.LMSCirculation = (() => {
  const { escapeHtml, formatDate, formatCurrency, showToast, exportCsv } = window.LMSUtils;
  const api = window.LMSApi;

  let subTab = "overview";
  let checkoutCart = [];
  let selectedMemberId = "";
  let extra = { finePayments: [], lostDamaged: [], renewals: [] };
  let getStateFn = null;
  let reloadFn = null;
  let openModalFn = null;

  function calcOverdueDays(dueDate, graceDays = 1) {
    if (!dueDate) return 0;
    const due = new Date(dueDate);
    due.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.max(0, Math.floor((today - due) / 86400000) - Number(graceDays || 0));
  }

  async function loadExtras() {
    const sb = api.getClient();
    const safe = async (t, col) => {
      const { data, error } = await sb.from(t).select("*").order(col, { ascending: false });
      return error ? [] : (data || []);
    };
    const [finePayments, lostDamaged, renewals] = await Promise.all([
      safe("fine_payments", "paid_at"),
      safe("lost_damaged_records", "created_at"),
      safe("renewals", "created_at")
    ]);
    extra = { finePayments, lostDamaged, renewals };
  }

  async function render(el, ctx) {
    getStateFn = ctx.getState;
    reloadFn = ctx.reload;
    openModalFn = ctx.openModal;

    await loadExtras();

    // Streamlined 7-tab counter workflow (Settings lives in the main sidebar)
    const tabs = [
      ["overview", "Overview", "layout-dashboard"],
      ["checkout", "Check Out", "log-out"],
      ["checkin", "Check In", "log-in"],
      ["loans", "Loans & Renewals", "repeat"],
      ["holds", "Reservations & Overdue", "clock"],
      ["fines", "Fines & Incidents", "wallet"],
      ["reports", "Reports & History", "file-spreadsheet"]
    ];

    el.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-1.5 mb-5 flex flex-wrap gap-1.5 shadow-sm no-print">
        ${tabs.map(([id, label, icon]) => `
          <button type="button" data-circ-tab="${id}" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${subTab === id ? "bg-navy-900 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}">
            <i data-lucide="${icon}" class="w-3.5 h-3.5"></i><span>${label}</span>
          </button>
        `).join("")}
      </div>
      <div id="circ-workspace"></div>
    `;

    el.querySelectorAll("[data-circ-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        subTab = btn.dataset.circTab;
        render(el, ctx);
      });
    });

    const ws = el.querySelector("#circ-workspace");
    const st = getStateFn();
    switch (subTab) {
      case "overview": renderOverview(ws, st, el, ctx); break;
      case "checkout": renderCheckout(ws, st); break;
      case "checkin": renderCheckin(ws, st); break;
      case "loans": renderLoansAndRenewals(ws, st); break;
      case "holds": renderHoldsAndOverdue(ws, st); break;
      case "fines": renderFinesAndIncidents(ws, st); break;
      case "reports": renderReportsAndHistory(ws, st); break;
    }
    window.lucide?.createIcons();
  }

  function renderOverview(ws, st, hostEl, ctx) {
    const grace = Number(st.settings?.grace_period_days ?? 1);
    const fineRate = Number(st.settings?.fine_per_day_usd ?? 0.5);
    const khrRate = Number(st.settings?.khr_rate ?? 4050);

    const active = st.txns.filter((t) => String(t.status).toLowerCase() === "borrowed");
    const returned = st.txns.filter((t) => String(t.status).toLowerCase() === "returned");
    const overdue = active.filter((t) => calcOverdueDays(t.due_date, grace) > 0);
    const pendingRes = st.reservations.filter((r) => String(r.status).toLowerCase() === "pending");
    const unpaidFines = st.fines.filter((f) => String(f.status).toLowerCase() !== "paid")
      .reduce((s, f) => s + Math.max(0, Number(f.amount_usd || 0) - Number(f.paid_usd || 0)), 0);

    const kpi = (label, val, tone) => `
      <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
        <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">${label}</div>
        <div class="text-2xl font-extrabold ${tone} mt-1">${val}</div>
      </div>`;

    ws.innerHTML = `
      <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-5">
        ${kpi("Active Loans", active.length, "text-navy-900")}
        ${kpi("Returned", returned.length, "text-emerald-700")}
        ${kpi("Overdue", overdue.length, "text-rose-700")}
        ${kpi("Pending Holds", pendingRes.length, "text-indigo-700")}
        ${kpi("Unpaid Fines", formatCurrency(unpaidFines, khrRate).usd, "text-amber-700")}
        ${kpi("Incidents", extra.lostDamaged.length, "text-slate-800")}
      </div>

      <div class="flex flex-wrap gap-2.5 mb-5">
        <button type="button" data-jump="checkout" class="px-4 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold shadow-sm">+ New Check Out</button>
        <button type="button" data-jump="checkin" class="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm">Return / Check In</button>
        <button type="button" data-jump="loans" class="px-4 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-navy-900 text-xs font-semibold">Manage Renewals</button>
        <button type="button" data-jump="fines" class="px-4 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-navy-900 text-xs font-semibold">Collect Fines</button>
      </div>

      <div class="grid lg:grid-cols-12 gap-5">
        <div class="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-5 py-3.5 border-b font-display font-bold text-sm text-navy-900">Recent Circulation Activity</div>
          <div class="overflow-x-auto">
            <table class="w-full text-xs">
              <thead class="bg-slate-50 border-b text-slate-600"><tr><th class="p-3 text-left">Txn</th><th class="p-3 text-left">Member</th><th class="p-3 text-left">Due</th><th class="p-3 text-left">Status</th></tr></thead>
              <tbody>
                ${st.txns.slice(0, 7).map((t) => {
                  const m = st.members.find((x) => x.id === t.member_id);
                  const ov = String(t.status).toLowerCase() === "borrowed" ? calcOverdueDays(t.due_date, grace) : 0;
                  return `<tr class="border-t border-slate-100">
                    <td class="p-3 font-mono">${escapeHtml(t.txn_code)}</td>
                    <td class="p-3 font-medium">${escapeHtml(m?.name_en || "Member")}</td>
                    <td class="p-3">${formatDate(t.due_date)}${ov > 0 ? ` <span class="text-rose-700 font-bold">(${ov}d)</span>` : ""}</td>
                    <td class="p-3"><span class="px-2 py-0.5 rounded-full font-semibold ${String(t.status).toLowerCase() === "borrowed" ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}">${escapeHtml(t.status)}</span></td>
                  </tr>`;
                }).join("") || `<tr><td colspan="4" class="p-6 text-center text-slate-400">No circulation records yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
        <div class="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <h4 class="font-display font-bold text-sm text-navy-900 mb-3">Overdue Alerts (${overdue.length})</h4>
          <div class="space-y-2 text-xs max-h-64 overflow-y-auto">
            ${overdue.length ? overdue.map((t) => {
              const m = st.members.find((x) => x.id === t.member_id);
              const bk = st.books.find((b) => b.id === t.book_id);
              const d = calcOverdueDays(t.due_date, grace);
              return `<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 flex justify-between gap-2">
                <div><div class="font-bold text-rose-900">${escapeHtml(m?.name_en || "Member")}</div><div class="text-rose-700 truncate max-w-[180px]">${escapeHtml(bk?.title || "Book")}</div></div>
                <div class="text-right shrink-0 font-bold">${d}d · ${formatCurrency(d * fineRate, khrRate).usd}</div>
              </div>`;
            }).join("") : `<div class="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800">All active loans are within due dates.</div>`}
          </div>
        </div>
      </div>
    `;

    ws.querySelectorAll("[data-jump]").forEach((btn) => {
      btn.addEventListener("click", () => { subTab = btn.dataset.jump; render(hostEl, ctx); });
    });
  }

  function renderCheckout(ws, st) {
    const maxLimit = Number(st.settings?.max_borrow_limit ?? 5);
    const loanDays = Number(st.settings?.loan_duration_days ?? 14);
    const duePreview = new Date(Date.now() + loanDays * 86400000);

    ws.innerHTML = `
      <div class="grid lg:grid-cols-12 gap-5 text-xs">
        <div class="lg:col-span-6 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4">
          <h3 class="font-display font-bold text-base text-navy-900">Step 1 · Select Member &amp; Scan Books</h3>
          <div>
            <label class="font-semibold text-slate-700">Search Member (Name, ID Card, or Code)</label>
            <input id="co-mem-search" type="search" placeholder="Type member name or code..." class="w-full mt-1 px-3 py-2 border rounded-xl"/>
            <select id="co-mem-select" class="w-full mt-2 px-3 py-2 border rounded-xl bg-slate-50"></select>
            <div id="co-mem-eligibility" class="mt-2"></div>
          </div>
          <div>
            <label class="font-semibold text-slate-700">Scan or Enter Book Barcode (Enter adds to cart)</label>
            <div class="flex gap-2 mt-1">
              <input id="co-barcode" type="text" placeholder="e.g., DAL-2026-00001" class="flex-1 px-3 py-2.5 border-2 border-navy-200 rounded-xl font-mono text-sm"/>
              <button type="button" id="co-add-btn" class="px-4 py-2 rounded-xl bg-gold-500 text-navy-950 font-bold">Add</button>
            </div>
          </div>
          <input id="co-remarks" type="text" placeholder="Optional counter remarks..." class="w-full px-3 py-2 border rounded-xl"/>
        </div>

        <div class="lg:col-span-6 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
          <div>
            <div class="flex items-center justify-between mb-3">
              <h3 class="font-display font-bold text-base text-navy-900">Step 2 · Checkout Cart (${checkoutCart.length})</h3>
              <span class="text-slate-500">Due: <strong>${formatDate(duePreview)}</strong></span>
            </div>
            <div id="co-cart-list" class="space-y-2 mb-4"></div>
          </div>
          <button type="button" id="co-confirm-btn" class="w-full py-3 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold text-sm shadow">Confirm Checkout &amp; Print Receipt</button>
        </div>
      </div>
    `;

    const memSearch = ws.querySelector("#co-mem-search");
    const memSelect = ws.querySelector("#co-mem-select");
    const eligDiv = ws.querySelector("#co-mem-eligibility");
    const bcInput = ws.querySelector("#co-barcode");
    const cartList = ws.querySelector("#co-cart-list");

    function updateMembers() {
      const q = memSearch.value.trim().toLowerCase();
      const list = st.members.filter((m) =>
        `${m.name_en || ""} ${m.name_kh || ""} ${m.membership_code || ""} ${m.student_staff_id || ""}`.toLowerCase().includes(q)
      );
      memSelect.innerHTML = list.map((m) =>
        `<option value="${escapeHtml(m.id)}" ${m.id === selectedMemberId ? "selected" : ""}>${escapeHtml(m.membership_code)} — ${escapeHtml(m.name_en)}${m.student_staff_id ? ` (${escapeHtml(m.student_staff_id)})` : ""}</option>`
      ).join("") || `<option value="">No member found</option>`;
      selectedMemberId = memSelect.value;
      const m = st.members.find((x) => x.id === selectedMemberId);
      if (!m) { eligDiv.innerHTML = ""; return; }
      const activeCount = st.txns.filter((t) => t.member_id === m.id && String(t.status).toLowerCase() === "borrowed").length;
      const ok = String(m.status || "Active").toLowerCase() === "active" && activeCount < maxLimit;
      eligDiv.innerHTML = `<div class="p-2.5 rounded-xl border ${ok ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-rose-50 border-rose-200 text-rose-800"}">Status: <strong>${escapeHtml(m.status || "Active")}</strong> · Loans: <strong>${activeCount}/${maxLimit}</strong></div>`;
    }

    function renderCart() {
      cartList.innerHTML = checkoutCart.length ? checkoutCart.map((c) => {
        const bk = st.books.find((b) => b.id === c.book_id);
        return `<div class="p-3 rounded-xl bg-navy-50 border flex items-center justify-between gap-2">
          <div><div class="font-bold text-navy-900">${escapeHtml(bk?.title || "Book")}</div><div class="font-mono text-slate-600">${escapeHtml(c.barcode)}</div></div>
          <button type="button" data-rm-cart="${escapeHtml(c.id)}" class="px-2 py-1 rounded bg-rose-50 text-rose-700 font-semibold">Remove</button>
        </div>`;
      }).join("") : `<div class="p-6 text-center rounded-xl border border-dashed text-slate-400">Scan a barcode to add books.</div>`;
      cartList.querySelectorAll("[data-rm-cart]").forEach((btn) => {
        btn.addEventListener("click", () => { checkoutCart = checkoutCart.filter((x) => x.id !== btn.dataset.rmCart); renderCart(); });
      });
    }

    function addBarcode() {
      const code = bcInput.value.trim().toLowerCase();
      if (!code) return;
      const copy = st.copies.find((c) => String(c.barcode || "").toLowerCase() === code || String(c.accession_no || "").toLowerCase() === code);
      if (!copy) { showToast(`Barcode "${bcInput.value.trim()}" not found.`, "error"); return; }
      if (String(copy.status).toLowerCase() !== "available") { showToast(`Copy is ${copy.status}.`, "warning"); return; }
      if (checkoutCart.some((x) => x.id === copy.id)) { showToast("Already in cart.", "warning"); return; }
      checkoutCart.push(copy);
      bcInput.value = "";
      renderCart();
    }

    memSearch.addEventListener("input", updateMembers);
    memSelect.addEventListener("change", () => { selectedMemberId = memSelect.value; updateMembers(); });
    ws.querySelector("#co-add-btn").addEventListener("click", addBarcode);
    bcInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addBarcode(); } });

    ws.querySelector("#co-confirm-btn").addEventListener("click", async () => {
      if (!selectedMemberId || !checkoutCart.length) { showToast("Select a member and add at least one book.", "warning"); return; }
      const sb = api.getClient();
      const remarks = ws.querySelector("#co-remarks").value.trim() || null;
      const receipts = [];
      for (const copy of checkoutCart) {
        let { data, error } = await sb.rpc("checkout_book_v2", { p_member_id: selectedMemberId, p_copy_id: copy.id, p_remarks: remarks });
        if (error && /could not find/i.test(error.message)) {
          ({ data, error } = await sb.rpc("checkout_book", { p_member_id: selectedMemberId, p_copy_id: copy.id }));
        }
        if (error) { showToast(`Error on ${copy.barcode}: ${error.message}`, "error"); break; }
        receipts.push({ copy, bk: st.books.find((b) => b.id === copy.book_id), res: data });
      }
      if (receipts.length) {
        const m = st.members.find((x) => x.id === selectedMemberId);
        checkoutCart = [];
        await reloadFn();
        openModalFn("Borrowing Receipt", `
          <div class="printable-area space-y-3 text-xs">
            <div class="text-center border-b pb-2"><div class="font-display font-bold text-lg text-navy-900">${escapeHtml(st.settings?.library_name_en || "Digital Angkor Library")}</div><div>${formatDate(new Date(), true)}</div></div>
            <div><strong>Member:</strong> ${escapeHtml(m?.name_en || "")} (${escapeHtml(m?.membership_code || "")})</div>
            <table class="w-full border"><thead class="bg-slate-50"><tr><th class="p-2 text-left">Barcode</th><th class="p-2 text-left">Book</th><th class="p-2 text-left">Due</th></tr></thead><tbody>
              ${receipts.map((r) => `<tr class="border-t"><td class="p-2 font-mono">${escapeHtml(r.copy.barcode)}</td><td class="p-2">${escapeHtml(r.bk?.title || "Book")}</td><td class="p-2">${formatDate(r.res?.due_date || duePreview)}</td></tr>`).join("")}
            </tbody></table>
          </div>
          <button type="button" onclick="window.print()" class="mt-4 w-full py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold no-print">Print Receipt</button>
        `);
      }
    });

    updateMembers();
    renderCart();
  }

  function renderCheckin(ws, st) {
    const grace = Number(st.settings?.grace_period_days ?? 1);
    const fineRate = Number(st.settings?.fine_per_day_usd ?? 0.5);
    const active = st.txns.filter((t) => String(t.status).toLowerCase() === "borrowed");

    ws.innerHTML = `
      <div class="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4 text-xs">
        <div class="flex flex-wrap gap-3 items-center justify-between">
          <h3 class="font-display font-bold text-base text-navy-900">Return / Check-In Desk</h3>
          <input id="ret-search" type="search" placeholder="Scan barcode or search member / book..." class="w-full sm:w-80 px-3.5 py-2 border-2 border-navy-200 rounded-xl font-mono text-xs"/>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-xs">
            <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Barcode / Txn</th><th class="p-3 text-left">Member</th><th class="p-3 text-left">Book</th><th class="p-3 text-left">Due</th><th class="p-3 text-left">Condition</th><th class="p-3 text-right">Action</th></tr></thead>
            <tbody id="ret-tbody"></tbody>
          </table>
        </div>
      </div>
    `;
    const search = ws.querySelector("#ret-search");
    const tbody = ws.querySelector("#ret-tbody");
    function draw() {
      const q = search.value.trim().toLowerCase();
      const rows = active.filter((t) => {
        const m = st.members.find((x) => x.id === t.member_id);
        const c = st.copies.find((x) => x.id === t.copy_id);
        const b = st.books.find((x) => x.id === t.book_id);
        return `${t.txn_code || ""} ${c?.barcode || ""} ${m?.name_en || ""} ${b?.title || ""}`.toLowerCase().includes(q);
      });
      tbody.innerHTML = rows.length ? rows.map((t) => {
        const m = st.members.find((x) => x.id === t.member_id);
        const c = st.copies.find((x) => x.id === t.copy_id);
        const b = st.books.find((x) => x.id === t.book_id);
        const ov = calcOverdueDays(t.due_date, grace);
        return `<tr class="border-t">
          <td class="p-3 font-mono"><strong>${escapeHtml(c?.barcode || "—")}</strong><div class="text-[10px] text-slate-400">${escapeHtml(t.txn_code)}</div></td>
          <td class="p-3">${escapeHtml(m?.name_en || "Member")}</td>
          <td class="p-3">${escapeHtml(b?.title || "Book")}</td>
          <td class="p-3">${formatDate(t.due_date)}${ov > 0 ? `<div class="text-rose-700 font-bold">${ov}d late ($${(ov * fineRate).toFixed(2)})</div>` : ""}</td>
          <td class="p-3"><select data-cond="${escapeHtml(t.id)}" class="px-2 py-1 border rounded-lg"><option>Good</option><option>Damaged</option><option>Lost</option><option>Under Repair</option></select></td>
          <td class="p-3 text-right"><button type="button" data-do-return="${escapeHtml(t.id)}" class="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold">Check In</button></td>
        </tr>`;
      }).join("") : `<tr><td colspan="6" class="p-6 text-center text-slate-400">No active loans to return.</td></tr>`;

      tbody.querySelectorAll("[data-do-return]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const cond = tbody.querySelector(`[data-cond="${btn.dataset.doReturn}"]`).value;
          let { error } = await api.getClient().rpc("return_book_v2", { p_txn_id: btn.dataset.doReturn, p_condition: cond, p_remarks: `Returned: ${cond}` });
          if (error && /could not find/i.test(error.message)) {
            ({ error } = await api.getClient().rpc("return_book", { p_txn_id: btn.dataset.doReturn, p_condition: cond }));
          }
          if (error) { showToast(error.message, "error"); return; }
          showToast(cond === "Good" ? "Returned & marked Available." : `Marked as ${cond}.`, "success");
          await reloadFn();
        });
      });
    }
    search.addEventListener("input", draw);
    draw();
  }

  function renderLoansAndRenewals(ws, st) {
    const active = st.txns.filter((t) => String(t.status).toLowerCase() === "borrowed");
    const maxRen = Number(st.settings?.max_renewals ?? 2);
    ws.innerHTML = `
      <div class="space-y-5 text-xs">
        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-5 py-3.5 border-b font-display font-bold text-sm text-navy-900">Active Loans (${active.length})</div>
          <div class="overflow-x-auto"><table class="w-full">
            <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Txn</th><th class="p-3 text-left">Member</th><th class="p-3 text-left">Book</th><th class="p-3 text-left">Due</th><th class="p-3 text-left">Renewals</th><th class="p-3 text-right">Renew</th></tr></thead>
            <tbody>${active.length ? active.map((t) => `<tr class="border-t">
              <td class="p-3 font-mono">${escapeHtml(t.txn_code)}</td>
              <td class="p-3">${escapeHtml(st.members.find((x) => x.id === t.member_id)?.name_en || "Member")}</td>
              <td class="p-3">${escapeHtml(st.books.find((x) => x.id === t.book_id)?.title || "Book")}</td>
              <td class="p-3">${formatDate(t.due_date)}</td>
              <td class="p-3">${Number(t.renewal_count || 0)}/${maxRen}</td>
              <td class="p-3 text-right"><button type="button" data-renew-txn="${escapeHtml(t.id)}" class="px-3 py-1 rounded-lg bg-navy-900 text-white font-semibold">Renew</button></td>
            </tr>`).join("") : `<tr><td colspan="6" class="p-5 text-center text-slate-400">No active loans.</td></tr>`}</tbody>
          </table></div>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-5 py-3.5 border-b font-display font-bold text-sm text-navy-900">Renewal History (${extra.renewals.length})</div>
          <div class="overflow-x-auto"><table class="w-full">
            <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Member</th><th class="p-3 text-left">Old Due</th><th class="p-3 text-left">New Due</th><th class="p-3 text-left">Status</th></tr></thead>
            <tbody>${extra.renewals.length ? extra.renewals.map((r) => `<tr class="border-t"><td class="p-3">${escapeHtml(st.members.find((x) => x.id === r.member_id)?.name_en || "Member")}</td><td class="p-3">${formatDate(r.old_due_date)}</td><td class="p-3">${formatDate(r.new_due_date || r.requested_due_date)}</td><td class="p-3 font-semibold">${escapeHtml(r.status)}</td></tr>`).join("") : `<tr><td colspan="4" class="p-5 text-center text-slate-400">No renewals recorded yet.</td></tr>`}</tbody>
          </table></div>
        </div>
      </div>
    `;
    ws.querySelectorAll("[data-renew-txn]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const { error } = await api.getClient().rpc("renew_loan_v2", { p_txn_id: btn.dataset.renewTxn, p_reason: "Desk renewal" });
        if (error) { showToast(error.message, "error"); return; }
        showToast("Loan renewed.", "success");
        await reloadFn();
      });
    });
  }

  function renderHoldsAndOverdue(ws, st) {
    const grace = Number(st.settings?.grace_period_days ?? 1);
    const fineRate = Number(st.settings?.fine_per_day_usd ?? 0.5);
    const khrRate = Number(st.settings?.khr_rate ?? 4050);
    const overdue = st.txns.filter((t) => String(t.status).toLowerCase() === "borrowed" && calcOverdueDays(t.due_date, grace) > 0);

    ws.innerHTML = `
      <div class="space-y-5 text-xs">
        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-5 py-3.5 border-b font-display font-bold text-sm text-navy-900">Reservations Queue (${st.reservations.length})</div>
          <div class="overflow-x-auto"><table class="w-full">
            <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Member</th><th class="p-3 text-left">Book</th><th class="p-3 text-left">Status</th><th class="p-3 text-right">Update</th></tr></thead>
            <tbody>${st.reservations.length ? st.reservations.map((r) => `<tr class="border-t">
              <td class="p-3">${escapeHtml(st.members.find((x) => x.id === r.member_id)?.name_en || "Member")}</td>
              <td class="p-3">${escapeHtml(st.books.find((x) => x.id === r.book_id)?.title || "Book")}</td>
              <td class="p-3 font-semibold">${escapeHtml(r.status)}</td>
              <td class="p-3 text-right space-x-1">
                <button type="button" data-res-status="Available" data-res-id="${escapeHtml(r.id)}" class="px-2 py-1 rounded bg-emerald-50 text-emerald-700 font-semibold">Ready</button>
                <button type="button" data-res-status="Fulfilled" data-res-id="${escapeHtml(r.id)}" class="px-2 py-1 rounded bg-navy-50 text-navy-900 font-semibold">Fulfill</button>
                <button type="button" data-res-status="Cancelled" data-res-id="${escapeHtml(r.id)}" class="px-2 py-1 rounded bg-rose-50 text-rose-700 font-semibold">Cancel</button>
              </td>
            </tr>`).join("") : `<tr><td colspan="4" class="p-5 text-center text-slate-400">No reservations.</td></tr>`}</tbody>
          </table></div>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-5 py-3.5 border-b font-display font-bold text-sm text-rose-800 bg-rose-50/50">Overdue Books (${overdue.length})</div>
          <div class="overflow-x-auto"><table class="w-full">
            <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Member</th><th class="p-3 text-left">Book</th><th class="p-3 text-left">Days Late</th><th class="p-3 text-left">Accrued Fine</th></tr></thead>
            <tbody>${overdue.length ? overdue.map((t) => {
              const d = calcOverdueDays(t.due_date, grace);
              return `<tr class="border-t"><td class="p-3 font-semibold">${escapeHtml(st.members.find((x) => x.id === t.member_id)?.name_en || "Member")}</td><td class="p-3">${escapeHtml(st.books.find((x) => x.id === t.book_id)?.title || "Book")}</td><td class="p-3 font-bold text-rose-700">${d}</td><td class="p-3">${formatCurrency(d * fineRate, khrRate).both}</td></tr>`;
            }).join("") : `<tr><td colspan="4" class="p-5 text-center text-emerald-700 font-semibold">No overdue books!</td></tr>`}</tbody>
          </table></div>
        </div>
      </div>
    `;
    ws.querySelectorAll("[data-res-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const { error } = await api.getClient().from("reservations").update({ status: btn.dataset.resStatus }).eq("id", btn.dataset.resId);
        if (error) { showToast(error.message, "error"); return; }
        showToast(`Reservation marked ${btn.dataset.resStatus}.`, "success");
        await reloadFn();
      });
    });
  }

  function renderFinesAndIncidents(ws, st) {
    const khrRate = Number(st.settings?.khr_rate ?? 4050);
    ws.innerHTML = `
      <div class="space-y-5 text-xs">
        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-5 py-3.5 border-b font-display font-bold text-sm text-navy-900">Fine Management (${st.fines.length})</div>
          <div class="overflow-x-auto"><table class="w-full">
            <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Member</th><th class="p-3 text-left">Type</th><th class="p-3 text-left">Total</th><th class="p-3 text-left">Balance</th><th class="p-3 text-left">Status</th><th class="p-3 text-right">Action</th></tr></thead>
            <tbody>${st.fines.length ? st.fines.map((f) => {
              const bal = Math.max(0, Number(f.amount_usd || 0) - Number(f.paid_usd || 0));
              return `<tr class="border-t">
                <td class="p-3">${escapeHtml(st.members.find((x) => x.id === f.member_id)?.name_en || "Member")}</td>
                <td class="p-3">${escapeHtml(f.fine_type || "Fine")}</td>
                <td class="p-3">${formatCurrency(f.amount_usd, khrRate).usd}</td>
                <td class="p-3 font-bold text-rose-700">${formatCurrency(bal, khrRate).usd}</td>
                <td class="p-3 font-semibold">${escapeHtml(f.status)}</td>
                <td class="p-3 text-right space-x-1">${bal > 0 ? `<button type="button" data-pay-fine="${escapeHtml(f.id)}" data-bal="${bal}" class="px-2 py-1 rounded bg-emerald-600 text-white font-semibold">Pay</button><button type="button" data-waive-fine="${escapeHtml(f.id)}" data-bal="${bal}" class="px-2 py-1 rounded bg-slate-200 text-slate-800 font-semibold">Waive</button>` : "—"}</td>
              </tr>`;
            }).join("") : `<tr><td colspan="6" class="p-5 text-center text-slate-400">No fines recorded.</td></tr>`}</tbody>
          </table></div>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-5 py-3.5 border-b font-display font-bold text-sm text-navy-900">Lost &amp; Damaged Books (${extra.lostDamaged.length})</div>
          <div class="overflow-x-auto"><table class="w-full">
            <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Date</th><th class="p-3 text-left">Type</th><th class="p-3 text-left">Book</th><th class="p-3 text-left">Description</th><th class="p-3 text-left">Status</th></tr></thead>
            <tbody>${extra.lostDamaged.length ? extra.lostDamaged.map((r) => `<tr class="border-t"><td class="p-3">${formatDate(r.reported_date)}</td><td class="p-3 font-bold text-rose-700">${escapeHtml(r.incident_type)}</td><td class="p-3">${escapeHtml(st.books.find((x) => x.id === r.book_id)?.title || "Book")}</td><td class="p-3">${escapeHtml(r.description || "—")}</td><td class="p-3 font-semibold">${escapeHtml(r.status)}</td></tr>`).join("") : `<tr><td colspan="5" class="p-5 text-center text-slate-400">No lost or damaged incidents.</td></tr>`}</tbody>
          </table></div>
        </div>
      </div>
    `;
    ws.querySelectorAll("[data-pay-fine]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const amt = Number(prompt(`Payment amount (USD), max $${Number(btn.dataset.bal).toFixed(2)}:`, Number(btn.dataset.bal).toFixed(2)));
        if (!amt || amt <= 0) return;
        const fine = st.fines.find((f) => f.id === btn.dataset.payFine);
        const newPaid = Math.min(Number(fine.amount_usd), Number(fine.paid_usd || 0) + amt);
        const sb = api.getClient();
        await sb.from("fine_payments").insert({ fine_id: fine.id, member_id: fine.member_id, amount_usd: amt, payment_type: "Payment", payment_method: "Cash", processed_by: api.getProfile()?.email || "staff" });
        await sb.from("fines").update({ paid_usd: newPaid, status: newPaid >= Number(fine.amount_usd) ? "Paid" : "Partial", paid_at: new Date().toISOString() }).eq("id", fine.id);
        showToast("Payment recorded.", "success");
        await reloadFn();
      });
    });
    ws.querySelectorAll("[data-waive-fine]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Waive remaining fine balance?")) return;
        const fine = st.fines.find((f) => f.id === btn.dataset.waiveFine);
        const sb = api.getClient();
        await sb.from("fine_payments").insert({ fine_id: fine.id, member_id: fine.member_id, amount_usd: Number(btn.dataset.bal), payment_type: "Waiver", payment_method: "Waiver", processed_by: api.getProfile()?.email || "staff" });
        await sb.from("fines").update({ paid_usd: fine.amount_usd, status: "Waived" }).eq("id", fine.id);
        showToast("Fine waived.", "success");
        await reloadFn();
      });
    });
  }

  function renderReportsAndHistory(ws, st) {
    ws.innerHTML = `
      <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-5 text-xs">
        <button type="button" id="cr-all" class="p-4 bg-white rounded-2xl border hover:border-navy-700 text-left"><strong>All Transactions CSV</strong><div class="text-slate-500 mt-0.5">${st.txns.length} rows</div></button>
        <button type="button" id="cr-ov" class="p-4 bg-white rounded-2xl border hover:border-rose-600 text-left"><strong>Overdue Report CSV</strong><div class="text-slate-500 mt-0.5">Late borrowers</div></button>
        <button type="button" id="cr-fines" class="p-4 bg-white rounded-2xl border hover:border-gold-500 text-left"><strong>Fines CSV</strong><div class="text-slate-500 mt-0.5">${st.fines.length} records</div></button>
        <button type="button" id="cr-pdf" class="p-4 bg-navy-900 text-white rounded-2xl text-left"><strong>Print / Save PDF</strong><div class="text-slate-300 mt-0.5">Browser PDF</div></button>
      </div>
      <div class="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3 text-xs">
        <div class="font-display font-bold text-sm text-navy-900">Member Borrowing History Lookup</div>
        <select id="mh-select" class="w-full max-w-md px-3 py-2 border rounded-xl">
          ${st.members.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.membership_code)} — ${escapeHtml(m.name_en)}</option>`).join("")}
        </select>
        <div id="mh-output"></div>
      </div>
    `;
    ws.querySelector("#cr-all").addEventListener("click", () => {
      if (!confirm(`Download All Transactions CSV (${st.txns.length} rows)?`)) return;
      exportCsv("circulation-all.csv", st.txns);
    });
    ws.querySelector("#cr-ov").addEventListener("click", () => {
      const grace = Number(st.settings?.grace_period_days ?? 1);
      const ov = st.txns.filter((t) => String(t.status).toLowerCase() === "borrowed" && calcOverdueDays(t.due_date, grace) > 0);
      if (!confirm(`Download Overdue Report CSV (${ov.length} rows)?`)) return;
      exportCsv("overdue-books.csv", ov);
    });
    ws.querySelector("#cr-fines").addEventListener("click", () => {
      if (!confirm(`Download Fines CSV (${st.fines.length} records)?`)) return;
      exportCsv("fines-report.csv", st.fines);
    });
    ws.querySelector("#cr-pdf")?.addEventListener("click", () => {
      if (!confirm("Open Print / Save PDF dialog for this report?")) return;
      window.print();
    });

    const sel = ws.querySelector("#mh-select");
    const out = ws.querySelector("#mh-output");
    function draw() {
      const rows = st.txns.filter((t) => t.member_id === sel.value);
      out.innerHTML = rows.length ? `<table class="w-full border"><thead class="bg-slate-50"><tr><th class="p-2 text-left">Txn</th><th class="p-2 text-left">Book</th><th class="p-2 text-left">Due</th><th class="p-2 text-left">Status</th></tr></thead><tbody>
        ${rows.map((t) => `<tr class="border-t"><td class="p-2 font-mono">${escapeHtml(t.txn_code)}</td><td class="p-2">${escapeHtml(st.books.find((b) => b.id === t.book_id)?.title || "Book")}</td><td class="p-2">${formatDate(t.due_date)}</td><td class="p-2 font-semibold">${escapeHtml(t.status)}</td></tr>`).join("")}
      </tbody></table>` : `<p class="text-slate-400">No borrowing history for this member.</p>`;
    }
    sel.addEventListener("change", draw);
    draw();
  }

  return { render };
})();
