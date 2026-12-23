/**
 * Digital Angkor Library — Complete Production Circulation & Borrowing Module
 * Integrated directly into Admin Control Center (existing Supabase schema & RBAC).
 */
window.LMSCirculation = (() => {
  const { escapeHtml, formatDate, formatCurrency, showToast, exportCsv } = window.LMSUtils;
  const api = window.LMSApi;

  let subTab = "dashboard";
  let checkoutCart = [];
  let selectedMemberId = "";
  let extra = { finePayments: [], lostDamaged: [], renewals: [] };
  let getStateFn = null;
  let reloadFn = null;
  let openModalFn = null;
  let switchAdminTabFn = null;

  function calcOverdueDays(dueDate, graceDays = 1) {
    if (!dueDate) return 0;
    const due = new Date(dueDate);
    due.setHours(0, 0, 0, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diff = Math.floor((today - due) / 86400000);
    return Math.max(0, diff - Number(graceDays || 0));
  }

  async function loadExtras() {
    const sb = api.getClient();
    const safe = async (t, orderCol) => {
      const { data, error } = await sb.from(t).select("*").order(orderCol, { ascending: false });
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
    switchAdminTabFn = ctx.switchTab;

    await loadExtras();

    const tabs = [
      ["dashboard", "Dashboard"],
      ["checkout", "New Borrowing"],
      ["returns", "Book Returns"],
      ["active", "Active Loans"],
      ["renewals", "Renewals"],
      ["reservations", "Reservations"],
      ["overdue", "Overdue Books"],
      ["fines", "Fine Management"],
      ["incidents", "Lost & Damaged"],
      ["history", "Member History"],
      ["reports", "Reports"],
      ["settings", "Settings"]
    ];

    el.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-1.5 mb-5 flex flex-wrap gap-1 shadow-sm no-print">
        ${tabs.map(([id, label]) => `
          <button type="button" data-circ-tab="${id}" class="px-3 py-1.5 rounded-xl text-xs font-semibold transition ${subTab === id ? "bg-navy-900 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}">${label}</button>
        `).join("")}
      </div>
      <div id="circ-workspace"></div>
    `;

    el.querySelectorAll("[data-circ-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.circTab === "settings") {
          switchAdminTabFn("settings");
          return;
        }
        subTab = btn.dataset.circTab;
        render(el, ctx);
      });
    });

    const ws = el.querySelector("#circ-workspace");
    const st = getStateFn();
    switch (subTab) {
      case "dashboard": renderCircDashboard(ws, st); break;
      case "checkout": renderCheckout(ws, st, el, ctx); break;
      case "returns": renderReturns(ws, st, el, ctx); break;
      case "active": renderActiveLoans(ws, st, el, ctx); break;
      case "renewals": renderRenewals(ws, st); break;
      case "reservations": renderReservations(ws, st, el, ctx); break;
      case "overdue": renderOverdue(ws, st); break;
      case "fines": renderFines(ws, st, el, ctx); break;
      case "incidents": renderIncidents(ws, st, el, ctx); break;
      case "history": renderMemberHistory(ws, st); break;
      case "reports": renderCircReports(ws, st); break;
    }
    window.lucide?.createIcons();
  }

  function renderCircDashboard(ws, st) {
    const grace = Number(st.settings?.grace_period_days ?? 1);
    const fineRate = Number(st.settings?.fine_per_day_usd ?? 0.5);
    const khrRate = Number(st.settings?.khr_rate ?? 4050);

    const active = st.txns.filter((t) => String(t.status).toLowerCase() === "borrowed");
    const returned = st.txns.filter((t) => String(t.status).toLowerCase() === "returned");
    const overdue = active.filter((t) => calcOverdueDays(t.due_date, grace) > 0);
    const todayStr = new Date().toISOString().slice(0, 10);
    const dueToday = active.filter((t) => String(t.due_date || "").slice(0, 10) === todayStr);
    const pendingRes = st.reservations.filter((r) => String(r.status).toLowerCase() === "pending");
    const unpaidFines = st.fines.filter((f) => String(f.status).toLowerCase() !== "paid")
      .reduce((s, f) => s + Math.max(0, Number(f.amount_usd || 0) - Number(f.paid_usd || 0)), 0);
    const lostCount = st.copies.filter((c) => String(c.status).toLowerCase() === "lost").length;
    const damagedCount = st.copies.filter((c) => String(c.status).toLowerCase() === "damaged").length;

    const card = (label, val, cls = "text-navy-900") => `
      <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">${label}</div>
        <div class="text-2xl font-extrabold ${cls} mt-1">${val}</div>
      </div>`;

    ws.innerHTML = `
      <div class="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        ${card("Total Transactions", st.txns.length)}
        ${card("Currently Borrowed", active.length, "text-gold-600")}
        ${card("Returned Books", returned.length, "text-emerald-700")}
        ${card("Overdue Books", overdue.length, "text-rose-700")}
        ${card("Due Today", dueToday.length, "text-amber-700")}
        ${card("Pending Reservations", pendingRes.length, "text-indigo-700")}
        ${card("Renewal Records", extra.renewals.length)}
        ${card("Outstanding Fines", formatCurrency(unpaidFines, khrRate).usd, "text-rose-700")}
        ${card("Lost Copies", lostCount, "text-slate-800")}
        ${card("Damaged Copies", damagedCount, "text-amber-800")}
      </div>

      <div class="grid lg:grid-cols-12 gap-6">
        <div class="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-5 py-3.5 border-b font-display font-bold text-sm text-navy-900">Recent Borrowing Activity</div>
          <div class="overflow-x-auto">
            <table class="w-full text-xs">
              <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Txn</th><th class="p-3 text-left">Member</th><th class="p-3 text-left">Due</th><th class="p-3 text-left">Status</th></tr></thead>
              <tbody>
                ${st.txns.slice(0, 8).map((t) => {
                  const m = st.members.find((x) => x.id === t.member_id);
                  const ov = String(t.status).toLowerCase() === "borrowed" ? calcOverdueDays(t.due_date, grace) : 0;
                  return `<tr class="border-t border-slate-100">
                    <td class="p-3 font-mono">${escapeHtml(t.txn_code)}</td>
                    <td class="p-3">${escapeHtml(m?.name_en || "Member")}</td>
                    <td class="p-3">${formatDate(t.due_date)}${ov > 0 ? ` <span class="text-rose-700 font-bold">(${ov}d late)</span>` : ""}</td>
                    <td class="p-3 font-semibold">${escapeHtml(t.status)}</td>
                  </tr>`;
                }).join("") || `<tr><td colspan="4" class="p-5 text-center text-slate-500">No circulation records yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
        <div class="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
          <h4 class="font-display font-bold text-sm text-navy-900 mb-3">Overdue Member List (${overdue.length})</h4>
          <div class="space-y-2 text-xs max-h-72 overflow-y-auto">
            ${overdue.length ? overdue.map((t) => {
              const m = st.members.find((x) => x.id === t.member_id);
              const bk = st.books.find((b) => b.id === t.book_id);
              const d = calcOverdueDays(t.due_date, grace);
              return `<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 flex justify-between gap-2">
                <div><div class="font-bold text-rose-900">${escapeHtml(m?.name_en || "Member")}</div><div class="text-rose-700">${escapeHtml(bk?.title || "Book")}</div></div>
                <div class="text-right shrink-0"><div class="font-bold">${d} days</div><div>${formatCurrency(d * fineRate, khrRate).usd}</div></div>
              </div>`;
            }).join("") : `<div class="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800">No overdue loans right now.</div>`}
          </div>
        </div>
      </div>
    `;
  }

  function renderCheckout(ws, st, hostEl, ctx) {
    const maxLimit = Number(st.settings?.max_borrow_limit ?? 5);
    const loanDays = Number(st.settings?.loan_duration_days ?? 14);
    const duePreview = new Date(Date.now() + loanDays * 86400000);

    ws.innerHTML = `
      <div class="grid lg:grid-cols-12 gap-6">
        <div class="lg:col-span-6 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-4 text-xs">
          <h3 class="font-display font-bold text-base text-navy-900">New Borrowing / Multi-Book Check-Out</h3>
          <div>
            <label class="font-semibold text-slate-700">1. Search Member (Name, Member Code, or ID Card)</label>
            <input id="co-mem-search" type="search" placeholder="Type name or code..." class="w-full mt-1 px-3 py-2 border rounded-xl"/>
            <select id="co-mem-select" class="w-full mt-2 px-3 py-2 border rounded-xl bg-slate-50"></select>
            <div id="co-mem-eligibility" class="mt-2"></div>
          </div>
          <div>
            <label class="font-semibold text-slate-700">2. Scan or Enter Book Barcode (press Enter to add to cart)</label>
            <div class="flex gap-2 mt-1">
              <input id="co-barcode" type="text" placeholder="Scan barcode (e.g., DAL-2026-00001)" class="flex-1 px-3 py-2.5 border-2 border-navy-200 rounded-xl font-mono text-sm"/>
              <button type="button" id="co-add-btn" class="px-4 py-2 rounded-xl bg-gold-500 text-navy-950 font-bold">Add</button>
            </div>
          </div>
          <div>
            <label class="font-semibold text-slate-700">Remarks (optional)</label>
            <input id="co-remarks" type="text" placeholder="Counter notes..." class="w-full mt-1 px-3 py-2 border rounded-xl"/>
          </div>
        </div>

        <div class="lg:col-span-6 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between text-xs">
          <div>
            <div class="flex items-center justify-between mb-3">
              <h3 class="font-display font-bold text-base text-navy-900">Checkout Cart (${checkoutCart.length})</h3>
              <span class="text-slate-500">Due: <strong>${formatDate(duePreview)}</strong> (${loanDays} days)</span>
            </div>
            <div id="co-cart-list" class="space-y-2 mb-4"></div>
          </div>
          <button type="button" id="co-confirm-btn" class="w-full py-3 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold text-sm shadow">Confirm Checkout &amp; Generate Receipt</button>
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
      updateEligibility();
    }

    function updateEligibility() {
      const m = st.members.find((x) => x.id === selectedMemberId);
      if (!m) { eligDiv.innerHTML = ""; return; }
      const activeCount = st.txns.filter((t) => t.member_id === m.id && String(t.status).toLowerCase() === "borrowed").length;
      const isOk = String(m.status || "Active").toLowerCase() === "active" && activeCount < maxLimit;
      eligDiv.innerHTML = `<div class="p-3 rounded-xl border ${isOk ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-rose-50 border-rose-200 text-rose-800"}">
        <strong>${escapeHtml(m.name_en)}</strong> · Status: <strong>${escapeHtml(m.status || "Active")}</strong> · Active Loans: <strong>${activeCount} / ${maxLimit}</strong>
      </div>`;
    }

    function renderCart() {
      cartList.innerHTML = checkoutCart.length ? checkoutCart.map((c) => {
        const bk = st.books.find((b) => b.id === c.book_id);
        return `<div class="p-3 rounded-xl bg-navy-50 border border-navy-100 flex items-center justify-between gap-2">
          <div><div class="font-bold text-navy-900">${escapeHtml(bk?.title || "Book")}</div><div class="font-mono text-slate-600">${escapeHtml(c.barcode)} · ${escapeHtml(c.accession_no)}</div></div>
          <button type="button" data-rm-cart="${escapeHtml(c.id)}" class="px-2 py-1 rounded bg-rose-50 text-rose-700 font-semibold">Remove</button>
        </div>`;
      }).join("") : `<div class="p-6 text-center rounded-xl border border-dashed text-slate-400">Scan book barcodes to add copies here.</div>`;
      cartList.querySelectorAll("[data-rm-cart]").forEach((btn) => {
        btn.addEventListener("click", () => { checkoutCart = checkoutCart.filter((x) => x.id !== btn.dataset.rmCart); renderCart(); });
      });
    }

    function addBarcode() {
      const code = bcInput.value.trim().toLowerCase();
      if (!code) return;
      const copy = st.copies.find((c) => String(c.barcode || "").toLowerCase() === code || String(c.accession_no || "").toLowerCase() === code);
      if (!copy) { showToast(`No copy found for barcode "${bcInput.value.trim()}".`, "error"); return; }
      if (String(copy.status).toLowerCase() !== "available") { showToast(`Copy ${copy.barcode} is ${copy.status} and unavailable.`, "warning"); return; }
      if (checkoutCart.some((x) => x.id === copy.id)) { showToast("This copy is already in the cart.", "warning"); return; }
      checkoutCart.push(copy);
      bcInput.value = "";
      renderCart();
    }

    memSearch.addEventListener("input", updateMembers);
    memSelect.addEventListener("change", () => { selectedMemberId = memSelect.value; updateEligibility(); });
    ws.querySelector("#co-add-btn").addEventListener("click", addBarcode);
    bcInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addBarcode(); } });

    ws.querySelector("#co-confirm-btn").addEventListener("click", async () => {
      if (!selectedMemberId) { showToast("Select a member first.", "warning"); return; }
      if (!checkoutCart.length) { showToast("Add at least one book barcode.", "warning"); return; }
      const remarks = ws.querySelector("#co-remarks").value.trim() || null;
      const sb = api.getClient();
      const receipts = [];
      for (const copy of checkoutCart) {
        let { data, error } = await sb.rpc("checkout_book_v2", { p_member_id: selectedMemberId, p_copy_id: copy.id, p_remarks: remarks });
        if (error && /could not find the function/i.test(error.message)) {
          ({ data, error } = await sb.rpc("checkout_book", { p_member_id: selectedMemberId, p_copy_id: copy.id }));
        }
        if (error) { showToast(`Checkout stopped on ${copy.barcode}: ${error.message}`, "error"); break; }
        receipts.push({ copy, bk: st.books.find((b) => b.id === copy.book_id), res: data });
      }
      if (receipts.length) {
        const m = st.members.find((x) => x.id === selectedMemberId);
        checkoutCart = [];
        await reloadFn();
        openModalFn("Borrowing Transaction Receipt", `
          <div class="printable-area space-y-3 text-xs">
            <div class="text-center border-b pb-3"><div class="font-display font-bold text-lg text-navy-900">${escapeHtml(st.settings?.library_name_en || "Digital Angkor Library")}</div><div>Circulation Receipt · ${formatDate(new Date(), true)}</div></div>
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

  function renderReturns(ws, st, hostEl, ctx) {
    const grace = Number(st.settings?.grace_period_days ?? 1);
    const fineRate = Number(st.settings?.fine_per_day_usd ?? 0.5);
    const active = st.txns.filter((t) => String(t.status).toLowerCase() === "borrowed");

    ws.innerHTML = `
      <div class="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4 text-xs">
        <div class="flex flex-wrap gap-3 items-center justify-between">
          <h3 class="font-display font-bold text-base text-navy-900">Book Return / Check-In</h3>
          <input id="ret-search" type="search" placeholder="Scan barcode or search member / txn..." class="w-full sm:w-80 px-3.5 py-2 border-2 border-navy-200 rounded-xl font-mono text-xs"/>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-xs">
            <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Txn / Barcode</th><th class="p-3 text-left">Member</th><th class="p-3 text-left">Book</th><th class="p-3 text-left">Due / Overdue</th><th class="p-3 text-left">Condition</th><th class="p-3 text-right">Confirm</th></tr></thead>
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
        return `${t.txn_code || ""} ${c?.barcode || ""} ${m?.name_en || ""} ${m?.membership_code || ""} ${b?.title || ""}`.toLowerCase().includes(q);
      });
      tbody.innerHTML = rows.length ? rows.map((t) => {
        const m = st.members.find((x) => x.id === t.member_id);
        const c = st.copies.find((x) => x.id === t.copy_id);
        const b = st.books.find((x) => x.id === t.book_id);
        const ov = calcOverdueDays(t.due_date, grace);
        return `<tr class="border-t border-slate-100">
          <td class="p-3 font-mono"><strong>${escapeHtml(c?.barcode || "—")}</strong><div class="text-[10px] text-slate-400">${escapeHtml(t.txn_code)}</div></td>
          <td class="p-3">${escapeHtml(m?.name_en || "Member")}</td>
          <td class="p-3 font-medium">${escapeHtml(b?.title || "Book")}</td>
          <td class="p-3">${formatDate(t.due_date)}${ov > 0 ? `<div class="text-rose-700 font-bold">${ov}d overdue ($${(ov * fineRate).toFixed(2)})</div>` : ""}</td>
          <td class="p-3"><select data-cond="${escapeHtml(t.id)}" class="px-2 py-1 border rounded-lg"><option value="Good">Good</option><option value="Damaged">Damaged</option><option value="Lost">Lost</option><option value="Under Repair">Under Repair</option></select></td>
          <td class="p-3 text-right"><button type="button" data-do-return="${escapeHtml(t.id)}" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold">Check In</button></td>
        </tr>`;
      }).join("") : `<tr><td colspan="6" class="p-6 text-center text-slate-500">No matching active loans to return.</td></tr>`;

      tbody.querySelectorAll("[data-do-return]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const txnId = btn.dataset.doReturn;
          const cond = tbody.querySelector(`[data-cond="${txnId}"]`).value;
          const sb = api.getClient();
          let { error } = await sb.rpc("return_book_v2", { p_txn_id: txnId, p_condition: cond, p_remarks: `Returned condition: ${cond}` });
          if (error && /could not find the function/i.test(error.message)) {
            ({ error } = await sb.rpc("return_book", { p_txn_id: txnId, p_condition: cond }));
          }
          if (error) { showToast(error.message, "error"); return; }
          showToast(cond === "Good" ? "Book returned & marked Available." : `Recorded as ${cond} (NOT made available).`, "success");
          await reloadFn();
        });
      });
    }
    search.addEventListener("input", draw);
    draw();
  }

  function renderActiveLoans(ws, st) {
    const active = st.txns.filter((t) => String(t.status).toLowerCase() === "borrowed");
    const maxRen = Number(st.settings?.max_renewals ?? 2);
    ws.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Txn</th><th class="p-3 text-left">Member</th><th class="p-3 text-left">Book</th><th class="p-3 text-left">Due</th><th class="p-3 text-left">Renewals</th><th class="p-3 text-right">Action</th></tr></thead>
          <tbody>
            ${active.length ? active.map((t) => {
              const m = st.members.find((x) => x.id === t.member_id);
              const b = st.books.find((x) => x.id === t.book_id);
              return `<tr class="border-t border-slate-100">
                <td class="p-3 font-mono">${escapeHtml(t.txn_code)}</td>
                <td class="p-3">${escapeHtml(m?.name_en || "Member")}</td>
                <td class="p-3 font-medium">${escapeHtml(b?.title || "Book")}</td>
                <td class="p-3">${formatDate(t.due_date)}</td>
                <td class="p-3">${Number(t.renewal_count || 0)} / ${maxRen}</td>
                <td class="p-3 text-right"><button type="button" data-renew-txn="${escapeHtml(t.id)}" class="px-2.5 py-1 rounded-lg bg-navy-900 text-white font-semibold">Renew</button></td>
              </tr>`;
            }).join("") : `<tr><td colspan="6" class="p-6 text-center text-slate-500">No active loans.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
    ws.querySelectorAll("[data-renew-txn]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const { error } = await api.getClient().rpc("renew_loan_v2", { p_txn_id: btn.dataset.renewTxn, p_reason: "Librarian counter renewal" });
        if (error) { showToast(error.message, "error"); return; }
        showToast("Loan renewed with updated due date.", "success");
        await reloadFn();
      });
    });
  }

  function renderRenewals(ws, st) {
    ws.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Member</th><th class="p-3 text-left">Old Due</th><th class="p-3 text-left">New Due</th><th class="p-3 text-left">Reason</th><th class="p-3 text-left">Status</th></tr></thead>
          <tbody>
            ${extra.renewals.length ? extra.renewals.map((r) => {
              const m = st.members.find((x) => x.id === r.member_id);
              return `<tr class="border-t"><td class="p-3">${escapeHtml(m?.name_en || "Member")}</td><td class="p-3">${formatDate(r.old_due_date)}</td><td class="p-3">${formatDate(r.new_due_date || r.requested_due_date)}</td><td class="p-3">${escapeHtml(r.reason || "—")}</td><td class="p-3 font-semibold">${escapeHtml(r.status)}</td></tr>`;
            }).join("") : `<tr><td colspan="5" class="p-6 text-center text-slate-500">No renewal records yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderReservations(ws, st) {
    ws.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Member</th><th class="p-3 text-left">Book</th><th class="p-3 text-left">Date</th><th class="p-3 text-left">Status</th><th class="p-3 text-right">Update</th></tr></thead>
          <tbody>
            ${st.reservations.length ? st.reservations.map((r) => {
              const m = st.members.find((x) => x.id === r.member_id);
              const b = st.books.find((x) => x.id === r.book_id);
              return `<tr class="border-t">
                <td class="p-3">${escapeHtml(m?.name_en || "Member")}</td>
                <td class="p-3 font-medium">${escapeHtml(b?.title || "Book")}</td>
                <td class="p-3">${formatDate(r.request_date)}</td>
                <td class="p-3 font-semibold">${escapeHtml(r.status)}</td>
                <td class="p-3 text-right space-x-1">
                  <button type="button" data-res-status="Available" data-res-id="${escapeHtml(r.id)}" class="px-2 py-1 rounded bg-emerald-50 text-emerald-700 font-semibold">Ready</button>
                  <button type="button" data-res-status="Fulfilled" data-res-id="${escapeHtml(r.id)}" class="px-2 py-1 rounded bg-navy-50 text-navy-900 font-semibold">Fulfill</button>
                  <button type="button" data-res-status="Cancelled" data-res-id="${escapeHtml(r.id)}" class="px-2 py-1 rounded bg-rose-50 text-rose-700 font-semibold">Cancel</button>
                </td>
              </tr>`;
            }).join("") : `<tr><td colspan="5" class="p-6 text-center text-slate-500">No reservations found.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
    ws.querySelectorAll("[data-res-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const { error } = await api.getClient().from("reservations").update({ status: btn.dataset.resStatus }).eq("id", btn.dataset.resId);
        if (error) { showToast(error.message, "error"); return; }
        showToast(`Reservation updated to ${btn.dataset.resStatus}.`, "success");
        await reloadFn();
      });
    });
  }

  function renderOverdue(ws, st) {
    const grace = Number(st.settings?.grace_period_days ?? 1);
    const fineRate = Number(st.settings?.fine_per_day_usd ?? 0.5);
    const khrRate = Number(st.settings?.khr_rate ?? 4050);
    const overdue = st.txns.filter((t) => String(t.status).toLowerCase() === "borrowed" && calcOverdueDays(t.due_date, grace) > 0);
    ws.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-rose-50 border-b text-rose-900"><tr><th class="p-3 text-left">Member / Contact</th><th class="p-3 text-left">Book</th><th class="p-3 text-left">Due Date</th><th class="p-3 text-left">Days Late</th><th class="p-3 text-left">Accrued Fine</th></tr></thead>
          <tbody>
            ${overdue.length ? overdue.map((t) => {
              const m = st.members.find((x) => x.id === t.member_id);
              const b = st.books.find((x) => x.id === t.book_id);
              const d = calcOverdueDays(t.due_date, grace);
              return `<tr class="border-t"><td class="p-3 font-semibold">${escapeHtml(m?.name_en || "Member")}<div class="text-[10px] font-normal text-slate-500">${escapeHtml(m?.phone || m?.email || "")}</div></td><td class="p-3">${escapeHtml(b?.title || "Book")}</td><td class="p-3">${formatDate(t.due_date)}</td><td class="p-3 font-bold text-rose-700">${d}</td><td class="p-3 font-semibold">${formatCurrency(d * fineRate, khrRate).both}</td></tr>`;
            }).join("") : `<tr><td colspan="5" class="p-6 text-center text-emerald-700 font-semibold">No overdue books!</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderFines(ws, st) {
    const khrRate = Number(st.settings?.khr_rate ?? 4050);
    ws.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Member</th><th class="p-3 text-left">Type</th><th class="p-3 text-left">Total</th><th class="p-3 text-left">Paid</th><th class="p-3 text-left">Balance</th><th class="p-3 text-left">Status</th><th class="p-3 text-right">Action</th></tr></thead>
          <tbody>
            ${st.fines.length ? st.fines.map((f) => {
              const m = st.members.find((x) => x.id === f.member_id);
              const bal = Math.max(0, Number(f.amount_usd || 0) - Number(f.paid_usd || 0));
              return `<tr class="border-t">
                <td class="p-3">${escapeHtml(m?.name_en || "Member")}</td>
                <td class="p-3">${escapeHtml(f.fine_type || "Fine")}</td>
                <td class="p-3">${formatCurrency(f.amount_usd, khrRate).usd}</td>
                <td class="p-3">${formatCurrency(f.paid_usd || 0, khrRate).usd}</td>
                <td class="p-3 font-bold text-rose-700">${formatCurrency(bal, khrRate).usd}</td>
                <td class="p-3 font-semibold">${escapeHtml(f.status)}</td>
                <td class="p-3 text-right space-x-1">${bal > 0 ? `<button type="button" data-pay-fine="${escapeHtml(f.id)}" data-bal="${bal}" class="px-2 py-1 rounded bg-emerald-600 text-white font-semibold">Pay</button><button type="button" data-waive-fine="${escapeHtml(f.id)}" data-bal="${bal}" class="px-2 py-1 rounded bg-slate-200 text-slate-800 font-semibold">Waive</button>` : "—"}</td>
              </tr>`;
            }).join("") : `<tr><td colspan="7" class="p-6 text-center text-slate-500">No fine records yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
    ws.querySelectorAll("[data-pay-fine]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const amtStr = prompt(`Enter payment amount (USD), max $${Number(btn.dataset.bal).toFixed(2)}:`, Number(btn.dataset.bal).toFixed(2));
        const amt = Number(amtStr);
        if (!amt || amt <= 0) return;
        const fine = st.fines.find((f) => f.id === btn.dataset.payFine);
        const newPaid = Math.min(Number(fine.amount_usd), Number(fine.paid_usd || 0) + amt);
        const status = newPaid >= Number(fine.amount_usd) ? "Paid" : "Partial";
        const sb = api.getClient();
        await sb.from("fine_payments").insert({ fine_id: fine.id, member_id: fine.member_id, amount_usd: amt, payment_type: "Payment", payment_method: "Cash", processed_by: api.getProfile()?.email || "staff" });
        const { error } = await sb.from("fines").update({ paid_usd: newPaid, status, paid_at: new Date().toISOString() }).eq("id", fine.id);
        if (error) { showToast(error.message, "error"); return; }
        showToast("Payment recorded.", "success");
        await reloadFn();
      });
    });
    ws.querySelectorAll("[data-waive-fine]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Waive remaining balance on this fine?")) return;
        const fine = st.fines.find((f) => f.id === btn.dataset.waiveFine);
        const sb = api.getClient();
        await sb.from("fine_payments").insert({ fine_id: fine.id, member_id: fine.member_id, amount_usd: Number(btn.dataset.bal), payment_type: "Waiver", payment_method: "Waiver", processed_by: api.getProfile()?.email || "staff" });
        await sb.from("fines").update({ paid_usd: fine.amount_usd, status: "Waived" }).eq("id", fine.id);
        showToast("Fine waived.", "success");
        await reloadFn();
      });
    });
  }

  function renderIncidents(ws, st) {
    ws.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Date</th><th class="p-3 text-left">Type</th><th class="p-3 text-left">Book / Copy</th><th class="p-3 text-left">Description</th><th class="p-3 text-left">Status</th></tr></thead>
          <tbody>
            ${extra.lostDamaged.length ? extra.lostDamaged.map((r) => {
              const b = st.books.find((x) => x.id === r.book_id);
              const c = st.copies.find((x) => x.id === r.copy_id);
              return `<tr class="border-t"><td class="p-3">${formatDate(r.reported_date)}</td><td class="p-3 font-bold text-rose-700">${escapeHtml(r.incident_type)}</td><td class="p-3">${escapeHtml(b?.title || "Book")} <span class="font-mono text-slate-400">(${escapeHtml(c?.barcode || "")})</span></td><td class="p-3">${escapeHtml(r.description || "—")}</td><td class="p-3 font-semibold">${escapeHtml(r.status)}</td></tr>`;
            }).join("") : `<tr><td colspan="5" class="p-6 text-center text-slate-500">No lost or damaged incidents recorded.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderMemberHistory(ws, st) {
    ws.innerHTML = `
      <div class="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-4 text-xs">
        <select id="mh-select" class="w-full max-w-md px-3 py-2 border rounded-xl">
          ${st.members.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.membership_code)} — ${escapeHtml(m.name_en)}</option>`).join("")}
        </select>
        <div id="mh-output"></div>
      </div>
    `;
    const sel = ws.querySelector("#mh-select");
    const out = ws.querySelector("#mh-output");
    function draw() {
      const mId = sel.value;
      const rows = st.txns.filter((t) => t.member_id === mId);
      out.innerHTML = rows.length ? `<table class="w-full border"><thead class="bg-slate-50"><tr><th class="p-2 text-left">Txn</th><th class="p-2 text-left">Book</th><th class="p-2 text-left">Borrowed</th><th class="p-2 text-left">Due</th><th class="p-2 text-left">Status</th></tr></thead><tbody>
        ${rows.map((t) => `<tr class="border-t"><td class="p-2 font-mono">${escapeHtml(t.txn_code)}</td><td class="p-2">${escapeHtml(st.books.find((b) => b.id === t.book_id)?.title || "Book")}</td><td class="p-2">${formatDate(t.borrowed_date || t.created_at)}</td><td class="p-2">${formatDate(t.due_date)}</td><td class="p-2 font-semibold">${escapeHtml(t.status)}</td></tr>`).join("")}
      </tbody></table>` : `<p class="text-slate-500">No borrowing history for this member.</p>`;
    }
    sel.addEventListener("change", draw);
    draw();
  }

  function renderCircReports(ws, st) {
    ws.innerHTML = `
      <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
        <button type="button" id="cr-all" class="p-5 bg-white rounded-2xl border hover:border-navy-700 text-left"><strong>All Circulation Transactions (CSV)</strong><div class="text-slate-500 mt-1">${st.txns.length} rows</div></button>
        <button type="button" id="cr-ov" class="p-5 bg-white rounded-2xl border hover:border-rose-600 text-left"><strong>Overdue Books Report (CSV)</strong><div class="text-slate-500 mt-1">Export late borrowers</div></button>
        <button type="button" id="cr-fines" class="p-5 bg-white rounded-2xl border hover:border-gold-500 text-left"><strong>Fines &amp; Payments Report (CSV)</strong><div class="text-slate-500 mt-1">${st.fines.length} fines</div></button>
        <button type="button" id="cr-res" class="p-5 bg-white rounded-2xl border hover:border-navy-700 text-left"><strong>Reservations Report (CSV)</strong><div class="text-slate-500 mt-1">${st.reservations.length} holds</div></button>
        <button type="button" id="cr-ld" class="p-5 bg-white rounded-2xl border hover:border-navy-700 text-left"><strong>Lost &amp; Damaged Report (CSV)</strong><div class="text-slate-500 mt-1">${extra.lostDamaged.length} incidents</div></button>
        <button type="button" onclick="window.print()" class="p-5 bg-navy-900 text-white rounded-2xl text-left"><strong>Print / Save PDF View</strong><div class="text-slate-300 mt-1">Uses browser PDF export</div></button>
      </div>
    `;
    ws.querySelector("#cr-all").addEventListener("click", () => exportCsv("circulation-transactions.csv", st.txns));
    ws.querySelector("#cr-ov").addEventListener("click", () => {
      const grace = Number(st.settings?.grace_period_days ?? 1);
      exportCsv("overdue-books.csv", st.txns.filter((t) => String(t.status).toLowerCase() === "borrowed" && calcOverdueDays(t.due_date, grace) > 0));
    });
    ws.querySelector("#cr-fines").addEventListener("click", () => exportCsv("fines-report.csv", st.fines));
    ws.querySelector("#cr-res").addEventListener("click", () => exportCsv("reservations-report.csv", st.reservations));
    ws.querySelector("#cr-ld").addEventListener("click", () => exportCsv("lost-damaged-report.csv", extra.lostDamaged));
  }

  return { render };
})();
