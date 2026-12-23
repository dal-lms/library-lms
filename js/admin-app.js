/**
 * Digital Angkor Library — Administrative Control Center Controller
 * Includes safe DOM rendering (no inline onclick XSS), soft-delete Recycle Bin,
 * atomic checkout/return RPCs, PDF Storage uploads, RFC-4180 CSV import/export, and JSON backup.
 */
(() => {
  const { escapeHtml, formatDate, formatCurrency, showToast, parseCsv, exportCsv, downloadFile, generateBarcodeSvg, generateQrSvg, generateAccessionNo } = window.LMSUtils;
  const api = window.LMSApi;

  let activeTab = "dashboard";
  let state = {
    books: [], copies: [], digital: [], members: [], txns: [],
    reservations: [], fines: [], announcements: [], acquisitions: [],
    deleted: [], logs: [], settings: {}
  };
  let charts = [];

  const DEFAULT_ROLE_PERMS = {
    librarian: {
      dashboard: true, catalog: true, copies: true, digital: true,
      circulation: true, members: true, acquisitions: false, announcements: true,
      reports: false, recycle: false, audit: false, settings: false
    },
    admin: {
      dashboard: true, catalog: true, copies: true, digital: true,
      circulation: true, members: true, acquisitions: true, announcements: true,
      reports: true, recycle: true, audit: false, settings: false
    }
  };

  function getRolePerms() {
    const saved = state.settings?.role_permissions;
    return {
      librarian: { ...DEFAULT_ROLE_PERMS.librarian, ...(saved?.librarian || {}) },
      admin: { ...DEFAULT_ROLE_PERMS.admin, ...(saved?.admin || {}) }
    };
  }

  function canAccessTab(tab) {
    if (api.isSuperAdmin()) return true;
    if (tab === "permissions") return false;
    const role = (api.getProfile()?.role || "").toLowerCase();
    const perms = getRolePerms();
    if (role === "librarian") return Boolean(perms.librarian[tab]);
    if (role === "admin" || role === "administrator") return Boolean(perms.admin[tab]);
    return false;
  }

  function applySidebarPermissions() {
    document.querySelectorAll(".admin-nav-btn").forEach((btn) => {
      const allowed = canAccessTab(btn.dataset.tab);
      btn.classList.toggle("hidden", !allowed);
    });
  }

  async function init() {
    window.lucide?.createIcons();
    document.getElementById("admin-modal-close").addEventListener("click", closeModal);
    document.getElementById("admin-refresh-btn").addEventListener("click", loadAllData);
    document.getElementById("admin-logout-btn").addEventListener("click", async () => {
      await api.signOut();
      window.location.href = "./index.html";
    });
    document.getElementById("admin-login-form").addEventListener("submit", handleStaffLogin);
    document.querySelectorAll(".admin-nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    try {
      await api.loadAuthContext();
      if (api.isAuthenticated() && api.isStaff()) {
        enterAdmin();
      } else if (api.isAuthenticated() && !api.isStaff()) {
        document.getElementById("gate-msg").textContent = "Your account does not have Librarian or Administrator permissions.";
      }
    } catch (err) {
      document.getElementById("gate-msg").textContent = `Connection error: ${err.message}`;
    }
  }

  async function handleStaffLogin(e) {
    e.preventDefault();
    try {
      await api.signIn(
        document.getElementById("admin-email").value.trim(),
        document.getElementById("admin-password").value
      );
      if (!api.isStaff()) {
        showToast("Access denied: Staff role required.", "error");
        return;
      }
      enterAdmin();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function enterAdmin() {
    document.getElementById("admin-gate").classList.add("hidden");
    document.getElementById("admin-shell").classList.remove("hidden");
    const p = api.getProfile();
    document.getElementById("staff-badge").textContent = `${p?.full_name || p?.email} (${p?.role})`;
    await loadAllData();
  }

  async function loadAllData() {
    const sb = api.getClient();
    const safeFetch = async (table, orderCol = "created_at") => {
      const { data, error } = orderCol
        ? await sb.from(table).select("*").order(orderCol, { ascending: false })
        : await sb.from(table).select("*");
      return error ? [] : (data || []);
    };

    const [
      books, copies, digital, members, txns, reservations, fines, announcements,
      acquisitions, deleted, logs, settings
    ] = await Promise.all([
      safeFetch("books"),
      safeFetch("book_copies", null),
      safeFetch("digital_resources"),
      safeFetch("members"),
      safeFetch("borrowing_transactions"),
      safeFetch("reservations"),
      safeFetch("fines"),
      safeFetch("announcements", "published_date"),
      safeFetch("acquisitions"),
      safeFetch("deleted_records", "deleted_at"),
      safeFetch("audit_logs"),
      api.fetchSettings()
    ]);

    state = { books, copies, digital, members, txns, reservations, fines, announcements, acquisitions, deleted, logs, settings };
    applySidebarPermissions();
    renderTab();
  }

  function switchTab(tab) {
    if (!canAccessTab(tab)) { showToast("Access restricted by Super Administrator.", "warning"); return; }
    activeTab = tab;
    document.querySelectorAll(".admin-nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    renderTab();
  }

  function openModal(title, html) {
    document.getElementById("admin-modal-title").textContent = title;
    document.getElementById("admin-modal-body").innerHTML = html;
    document.getElementById("admin-modal").classList.remove("hidden");
  }

  function closeModal() {
    document.getElementById("admin-modal").classList.add("hidden");
  }

  function destroyCharts() {
    charts.forEach((c) => c.destroy?.());
    charts = [];
  }

  function renderTab() {
    destroyCharts();
    const titles = {
      dashboard: "Dashboard Overview",
      catalog: "Book Catalog Management",
      copies: "Physical Book Inventory",
      digital: "Digital E-Book Management",
      circulation: "Circulation & Borrowing",
      members: "Member & Card Management",
      acquisitions: "Acquisitions & Donations",
      announcements: "Announcements CMS",
      reports: "Reports, Exports & Backups",
      recycle: "Soft-Delete Recycle Bin",
      permissions: "Staff Role Permissions (Super Admin)",
      audit: "System Audit Logs",
      settings: "Library Settings"
    };
    document.getElementById("admin-page-title").textContent = titles[activeTab] || activeTab;
    const container = document.getElementById("admin-content");
    if (!canAccessTab(activeTab)) {
      container.innerHTML = `<div class="p-6 bg-amber-50 border border-amber-200 rounded-2xl text-sm text-amber-900">Access restricted. Only a <strong>Super Administrator</strong> can grant access to this module.</div>`;
      window.lucide?.createIcons();
      return;
    }

    switch (activeTab) {
      case "permissions": renderPermissions(container); break;
      case "dashboard": renderDashboard(container); break;
      case "catalog": renderCatalog(container); break;
      case "copies": renderCopies(container); break;
      case "digital": renderDigital(container); break;
      case "circulation":
        if (window.LMSCirculation) {
          window.LMSCirculation.render(container, {
            getState: () => state,
            reload: loadAllData,
            openModal,
            switchTab
          });
        } else {
          renderCirculation(container);
        }
        break;
      case "members": renderMembers(container); break;
      case "acquisitions": renderAcquisitions(container); break;
      case "announcements": renderAnnouncements(container); break;
      case "reports": renderReports(container); break;
      case "recycle": renderRecycleBin(container); break;
      case "audit": renderAuditLogs(container); break;
      case "settings": renderSettings(container); break;
    }
    window.lucide?.createIcons();
  }

  function renderDashboard(el) {
    const activeBooks = state.books.filter((b) => !b.archived);
    const availableCopies = state.copies.filter((c) => String(c.status).toLowerCase() === "available");
    const activeLoans = state.txns.filter((t) => String(t.status).toLowerCase() === "borrowed");
    const now = Date.now();
    const overdueLoans = activeLoans.filter((t) => t.due_date && new Date(t.due_date).getTime() < now);
    const unpaidFines = state.fines.filter((f) => String(f.status).toLowerCase() !== "paid")
      .reduce((sum, f) => sum + Number(f.amount_usd || 0) - Number(f.paid_usd || 0), 0);

    const kpi = (label, value, icon, bg, fg) => `
      <div class="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-sm hover:shadow-md transition flex items-center gap-4">
        <div class="w-11 h-11 rounded-xl ${bg} ${fg} flex items-center justify-center shrink-0">
          <i data-lucide="${icon}" class="w-5 h-5"></i>
        </div>
        <div class="min-w-0">
          <div class="text-[11px] font-semibold uppercase tracking-wide text-slate-500 truncate">${label}</div>
          <div class="text-2xl font-extrabold text-navy-900 leading-tight mt-0.5">${value}</div>
        </div>
      </div>`;

    el.innerHTML = `
      <!-- Executive Quick Actions Bar -->
      <div class="bg-gradient-to-r from-navy-950 via-navy-900 to-navy-800 text-white rounded-2xl p-5 mb-6 shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div class="text-[11px] font-bold uppercase tracking-widest text-gold-400">Operations Center</div>
          <h3 class="font-display text-xl font-bold mt-0.5">Welcome back, ${escapeHtml(api.getProfile()?.full_name || "Administrator")}</h3>
          <p class="text-xs text-slate-300 mt-0.5">Manage physical inventory, digital PDFs, loans, members, and backups in one place.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" data-quick-tab="catalog" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gold-500 hover:bg-gold-400 text-navy-950 text-xs font-bold transition"><i data-lucide="plus" class="w-3.5 h-3.5"></i> Add Book</button>
          <button type="button" data-quick-tab="circulation" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition"><i data-lucide="arrow-left-right" class="w-3.5 h-3.5"></i> Checkout / Return</button>
          <button type="button" data-quick-tab="digital" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition"><i data-lucide="upload" class="w-3.5 h-3.5"></i> E-Books</button>
          <button type="button" data-quick-tab="members" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition"><i data-lucide="user-plus" class="w-3.5 h-3.5"></i> Members</button>
          <button type="button" data-quick-tab="reports" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition"><i data-lucide="download" class="w-3.5 h-3.5"></i> Backups</button>
        </div>
      </div>

      <!-- 8 KPI Metric Cards -->
      <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
        ${kpi("Active Titles", activeBooks.length, "book-marked", "bg-navy-50", "text-navy-900")}
        ${kpi("Physical Copies", state.copies.length, "barcode", "bg-slate-100", "text-slate-800")}
        ${kpi("Available Copies", availableCopies.length, "check-circle-2", "bg-emerald-50", "text-emerald-700")}
        ${kpi("Active Loans", activeLoans.length, "book-open", "bg-gold-100", "text-gold-600")}
        ${kpi("Overdue Loans", overdueLoans.length, "alert-triangle", "bg-rose-50", "text-rose-700")}
        ${kpi("Digital E-Books", state.digital.length, "file-text", "bg-indigo-50", "text-indigo-700")}
        ${kpi("Registered Members", state.members.length, "users", "bg-sky-50", "text-sky-700")}
        ${kpi("Unpaid Fines", formatCurrency(unpaidFines, state.settings.khr_rate).usd, "wallet", "bg-amber-50", "text-amber-700")}
      </div>

      <!-- Analytics Charts -->
      <div class="grid lg:grid-cols-12 gap-6 mb-6">
        <div class="lg:col-span-5 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
          <div class="flex items-center justify-between mb-4">
            <h3 class="font-display font-bold text-base text-navy-900">Physical Inventory Status</h3>
            <span class="text-[11px] font-medium text-slate-500">${state.copies.length} total</span>
          </div>
          <div class="max-h-64 flex justify-center"><canvas id="chart-copies"></canvas></div>
        </div>
        <div class="lg:col-span-7 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
          <div class="flex items-center justify-between mb-4">
            <h3 class="font-display font-bold text-base text-navy-900">Catalog Distribution by Category</h3>
            <span class="text-[11px] font-medium text-slate-500">Top 7 subjects</span>
          </div>
          <canvas id="chart-cats" height="175"></canvas>
        </div>
      </div>

      <!-- Recent Borrowing Activity & Overdue Alerts -->
      <div class="grid lg:grid-cols-12 gap-6">
        <div class="lg:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 class="font-display font-bold text-base text-navy-900">Recent Borrowing Transactions</h3>
            <button type="button" data-quick-tab="circulation" class="text-xs font-semibold text-navy-900 hover:text-gold-600">Manage All →</button>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-xs">
              <thead class="bg-slate-50 text-slate-600 border-b"><tr><th class="p-3 text-left">Txn</th><th class="p-3 text-left">Member</th><th class="p-3 text-left">Due Date</th><th class="p-3 text-left">Status</th></tr></thead>
              <tbody>
                ${state.txns.slice(0, 6).map((t) => {
                  const mem = state.members.find((m) => m.id === t.member_id);
                  const isBorrowed = String(t.status).toLowerCase() === "borrowed";
                  return `<tr class="border-t border-slate-100 hover:bg-slate-50">
                    <td class="p-3 font-mono font-semibold">${escapeHtml(t.txn_code)}</td>
                    <td class="p-3 font-medium text-navy-900">${escapeHtml(mem?.name_en || "Member")}</td>
                    <td class="p-3">${formatDate(t.due_date)}</td>
                    <td class="p-3"><span class="px-2.5 py-0.5 rounded-full font-semibold ${isBorrowed ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}">${escapeHtml(t.status)}</span></td>
                  </tr>`;
                }).join("") || `<tr><td colspan="4" class="p-6 text-center text-slate-500">No borrowing activity recorded yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="lg:col-span-4 bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <h3 class="font-display font-bold text-base text-navy-900 mb-3">Attention Needed</h3>
          <div class="space-y-2.5 text-xs">
            <div class="p-3 rounded-xl ${overdueLoans.length ? "bg-rose-50 border border-rose-200 text-rose-800" : "bg-emerald-50 border border-emerald-200 text-emerald-800"}">
              <div class="font-bold">${overdueLoans.length} Overdue Loan${overdueLoans.length === 1 ? "" : "s"}</div>
              <div class="mt-0.5 opacity-85">${overdueLoans.length ? "Follow up with borrowers in Circulation." : "All borrowed books are within due dates."}</div>
            </div>
            <div class="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
              <div class="font-bold">${state.reservations.filter((r) => String(r.status).toLowerCase() === "pending").length} Pending Reservation(s)</div>
              <div class="mt-0.5 opacity-85">Review holds and prepare books for pickup.</div>
            </div>
            <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
              <div class="font-bold">${state.deleted.length} Item(s) in Recycle Bin</div>
              <div class="mt-0.5 opacity-85">Soft-deleted records can be restored anytime.</div>
            </div>
          </div>
        </div>
      </div>
    `;

    el.querySelectorAll("[data-quick-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.quickTab));
    });

    if (window.Chart) {
      const statusCounts = {};
      state.copies.forEach((c) => { const s = c.status || "Available"; statusCounts[s] = (statusCounts[s] || 0) + 1; });
      charts.push(new Chart(document.getElementById("chart-copies"), {
        type: "doughnut",
        data: {
          labels: Object.keys(statusCounts).length ? Object.keys(statusCounts) : ["No Copies"],
          datasets: [{ data: Object.values(statusCounts).length ? Object.values(statusCounts) : [1], backgroundColor: ["#0f2942", "#c59b27", "#1e4a73", "#dc2626", "#64748b"], borderWidth: 0 }]
        },
        options: { cutout: "66%", plugins: { legend: { position: "bottom" } } }
      }));

      const catCounts = {};
      activeBooks.forEach((b) => { const c = b.category || "Uncategorized"; catCounts[c] = (catCounts[c] || 0) + 1; });
      const topCats = Object.entries(catCounts).sort((a, b) => b[1] - a[1]).slice(0, 7);
      charts.push(new Chart(document.getElementById("chart-cats"), {
        type: "bar",
        data: {
          labels: topCats.map((x) => x[0]),
          datasets: [{ label: "Titles", data: topCats.map((x) => x[1]), backgroundColor: "#0f2942", hoverBackgroundColor: "#c59b27", borderRadius: 8 }]
        },
        options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } }
      }));
    }
  }

  function renderCatalog(el) {
    const activeBooks = state.books.filter((b) => !b.archived);
    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div class="text-sm text-slate-600">${activeBooks.length} active catalog titles (${state.books.length - activeBooks.length} archived)</div>
        <div class="flex flex-wrap gap-2">
          <button type="button" id="btn-add-book" class="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold">+ Add Book</button>
          <button type="button" id="btn-import-csv" class="px-4 py-2 rounded-lg bg-gold-500 hover:bg-gold-400 text-navy-950 text-xs font-semibold">Import CSV</button>
          <button type="button" id="btn-export-books" class="px-4 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold">Export CSV</button>
        </div>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b border-slate-200 text-slate-700">
            <tr><th class="p-3 text-left">Book ID</th><th class="p-3 text-left">ISBN</th><th class="p-3 text-left">Title</th><th class="p-3 text-left">Author</th><th class="p-3 text-left">Category</th><th class="p-3 text-left">Year</th><th class="p-3 text-right">Actions</th></tr>
          </thead>
          <tbody>
            ${activeBooks.map((b) => `
              <tr class="border-t border-slate-100 hover:bg-slate-50">
                <td class="p-3 font-mono font-semibold text-navy-900">${escapeHtml(b.book_code || "—")}</td>
                <td class="p-3 font-mono">${escapeHtml(b.isbn || "—")}</td>
                <td class="p-3 font-semibold text-navy-900">${escapeHtml(b.title)}</td>
                <td class="p-3">${escapeHtml(b.author || "—")}</td>
                <td class="p-3">${escapeHtml(b.category || "—")}</td>
                <td class="p-3">${escapeHtml(b.pub_year || "—")}</td>
                <td class="p-3 text-right whitespace-nowrap">
                  <button type="button" data-del-book="${escapeHtml(b.id)}" class="px-2 py-1 rounded bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold">Archive</button>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;

    el.querySelector("#btn-add-book").addEventListener("click", () => {
      const nextBookId = `DAL-B-${String(state.books.length + 1).padStart(5, "0")}`;
      const savedAiKey = localStorage.getItem("dal_gemini_api_key") || "";
      openModal("Add New Book (ISBN Lookup + AI Assistant)", `
        <div class="mb-4 p-3.5 rounded-xl bg-navy-50 border border-navy-100 text-xs space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="font-bold text-navy-900">1. Auto-Fill Bibliographic Info by ISBN</span>
            <button type="button" id="toggle-ai-key-btn" class="text-[11px] font-semibold text-gold-600 hover:underline">AI Key Settings</button>
          </div>
          <div id="ai-key-panel" class="hidden p-2.5 rounded-lg bg-white border border-slate-200 space-y-1.5">
            <label class="text-[11px] font-semibold text-slate-700">Optional Gemini API Key (saved only in this browser, never uploaded to GitHub):</label>
            <div class="flex gap-2">
              <input id="ai-api-key-input" type="password" value="${escapeHtml(savedAiKey)}" placeholder="AIza..." class="flex-1 px-2.5 py-1.5 border rounded-lg text-xs font-mono"/>
              <button type="button" id="save-ai-key-btn" class="px-3 py-1.5 rounded-lg bg-navy-900 text-white font-semibold">Save</button>
            </div>
          </div>
          <div class="flex flex-wrap gap-2">
            <input id="isbn-lookup-input" type="text" placeholder="Enter ISBN-10 or ISBN-13 (e.g., 9780262046305)" class="flex-1 min-w-[180px] px-3 py-2 border border-slate-300 rounded-lg bg-white font-mono"/>
            <button type="button" id="isbn-lookup-btn" class="px-3.5 py-2 rounded-lg bg-gold-500 hover:bg-gold-400 text-navy-950 font-bold whitespace-nowrap">Search ISBN</button>
            <button type="button" id="ai-enrich-btn" class="px-3.5 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold whitespace-nowrap">AI Enrich</button>
          </div>
          <div id="isbn-lookup-status" class="text-[11px] text-slate-600">Free ISBN lookup uses Open Library &amp; Google Books. <strong>AI Enrich</strong> adds Khmer title, summary, keywords &amp; call number.</div>
        </div>
        <form id="new-book-form" class="grid sm:grid-cols-2 gap-3 text-xs">
          <div><label class="font-semibold">Book ID *</label><input name="book_code" required value="${escapeHtml(nextBookId)}" class="w-full mt-1 px-3 py-2 border rounded-lg font-mono bg-slate-50"/></div>
          <div><label class="font-semibold">ISBN</label><input name="isbn" class="w-full mt-1 px-3 py-2 border rounded-lg font-mono"/></div>
          <div class="sm:col-span-2"><label class="font-semibold">Title (English) *</label><input name="title" required class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div class="sm:col-span-2"><label class="font-semibold">Title (Khmer)</label><input name="title_kh" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Author *</label><input name="author" required class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Co-Author(s)</label><input name="co_author" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Category</label><input name="category" placeholder="e.g., History, Computer Science" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Language</label><select name="language" class="w-full mt-1 px-3 py-2 border rounded-lg"><option>English</option><option>Khmer</option><option>French</option></select></div>
          <div><label class="font-semibold">Publisher</label><input name="publisher" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Publication Year</label><input name="pub_year" type="number" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Edition</label><input name="edition" placeholder="e.g., 4th Edition" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Pages</label><input name="page_count" type="number" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Call Number</label><input name="call_number" placeholder="e.g., QA76.6 .C66" class="w-full mt-1 px-3 py-2 border rounded-lg font-mono"/></div>
          <div><label class="font-semibold">Shelf Location</label><input name="shelf_location" placeholder="e.g., Floor 2 · Shelf B3" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div class="sm:col-span-2"><label class="font-semibold">Keywords</label><input name="keywords" placeholder="comma, separated, keywords" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div class="sm:col-span-2"><label class="font-semibold">Cover Image URL (optional)</label><input name="cover_url" type="url" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div class="sm:col-span-2"><label class="font-semibold">Description / Abstract</label><textarea name="description" rows="2" class="w-full mt-1 px-3 py-2 border rounded-lg"></textarea></div>
          <div class="sm:col-span-2 pt-2"><button type="submit" class="w-full py-2.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold">Save Book Record</button></div>
        </form>
      `);

      const form = document.getElementById("new-book-form");
      const lookupInput = document.getElementById("isbn-lookup-input");
      const lookupBtn = document.getElementById("isbn-lookup-btn");
      const aiBtn = document.getElementById("ai-enrich-btn");
      const statusEl = document.getElementById("isbn-lookup-status");

      document.getElementById("toggle-ai-key-btn").addEventListener("click", () => {
        document.getElementById("ai-key-panel").classList.toggle("hidden");
      });
      document.getElementById("save-ai-key-btn").addEventListener("click", () => {
        const val = document.getElementById("ai-api-key-input").value.trim();
        if (val) localStorage.setItem("dal_gemini_api_key", val);
        else localStorage.removeItem("dal_gemini_api_key");
        showToast(val ? "Gemini API key saved in this browser." : "AI API key cleared.", "success");
      });

      async function lookupIsbn() {
        const clean = lookupInput.value.replace(/[^0-9Xx]/g, "");
        if (clean.length < 10) {
          statusEl.className = "text-[11px] text-amber-700 font-semibold";
          statusEl.textContent = "Please enter a valid 10- or 13-digit ISBN.";
          return;
        }
        lookupBtn.disabled = true;
        statusEl.className = "text-[11px] text-navy-900";
        statusEl.textContent = `Searching bibliographic databases for ISBN ${clean}...`;

        let found = null;
        try {
          const olRes = await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(clean)}&format=json&jscmd=data`);
          if (olRes.ok) {
            const olData = await olRes.json();
            const item = olData[`ISBN:${clean}`];
            if (item) {
              const yearMatch = String(item.publish_date || "").match(/\d{4}/);
              const authors = (item.authors || []).map((a) => a.name);
              found = {
                source: "Open Library",
                title: item.title || "",
                author: authors[0] || "",
                co_author: authors.slice(1).join(", "),
                publisher: (item.publishers || []).map((p) => p.name).join(", "),
                pub_year: yearMatch ? yearMatch[0] : "",
                page_count: item.number_of_pages || "",
                category: (item.subjects || []).slice(0, 1).map((s) => s.name).join(""),
                keywords: (item.subjects || []).slice(0, 5).map((s) => s.name).join(", "),
                cover_url: item.cover?.large || item.cover?.medium || "",
                description: typeof item.notes === "string" ? item.notes : (item.subtitle || "")
              };
            }
          }
          if (!found) {
            const gbRes = await fetch(`https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(clean)}`);
            if (gbRes.ok) {
              const gbData = await gbRes.json();
              const info = gbData.items?.[0]?.volumeInfo;
              if (info) {
                const yearMatch = String(info.publishedDate || "").match(/\d{4}/);
                const authors = info.authors || [];
                found = {
                  source: "Google Books",
                  title: info.title || "",
                  author: authors[0] || "",
                  co_author: authors.slice(1).join(", "),
                  publisher: info.publisher || "",
                  pub_year: yearMatch ? yearMatch[0] : "",
                  page_count: info.pageCount || "",
                  category: (info.categories || [])[0] || "",
                  keywords: (info.categories || []).join(", "),
                  cover_url: (info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || "").replace(/^http:/, "https:"),
                  description: info.description || "",
                  lang: info.language === "km" ? "Khmer" : info.language === "fr" ? "French" : "English"
                };
              }
            }
          }
        } catch (err) {
          statusEl.className = "text-[11px] text-rose-700 font-semibold";
          statusEl.textContent = `Lookup error: ${err.message}. Enter details manually below.`;
          lookupBtn.disabled = false;
          return;
        }
        lookupBtn.disabled = false;
        if (!found) {
          statusEl.className = "text-[11px] text-amber-700 font-semibold";
          statusEl.textContent = `No external match found for ISBN ${clean}. Enter details manually or try AI Enrich.`;
          form.elements.isbn.value = clean;
          return;
        }
        form.elements.isbn.value = clean;
        ["title", "author", "co_author", "publisher", "pub_year", "page_count", "category", "keywords", "cover_url", "description"].forEach((k) => {
          if (found[k] && form.elements[k]) form.elements[k].value = found[k];
        });
        if (found.lang) form.elements.language.value = found.lang;

        const isDup = state.books.some((b) => String(b.isbn || "").replace(/[^0-9Xx]/g, "") === clean && !b.archived);
        statusEl.className = isDup ? "text-[11px] text-amber-700 font-semibold" : "text-[11px] text-emerald-700 font-semibold";
        statusEl.textContent = isDup
          ? `Found via ${found.source}, but this ISBN already exists in your catalog!`
          : `Auto-filled from ${found.source}! Click "AI Enrich" to add Khmer title, call number & keywords.`;
      }

      async function aiEnrich() {
        const key = (localStorage.getItem("dal_gemini_api_key") || "").trim();
        if (!key) {
          document.getElementById("ai-key-panel").classList.remove("hidden");
          statusEl.className = "text-[11px] text-amber-700 font-semibold";
          statusEl.textContent = "Paste your free Gemini API key above and click Save to enable AI cataloging.";
          return;
        }
        const title = form.elements.title.value.trim() || lookupInput.value.trim();
        if (!title) {
          statusEl.className = "text-[11px] text-amber-700 font-semibold";
          statusEl.textContent = "Enter a book Title or ISBN first.";
          return;
        }
        aiBtn.disabled = true;
        statusEl.className = "text-[11px] text-navy-900";
        statusEl.textContent = "AI is generating Khmer title, category, call number, keywords & description...";
        try {
          const prompt = `You are a professional academic librarian. Return ONLY valid JSON (no markdown) with keys: title_kh, category, call_number, keywords, description for this book: Title="${title}", Author="${form.elements.author.value}", ISBN="${form.elements.isbn.value || lookupInput.value}".`;
          const models = ["gemini-3.5-flash-lite", "gemini-3.8-flash"];
          let data = null;
          let lastErr = "";
          for (const model of models) {
            const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json" } })
            });
            if (res.ok) {
              data = await res.json();
              break;
            }
            const errJson = await res.json().catch(() => ({}));
            lastErr = errJson.error?.message || `HTTP ${res.status}`;
            if (res.status !== 404) break;
          }
          if (!data) throw new Error(lastErr || "AI request failed");
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
          const ai = JSON.parse(text);
          if (ai.title_kh && !form.elements.title_kh.value) form.elements.title_kh.value = ai.title_kh;
          if (ai.category && !form.elements.category.value) form.elements.category.value = ai.category;
          if (ai.call_number && !form.elements.call_number.value) form.elements.call_number.value = ai.call_number;
          if (ai.keywords && !form.elements.keywords.value) form.elements.keywords.value = ai.keywords;
          if (ai.description && !form.elements.description.value) form.elements.description.value = ai.description;
          statusEl.className = "text-[11px] text-emerald-700 font-semibold";
          statusEl.textContent = "AI enrichment complete! Review and click Save Book Record.";
        } catch (err) {
          statusEl.className = "text-[11px] text-rose-700 font-semibold";
          statusEl.textContent = `AI request failed (${err.message}). Check your API key or network.`;
        } finally {
          aiBtn.disabled = false;
        }
      }

      lookupBtn.addEventListener("click", lookupIsbn);
      lookupInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); lookupIsbn(); } });
      aiBtn.addEventListener("click", aiEnrich);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const payload = Object.fromEntries(fd.entries());
        if (payload.isbn && state.books.some((b) => b.isbn === payload.isbn && !b.archived)) {
          showToast("Warning: Duplicate ISBN already exists in catalog.", "warning");
        }
        payload.pub_year = payload.pub_year ? Number(payload.pub_year) : null;
        payload.page_count = payload.page_count ? Number(payload.page_count) : null;
        if (!payload.book_code) payload.book_code = nextBookId;
        payload.archived = false;
        try {
          const { error } = await api.getClient().from("books").insert(payload);
          if (error) throw error;
          await api.logAudit("BOOK_CREATE", payload.book_code, payload.title);
          showToast(`Book ${payload.book_code} added to catalog.`, "success");
          closeModal();
          await loadAllData();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    el.querySelector("#btn-import-csv").addEventListener("click", () => {
      openModal("Bulk Import Books (RFC-4180 CSV)", `
        <p class="text-xs text-slate-600 mb-3">Headers supported: <code>title,title_kh,author,isbn,publisher,pub_year,language,category,call_number,shelf_location</code>. Quoted commas are safely parsed.</p>
        <input type="file" id="csv-file-input" accept=".csv,text/csv" class="block w-full text-xs mb-3"/>
        <div id="csv-preview" class="text-xs text-slate-500"></div>
      `);
      document.getElementById("csv-file-input").addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const text = await file.text();
        const { records } = parseCsv(text);
        if (!records.length) { showToast("No valid rows found in CSV.", "warning"); return; }
        const preview = document.getElementById("csv-preview");
        preview.innerHTML = `<div class="mb-3 font-semibold text-navy-900">Parsed ${records.length} rows ready for import.</div>
          <button type="button" id="confirm-csv-import" class="px-4 py-2 rounded-lg bg-navy-900 text-white font-semibold">Import All Rows</button>`;
        preview.querySelector("#confirm-csv-import").addEventListener("click", async () => {
          const rows = records.map((r, i) => ({
            book_code: `DAL-B-${String(Date.now()).slice(-5)}${i}`,
            title: r.title || "Untitled",
            title_kh: r.title_kh || null,
            author: r.author || null,
            isbn: r.isbn || null,
            publisher: r.publisher || null,
            pub_year: r.pub_year ? Number(r.pub_year) : null,
            language: r.language || "English",
            category: r.category || "General",
            call_number: r.call_number || null,
            shelf_location: r.shelf_location || null,
            archived: false
          }));
          const { error } = await api.getClient().from("books").insert(rows);
          if (error) { showToast(error.message, "error"); return; }
          await api.logAudit("BOOK_BULK_IMPORT", `${rows.length} rows`, file.name);
          showToast(`Imported ${rows.length} books.`, "success");
          closeModal();
          await loadAllData();
        });
      });
    });

    el.querySelector("#btn-export-books").addEventListener("click", () => exportCsv("digital-angkor-catalog.csv", activeBooks));
    el.querySelectorAll("[data-del-book]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const book = state.books.find((b) => b.id === btn.dataset.delBook);
        if (!book || !confirm(`Move "${book.title}" to Recycle Bin / Archive?`)) return;
        try {
          await api.softDelete("books", book, "Archived from catalog");
          showToast("Book moved to Recycle Bin.", "success");
          await loadAllData();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function renderCopies(el) {
    el.innerHTML = `
      <div class="flex items-center justify-between mb-4">
        <span class="text-sm text-slate-600">${state.copies.length} physical copies registered</span>
        <button type="button" id="btn-add-copy" class="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold">+ Register Copy</button>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b text-slate-700">
            <tr><th class="p-3 text-left">Accession No</th><th class="p-3 text-left">Barcode</th><th class="p-3 text-left">Book</th><th class="p-3 text-left">Location</th><th class="p-3 text-left">Status</th><th class="p-3 text-right">Label</th></tr>
          </thead>
          <tbody>
            ${state.copies.map((c) => {
              const book = state.books.find((b) => b.id === c.book_id);
              return `<tr class="border-t border-slate-100">
                <td class="p-3 font-mono">${escapeHtml(c.accession_no)}</td>
                <td class="p-3 font-mono">${escapeHtml(c.barcode)}</td>
                <td class="p-3 font-medium">${escapeHtml(book?.title || c.book_id)}</td>
                <td class="p-3">${escapeHtml(c.location || "—")}</td>
                <td class="p-3 font-semibold">${escapeHtml(c.status)}</td>
                <td class="p-3 text-right"><button type="button" data-print-barcode="${escapeHtml(c.barcode)}" data-book-title="${escapeHtml(book?.title || "")}" class="px-2 py-1 rounded bg-navy-50 text-navy-900 font-semibold">Barcode</button></td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;

    el.querySelector("#btn-add-copy").addEventListener("click", () => {
      const nextAcc = generateAccessionNo(state.copies.length + 1);
      openModal("Register Physical Copy", `
        <form id="new-copy-form" class="space-y-3 text-xs">
          <div><label class="font-semibold">Book *</label>
            <select name="book_id" required class="w-full mt-1 px-3 py-2 border rounded-lg">
              ${state.books.filter((b) => !b.archived).map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.title)}</option>`).join("")}
            </select>
          </div>
          <div class="grid sm:grid-cols-2 gap-3">
            <div><label class="font-semibold">Accession No</label><input name="accession_no" value="${escapeHtml(nextAcc)}" required class="w-full mt-1 px-3 py-2 border rounded-lg font-mono"/></div>
            <div><label class="font-semibold">Barcode</label><input name="barcode" value="${escapeHtml(nextAcc)}" required class="w-full mt-1 px-3 py-2 border rounded-lg font-mono"/></div>
            <div><label class="font-semibold">Shelf Location</label><input name="location" placeholder="A1-Shelf-2" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
            <div><label class="font-semibold">Status</label><select name="status" class="w-full mt-1 px-3 py-2 border rounded-lg"><option>Available</option><option>Under Repair</option><option>Damaged</option><option>Lost</option></select></div>
          </div>
          <button type="submit" class="w-full py-2.5 rounded-lg bg-navy-900 text-white font-semibold">Register Copy</button>
        </form>
      `);
      document.getElementById("new-copy-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = Object.fromEntries(new FormData(e.target).entries());
        const { error } = await api.getClient().from("book_copies").insert(payload);
        if (error) { showToast(error.message, "error"); return; }
        await api.logAudit("COPY_CREATE", payload.accession_no, payload.barcode);
        showToast("Physical copy registered.", "success");
        closeModal();
        await loadAllData();
      });
    });

    el.querySelectorAll("[data-print-barcode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openModal("Printable Barcode Label", `
          <div class="printable-area text-center p-4 border rounded-xl">
            <div class="text-xs font-bold text-navy-900 mb-1">Digital Angkor Library</div>
            <div class="text-[11px] text-slate-600 mb-2">${escapeHtml(btn.dataset.bookTitle)}</div>
            <div class="flex justify-center">${generateBarcodeSvg(btn.dataset.printBarcode, 260, 56)}</div>
          </div>
          <button type="button" onclick="window.print()" class="mt-4 w-full py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold no-print">Print Label</button>
        `);
      });
    });
  }

  function renderDigital(el) {
    el.innerHTML = `
      <div class="flex items-center justify-between mb-4">
        <span class="text-sm text-slate-600">${state.digital.length} digital e-books &amp; resources</span>
        <button type="button" id="btn-add-digital" class="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold">+ Add E-Book / Upload PDF</button>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b text-slate-700">
            <tr><th class="p-3 text-left">Title</th><th class="p-3 text-left">Category</th><th class="p-3 text-left">Access</th><th class="p-3 text-left">Storage</th><th class="p-3 text-right">Actions</th></tr>
          </thead>
          <tbody>
            ${state.digital.map((d) => `<tr class="border-t border-slate-100">
              <td class="p-3 font-semibold text-navy-900">${escapeHtml(d.title)}</td>
              <td class="p-3">${escapeHtml(d.category || "—")}</td>
              <td class="p-3">${escapeHtml(d.access_level || "Public")}</td>
              <td class="p-3">${d.storage_path ? "Supabase Storage" : "External URL"}</td>
              <td class="p-3 text-right space-x-1">
                <button type="button" data-preview-pdf="${escapeHtml(d.id)}" class="px-2 py-1 rounded bg-navy-50 text-navy-900 font-semibold">Read</button>
                <button type="button" data-del-digital="${escapeHtml(d.id)}" class="px-2 py-1 rounded bg-rose-50 text-rose-700 font-semibold">Delete</button>
              </td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
    `;

    el.querySelector("#btn-add-digital").addEventListener("click", () => {
      openModal("Add Digital Resource / Upload PDF", `
        <form id="new-digital-form" class="space-y-3 text-xs">
          <div><label class="font-semibold">Title *</label><input name="title" required class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div class="grid sm:grid-cols-2 gap-3">
            <div><label class="font-semibold">Category</label><input name="category" placeholder="E-Book" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
            <div><label class="font-semibold">Access Level</label><select name="access_level" class="w-full mt-1 px-3 py-2 border rounded-lg"><option>Public</option><option>Members Only</option><option>Restricted</option><option>Admin Only</option></select></div>
          </div>
          <div><label class="font-semibold">Link to Catalog Book (optional)</label>
            <select name="book_id" class="w-full mt-1 px-3 py-2 border rounded-lg">
              <option value="">— Standalone Resource —</option>
              ${state.books.filter((b) => !b.archived).map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.title)}</option>`).join("")}
            </select>
          </div>
          <div><label class="font-semibold">Upload PDF File (stored privately in Supabase Storage)</label><input id="digital-pdf-file" type="file" accept="application/pdf" class="w-full mt-1 text-xs"/></div>
          <div><label class="font-semibold">Or External PDF URL</label><input name="resource_url" type="url" placeholder="https://..." class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Description</label><textarea name="description" rows="2" class="w-full mt-1 px-3 py-2 border rounded-lg"></textarea></div>
          <label class="flex items-center gap-2"><input type="checkbox" name="allow_download" /> Allow authorized download button</label>
          <button type="submit" class="w-full py-2.5 rounded-lg bg-navy-900 text-white font-semibold">Save Digital Resource</button>
        </form>
      `);
      document.getElementById("new-digital-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const file = document.getElementById("digital-pdf-file").files?.[0];
        let storagePath = null;
        try {
          if (file) {
            const safeName = `${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
            const { error: upErr } = await api.getClient().storage
              .from(window.LMS_CONFIG.STORAGE_BUCKET_EBOOKS || "ebooks")
              .upload(safeName, file, { contentType: "application/pdf" });
            if (upErr) throw upErr;
            storagePath = safeName;
          }
          const payload = {
            title: fd.get("title"),
            category: fd.get("category") || "E-Book",
            access_level: fd.get("access_level") || "Public",
            book_id: fd.get("book_id") || null,
            resource_url: fd.get("resource_url") || null,
            storage_path: storagePath,
            file_format: "PDF",
            file_size_bytes: file ? file.size : null,
            allow_download: fd.get("allow_download") === "on",
            allow_online_reading: true,
            description: fd.get("description") || null
          };
          const { error } = await api.getClient().from("digital_resources").insert(payload);
          if (error) throw error;
          showToast("Digital resource saved.", "success");
          closeModal();
          await loadAllData();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    el.querySelectorAll("[data-preview-pdf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const res = state.digital.find((d) => d.id === btn.dataset.previewPdf);
        if (res) window.LMSPdfReader.open(res);
      });
    });
    el.querySelectorAll("[data-del-digital]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const res = state.digital.find((d) => d.id === btn.dataset.delDigital);
        if (!res || !confirm(`Move "${res.title}" to Recycle Bin?`)) return;
        try {
          await api.softDelete("digital_resources", res, "Removed digital resource");
          showToast("Moved to Recycle Bin.", "success");
          await loadAllData();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function renderCirculation(el) {
    el.innerHTML = `
      <div class="grid lg:grid-cols-12 gap-6">
        <div class="lg:col-span-5 bg-white p-6 rounded-2xl border border-slate-200 shadow-sm h-fit space-y-4">
          <h3 class="font-display font-bold text-base text-navy-900">Quick Checkout (Search ID &amp; Scan Barcode)</h3>
          <form id="checkout-form" class="space-y-4 text-xs">
            <div>
              <label class="font-semibold text-slate-700">1. Search Member (Name or ID Card / Code)</label>
              <input id="circ-member-search" type="search" placeholder="Type member name or DAL-M-..." class="w-full mt-1 px-3 py-2 border border-slate-300 rounded-xl"/>
              <select id="circ-member-select" name="member_id" required class="w-full mt-2 px-3 py-2 border border-slate-300 rounded-xl bg-slate-50"></select>
            </div>
            <div>
              <label class="font-semibold text-slate-700">2. Scan or Enter Book Barcode</label>
              <input id="circ-barcode-input" type="text" placeholder="Scan barcode (e.g., DAL-2026-00001)" required class="w-full mt-1 px-3 py-2.5 border-2 border-navy-200 focus:border-navy-700 rounded-xl font-mono text-sm"/>
              <div id="circ-barcode-match" class="mt-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-500">Enter or scan a copy barcode to match the book.</div>
              <input type="hidden" id="circ-copy-id" name="copy_id" />
            </div>
            <button type="submit" class="w-full py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-semibold transition">Check Out Book</button>
          </form>
        </div>
        <div class="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h3 class="font-display font-bold text-sm text-navy-900">All Loans &amp; Returns (${state.txns.length})</h3>
            <input id="circ-txn-search" type="search" placeholder="Filter loans..." class="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"/>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-xs">
              <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Txn</th><th class="p-3 text-left">Member</th><th class="p-3 text-left">Barcode</th><th class="p-3 text-left">Due Date</th><th class="p-3 text-left">Status</th><th class="p-3 text-right">Return</th></tr></thead>
              <tbody id="circ-txn-tbody"></tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    const memSearch = el.querySelector("#circ-member-search");
    const memSelect = el.querySelector("#circ-member-select");
    const barcodeInput = el.querySelector("#circ-barcode-input");
    const barcodeMatch = el.querySelector("#circ-barcode-match");
    const copyIdInput = el.querySelector("#circ-copy-id");
    const txnSearch = el.querySelector("#circ-txn-search");
    const txnTbody = el.querySelector("#circ-txn-tbody");

    function populateMembers() {
      const q = memSearch.value.trim().toLowerCase();
      const filtered = state.members.filter((m) =>
        `${m.name_en || ""} ${m.name_kh || ""} ${m.membership_code || ""} ${m.student_staff_id || ""}`.toLowerCase().includes(q)
      );
      memSelect.innerHTML = filtered.length
        ? filtered.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.membership_code)} — ${escapeHtml(m.name_en)}${m.student_staff_id ? ` (${escapeHtml(m.student_staff_id)})` : ""}</option>`).join("")
        : `<option value="">No matching member found</option>`;
    }

    function matchBarcode() {
      const code = barcodeInput.value.trim().toLowerCase();
      copyIdInput.value = "";
      if (!code) {
        barcodeMatch.className = "mt-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-500";
        barcodeMatch.textContent = "Enter or scan a copy barcode to match the book.";
        return;
      }
      const copy = state.copies.find((c) => String(c.barcode || "").toLowerCase() === code || String(c.accession_no || "").toLowerCase() === code);
      if (!copy) {
        barcodeMatch.className = "mt-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold";
        barcodeMatch.textContent = `No physical copy found for barcode "${barcodeInput.value.trim()}".`;
        return;
      }
      const bk = state.books.find((b) => b.id === copy.book_id);
      const isAvail = String(copy.status || "").toLowerCase() === "available";
      copyIdInput.value = isAvail ? copy.id : "";
      barcodeMatch.className = isAvail
        ? "mt-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800"
        : "mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800";
      barcodeMatch.innerHTML = `<div class="font-bold">${escapeHtml(bk?.title || "Book")}</div><div>Copy: ${escapeHtml(copy.accession_no)} · Status: <strong>${escapeHtml(copy.status)}</strong></div>`;
    }

    function renderTxnRows() {
      const q = txnSearch.value.trim().toLowerCase();
      const rows = state.txns.filter((t) => {
        const mem = state.members.find((m) => m.id === t.member_id);
        const cp = state.copies.find((c) => c.id === t.copy_id);
        return `${t.txn_code || ""} ${mem?.name_en || ""} ${mem?.membership_code || ""} ${cp?.barcode || ""} ${t.status || ""}`.toLowerCase().includes(q);
      });
      txnTbody.innerHTML = rows.map((t) => {
        const mem = state.members.find((m) => m.id === t.member_id);
        const cp = state.copies.find((c) => c.id === t.copy_id);
        const isBorrowed = String(t.status).toLowerCase() === "borrowed";
        return `<tr class="border-t border-slate-100">
          <td class="p-3 font-mono">${escapeHtml(t.txn_code)}</td>
          <td class="p-3">${escapeHtml(mem?.name_en || "Member")}<div class="text-[10px] text-slate-400 font-mono">${escapeHtml(mem?.membership_code || "")}</div></td>
          <td class="p-3 font-mono">${escapeHtml(cp?.barcode || "—")}</td>
          <td class="p-3">${formatDate(t.due_date)}</td>
          <td class="p-3"><span class="px-2 py-0.5 rounded-full font-semibold ${isBorrowed ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}">${escapeHtml(t.status)}</span></td>
          <td class="p-3 text-right">${isBorrowed ? `<button type="button" data-return-txn="${escapeHtml(t.id)}" class="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold">Return</button>` : "—"}</td>
        </tr>`;
      }).join("") || `<tr><td colspan="6" class="p-6 text-center text-slate-500">No matching loans.</td></tr>`;

      txnTbody.querySelectorAll("[data-return-txn]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            const { error } = await api.getClient().rpc("return_book", { p_txn_id: btn.dataset.returnTxn, p_condition: "Good" });
            if (error) throw error;
            showToast("Book returned and copy marked available.", "success");
            await loadAllData();
          } catch (err) { showToast(err.message, "error"); }
        });
      });
    }

    memSearch.addEventListener("input", populateMembers);
    barcodeInput.addEventListener("input", matchBarcode);
    txnSearch.addEventListener("input", renderTxnRows);
    populateMembers();
    renderTxnRows();

    el.querySelector("#checkout-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      matchBarcode();
      if (!memSelect.value) { showToast("Please select a valid member.", "warning"); return; }
      if (!copyIdInput.value) { showToast("Please scan an Available book copy barcode.", "warning"); return; }
      try {
        const { error } = await api.getClient().rpc("checkout_book", {
          p_member_id: memSelect.value,
          p_copy_id: copyIdInput.value
        });
        if (error) throw error;
        showToast("Book checked out successfully.", "success");
        await loadAllData();
      } catch (err) { showToast(err.message, "error"); }
    });
  }

  function renderMembers(el) {
    el.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div class="flex items-center gap-3 flex-1 min-w-[240px]">
          <input id="member-search-input" type="search" placeholder="Search member by name, ID card, code, email, or phone..." class="flex-1 max-w-md px-3.5 py-2 text-xs border border-slate-300 rounded-xl bg-white"/>
          <span class="text-xs text-slate-500 whitespace-nowrap">${state.members.length} members</span>
        </div>
        <button type="button" id="btn-add-member" class="px-4 py-2 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold">+ Add Member</button>
      </div>
      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b text-slate-700">
            <tr><th class="p-3 text-left">Code / ID</th><th class="p-3 text-left">Name (EN / KH)</th><th class="p-3 text-left">Contact</th><th class="p-3 text-left">Type</th><th class="p-3 text-left">Status</th><th class="p-3 text-right">Actions</th></tr>
          </thead>
          <tbody id="members-tbody"></tbody>
        </table>
      </div>
    `;

    const tbody = el.querySelector("#members-tbody");
    const searchInput = el.querySelector("#member-search-input");

    function renderRows() {
      const q = searchInput.value.trim().toLowerCase();
      const rows = state.members.filter((m) =>
        `${m.membership_code || ""} ${m.student_staff_id || ""} ${m.name_en || ""} ${m.name_kh || ""} ${m.email || ""} ${m.phone || ""} ${m.member_type || ""} ${m.status || ""}`.toLowerCase().includes(q)
      );
      tbody.innerHTML = rows.length ? rows.map((m) => {
        const isActive = String(m.status || "Active").toLowerCase() === "active";
        return `<tr class="border-t border-slate-100 hover:bg-slate-50">
          <td class="p-3 font-mono font-semibold text-navy-900">${escapeHtml(m.membership_code)}${m.student_staff_id ? `<div class="text-[10px] text-slate-400">ID: ${escapeHtml(m.student_staff_id)}</div>` : ""}</td>
          <td class="p-3 font-semibold">${escapeHtml(m.name_en)}${m.name_kh ? `<div class="text-[11px] font-normal text-slate-500">${escapeHtml(m.name_kh)}</div>` : ""}</td>
          <td class="p-3">${escapeHtml(m.email || "—")}${m.phone ? `<div class="text-[10px] text-slate-400">${escapeHtml(m.phone)}</div>` : ""}</td>
          <td class="p-3">${escapeHtml(m.member_type || "Member")}</td>
          <td class="p-3"><span class="px-2 py-0.5 rounded-full font-semibold ${isActive ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}">${escapeHtml(m.status || "Active")}</span></td>
          <td class="p-3 text-right whitespace-nowrap space-x-1">
            <button type="button" data-member-edit="${escapeHtml(m.id)}" class="px-2 py-1 rounded bg-sky-50 text-sky-700 hover:bg-sky-100 font-semibold">Edit</button>
            <button type="button" data-member-history="${escapeHtml(m.id)}" class="px-2 py-1 rounded bg-gold-100 text-navy-900 hover:bg-gold-200 font-semibold">History</button>
            <button type="button" data-member-card="${escapeHtml(m.id)}" class="px-2 py-1 rounded bg-navy-50 text-navy-900 hover:bg-navy-100 font-semibold">Card</button>
            <button type="button" data-del-member="${escapeHtml(m.id)}" class="px-2 py-1 rounded bg-rose-50 text-rose-700 hover:bg-rose-100 font-semibold">Delete</button>
          </td>
        </tr>`;
      }).join("") : `<tr><td colspan="6" class="p-6 text-center text-slate-500">No matching members found.</td></tr>`;

      tbody.querySelectorAll("[data-member-edit]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const m = state.members.find((x) => x.id === btn.dataset.memberEdit);
          if (!m) return;
          openModal(`Update Member — ${m.membership_code}`, `
            <form id="edit-member-form" class="grid sm:grid-cols-2 gap-3 text-xs">
              <div><label class="font-semibold">Full Name (English) *</label><input name="name_en" required value="${escapeHtml(m.name_en || "")}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
              <div><label class="font-semibold">Full Name (Khmer)</label><input name="name_kh" value="${escapeHtml(m.name_kh || "")}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
              <div><label class="font-semibold">Student / Staff ID Card</label><input name="student_staff_id" value="${escapeHtml(m.student_staff_id || "")}" class="w-full mt-1 px-3 py-2 border rounded-lg font-mono"/></div>
              <div><label class="font-semibold">Email</label><input name="email" type="email" value="${escapeHtml(m.email || "")}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
              <div><label class="font-semibold">Phone</label><input name="phone" value="${escapeHtml(m.phone || "")}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
              <div><label class="font-semibold">Member Type</label><select name="member_type" class="w-full mt-1 px-3 py-2 border rounded-lg">
                ${["Student", "Faculty", "Staff", "General Reader"].map((t) => `<option ${m.member_type === t ? "selected" : ""}>${t}</option>`).join("")}
              </select></div>
              <div class="sm:col-span-2"><label class="font-semibold">Account Status</label><select name="status" class="w-full mt-1 px-3 py-2 border rounded-lg">
                ${["Active", "Suspended", "Inactive"].map((s) => `<option ${(m.status || "Active") === s ? "selected" : ""}>${s}</option>`).join("")}
              </select></div>
              <div class="sm:col-span-2 pt-2"><button type="submit" class="w-full py-2.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white font-semibold">Save Member Changes</button></div>
            </form>
          `);
          document.getElementById("edit-member-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            const payload = Object.fromEntries(new FormData(e.target).entries());
            const { error } = await api.getClient().from("members").update(payload).eq("id", m.id);
            if (error) { showToast(error.message, "error"); return; }
            await api.logAudit("MEMBER_UPDATE", m.membership_code, payload.name_en);
            showToast("Member information updated.", "success");
            closeModal();
            await loadAllData();
          });
        });
      });

      tbody.querySelectorAll("[data-member-history]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const m = state.members.find((x) => x.id === btn.dataset.memberHistory);
          if (!m) return;
          const mTxns = state.txns.filter((t) => t.member_id === m.id);
          const mResvs = state.reservations.filter((r) => r.member_id === m.id);
          const mFines = state.fines.filter((f) => f.member_id === m.id);
          openModal(`Member History — ${m.name_en}`, `
            <div class="space-y-4 text-xs">
              <div class="grid sm:grid-cols-2 gap-3 p-4 rounded-xl bg-navy-50 border border-navy-100">
                <div><span class="text-slate-500">Name (EN/KH):</span> <strong>${escapeHtml(m.name_en)}</strong> ${m.name_kh ? `/ ${escapeHtml(m.name_kh)}` : ""}</div>
                <div><span class="text-slate-500">Member Code:</span> <strong class="font-mono">${escapeHtml(m.membership_code)}</strong></div>
                <div><span class="text-slate-500">Email:</span> ${escapeHtml(m.email || "—")}</div>
                <div><span class="text-slate-500">Phone:</span> ${escapeHtml(m.phone || "—")}</div>
                <div><span class="text-slate-500">Type:</span> ${escapeHtml(m.member_type || "Member")}</div>
                <div><span class="text-slate-500">Status:</span> <strong>${escapeHtml(m.status || "Active")}</strong></div>
              </div>
              <div>
                <h4 class="font-bold text-navy-900 mb-2">Borrowing &amp; Loan History (${mTxns.length})</h4>
                ${mTxns.length ? `<table class="w-full border border-slate-200"><thead class="bg-slate-50"><tr><th class="p-2 text-left">Txn</th><th class="p-2 text-left">Book</th><th class="p-2 text-left">Due</th><th class="p-2 text-left">Status</th></tr></thead><tbody>
                  ${mTxns.map((t) => {
                    const bk = state.books.find((b) => b.id === t.book_id);
                    return `<tr class="border-t"><td class="p-2 font-mono">${escapeHtml(t.txn_code)}</td><td class="p-2">${escapeHtml(bk?.title || "Book")}</td><td class="p-2">${formatDate(t.due_date)}</td><td class="p-2 font-semibold">${escapeHtml(t.status)}</td></tr>`;
                  }).join("")}
                </tbody></table>` : `<p class="text-slate-500">No borrowing history yet.</p>`}
              </div>
              <div class="grid sm:grid-cols-2 gap-3">
                <div class="p-3 rounded-xl bg-slate-50 border"><strong>Reservations (${mResvs.length})</strong><div class="mt-1 text-slate-600">${mResvs.length ? mResvs.map((r) => `${escapeHtml(r.status)} (${formatDate(r.request_date)})`).join(", ") : "None"}</div></div>
                <div class="p-3 rounded-xl bg-slate-50 border"><strong>Fines (${mFines.length})</strong><div class="mt-1 text-slate-600">${mFines.length ? mFines.map((f) => `${formatCurrency(f.amount_usd, state.settings.khr_rate).usd} (${escapeHtml(f.status)})`).join(", ") : "None"}</div></div>
              </div>
            </div>
          `);
        });
      });

      tbody.querySelectorAll("[data-member-card]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const m = state.members.find((x) => x.id === btn.dataset.memberCard);
          if (!m) return;
          openModal("Digital Member Card", `
            <div class="printable-area bg-navy-900 text-white rounded-xl p-6 flex items-center justify-between gap-4">
              <div class="space-y-1">
                <div class="text-[11px] uppercase tracking-wider text-gold-400 font-bold">Digital Angkor Library</div>
                <div class="text-lg font-bold">${escapeHtml(m.name_en)}</div>
                ${m.name_kh ? `<div class="text-sm text-slate-200">${escapeHtml(m.name_kh)}</div>` : ""}
                <div class="text-xs font-mono text-gold-100">${escapeHtml(m.membership_code)}</div>
                <div class="pt-2 bg-white p-1 rounded inline-block">${generateBarcodeSvg(m.membership_code, 180, 38)}</div>
              </div>
              <div class="bg-white p-2 rounded-lg shrink-0">${generateQrSvg(m.membership_code, 84)}</div>
            </div>
            <button type="button" onclick="window.print()" class="mt-4 w-full py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold no-print">Print Member Card</button>
          `);
        });
      });

      tbody.querySelectorAll("[data-del-member]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const m = state.members.find((x) => x.id === btn.dataset.delMember);
          if (!m || !confirm(`Move member "${m.name_en}" to Recycle Bin?`)) return;
          try {
            await api.softDelete("members", m, "Member deleted by admin");
            showToast("Member moved to Recycle Bin (restorable anytime).", "success");
            await loadAllData();
          } catch (err) { showToast(err.message, "error"); }
        });
      });
    }

    searchInput.addEventListener("input", renderRows);
    renderRows();

    el.querySelector("#btn-add-member").addEventListener("click", () => {
      openModal("Register Library Member", `
        <form id="new-member-form" class="grid sm:grid-cols-2 gap-3 text-xs">
          <input name="name_en" required placeholder="Full Name (English) *" class="px-3 py-2 border rounded-lg"/>
          <input name="name_kh" placeholder="Full Name (Khmer)" class="px-3 py-2 border rounded-lg"/>
          <input name="student_staff_id" placeholder="Student / Staff ID Card" class="px-3 py-2 border rounded-lg font-mono"/>
          <input name="email" type="email" placeholder="Email" class="px-3 py-2 border rounded-lg"/>
          <input name="phone" placeholder="Phone" class="px-3 py-2 border rounded-lg"/>
          <select name="member_type" class="px-3 py-2 border rounded-lg"><option>Student</option><option>Faculty</option><option>Staff</option><option>General Reader</option></select>
          <button type="submit" class="sm:col-span-2 py-2.5 rounded-lg bg-navy-900 text-white font-semibold">Create Member</button>
        </form>
      `);
      document.getElementById("new-member-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = Object.fromEntries(new FormData(e.target).entries());
        payload.membership_code = `DAL-M-${String(Date.now()).slice(-6)}`;
        payload.status = "Active";
        const { error } = await api.getClient().from("members").insert(payload);
        if (error) { showToast(error.message, "error"); return; }
        await api.logAudit("MEMBER_CREATE", payload.membership_code, payload.name_en);
        showToast("Member registered.", "success");
        closeModal();
        await loadAllData();
      });
    });
  }

  function renderAcquisitions(el) {
    el.innerHTML = `
      <div class="flex items-center justify-between mb-4">
        <span class="text-sm text-slate-600">${state.acquisitions.length} acquisition &amp; donation records</span>
        <button type="button" id="btn-add-acq" class="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold">+ Record Acquisition / Donation</button>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Ref No</th><th class="p-3 text-left">Type</th><th class="p-3 text-left">Supplier / Donor</th><th class="p-3 text-left">Qty</th><th class="p-3 text-left">Cost (USD)</th><th class="p-3 text-left">Date</th></tr></thead>
          <tbody>
            ${state.acquisitions.map((a) => `<tr class="border-t">
              <td class="p-3 font-mono">${escapeHtml(a.ref_no)}</td>
              <td class="p-3 font-semibold">${escapeHtml(a.acquisition_type)}</td>
              <td class="p-3">${escapeHtml(a.supplier_name || a.donor_name || "—")}</td>
              <td class="p-3">${Number(a.quantity || 0)}</td>
              <td class="p-3">${formatCurrency(a.total_cost_usd, state.settings.khr_rate).usd}</td>
              <td class="p-3">${formatDate(a.acquired_date)}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
    `;

    el.querySelector("#btn-add-acq").addEventListener("click", () => {
      openModal("Record Acquisition or Donation", `
        <form id="acq-form" class="space-y-3 text-xs">
          <select name="acquisition_type" class="w-full px-3 py-2 border rounded-lg"><option>Purchase</option><option>Donation</option><option>Exchange</option></select>
          <input name="supplier_name" placeholder="Supplier or Donor Name" required class="w-full px-3 py-2 border rounded-lg"/>
          <input name="invoice_no" placeholder="Invoice / Receipt No (optional)" class="w-full px-3 py-2 border rounded-lg"/>
          <div class="grid grid-cols-2 gap-3">
            <input name="quantity" type="number" min="1" value="1" class="w-full px-3 py-2 border rounded-lg"/>
            <input name="total_cost_usd" type="number" step="0.01" min="0" value="0" class="w-full px-3 py-2 border rounded-lg"/>
          </div>
          <textarea name="notes" rows="2" placeholder="Notes" class="w-full px-3 py-2 border rounded-lg"></textarea>
          <button type="submit" class="w-full py-2.5 rounded-lg bg-navy-900 text-white font-semibold">Save Record</button>
        </form>
      `);
      document.getElementById("acq-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const type = fd.get("acquisition_type");
        const payload = {
          ref_no: `ACQ-${Date.now().toString().slice(-6)}`,
          acquisition_type: type,
          supplier_name: type === "Donation" ? null : fd.get("supplier_name"),
          donor_name: type === "Donation" ? fd.get("supplier_name") : null,
          invoice_no: fd.get("invoice_no") || null,
          quantity: Number(fd.get("quantity") || 1),
          total_cost_usd: Number(fd.get("total_cost_usd") || 0),
          notes: fd.get("notes") || null
        };
        const { error } = await api.getClient().from("acquisitions").insert(payload);
        if (error) { showToast(error.message, "error"); return; }
        showToast("Acquisition record saved.", "success");
        closeModal();
        await loadAllData();
      });
    });
  }

  function renderAnnouncements(el) {
    el.innerHTML = `
      <div class="flex items-center justify-between mb-4">
        <span class="text-sm text-slate-600">${state.announcements.length} published announcements</span>
        <button type="button" id="btn-add-ann" class="px-4 py-2 rounded-xl bg-navy-900 text-white text-xs font-semibold">+ Post Announcement</button>
      </div>
      <div class="space-y-3">
        ${state.announcements.length ? state.announcements.map((a) => `<div class="bg-white p-4 rounded-2xl border border-slate-200 flex items-start justify-between gap-4">
          <div>
            <div class="font-bold text-sm text-navy-900">${escapeHtml(a.title)}</div>
            ${a.title_kh ? `<div class="text-xs text-slate-500 mt-0.5">${escapeHtml(a.title_kh)}</div>` : ""}
            <p class="text-xs text-slate-600 mt-1">${escapeHtml(a.body)}</p>
            <div class="text-[11px] text-slate-400 mt-1.5">Published: ${formatDate(a.published_date)}</div>
          </div>
          <button type="button" data-del-ann="${escapeHtml(a.id)}" class="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold shrink-0">Delete</button>
        </div>`).join("") : `<div class="text-sm text-slate-500 bg-white p-6 rounded-xl border">No announcements posted yet.</div>`}
      </div>
    `;
    el.querySelector("#btn-add-ann").addEventListener("click", () => {
      openModal("Post Announcement", `
        <form id="ann-form" class="space-y-3 text-xs">
          <input name="title" required placeholder="Title (English)" class="w-full px-3 py-2 border rounded-lg"/>
          <input name="title_kh" placeholder="Title (Khmer)" class="w-full px-3 py-2 border rounded-lg"/>
          <textarea name="body" required rows="3" placeholder="Announcement text" class="w-full px-3 py-2 border rounded-lg"></textarea>
          <button type="submit" class="w-full py-2.5 rounded-lg bg-navy-900 text-white font-semibold">Publish</button>
        </form>
      `);
      document.getElementById("ann-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = Object.fromEntries(new FormData(e.target).entries());
        payload.published_date = new Date().toISOString().slice(0, 10);
        const { error } = await api.getClient().from("announcements").insert(payload);
        if (error) { showToast(error.message, "error"); return; }
        showToast("Announcement published.", "success");
        closeModal();
        await loadAllData();
      });
    });
    el.querySelectorAll("[data-del-ann]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const ann = state.announcements.find((x) => x.id === btn.dataset.delAnn);
        if (!ann || !confirm(`Delete announcement "${ann.title}"?`)) return;
        try {
          await api.softDelete("announcements", ann, "Deleted announcement");
          showToast("Announcement moved to Recycle Bin.", "success");
          await loadAllData();
        } catch (err) { showToast(err.message, "error"); }
      });
    });
  }

  function renderReports(el) {
    el.innerHTML = `
      <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <button type="button" id="exp-catalog" class="p-5 bg-white rounded-xl border border-slate-200 hover:border-navy-700 text-left">
          <div class="font-bold text-sm text-navy-900">Catalog Report (CSV)</div>
          <div class="text-xs text-slate-500 mt-1">${state.books.length} bibliographic records</div>
        </button>
        <button type="button" id="exp-copies" class="p-5 bg-white rounded-xl border border-slate-200 hover:border-navy-700 text-left">
          <div class="font-bold text-sm text-navy-900">Physical Inventory (CSV)</div>
          <div class="text-xs text-slate-500 mt-1">${state.copies.length} copy records</div>
        </button>
        <button type="button" id="exp-loans" class="p-5 bg-white rounded-xl border border-slate-200 hover:border-navy-700 text-left">
          <div class="font-bold text-sm text-navy-900">Circulation Log (CSV)</div>
          <div class="text-xs text-slate-500 mt-1">${state.txns.length} transactions</div>
        </button>
        <button type="button" id="exp-members" class="p-5 bg-white rounded-xl border border-slate-200 hover:border-navy-700 text-left">
          <div class="font-bold text-sm text-navy-900">Members Directory (CSV)</div>
          <div class="text-xs text-slate-500 mt-1">${state.members.length} members</div>
        </button>
        <button type="button" id="exp-backup" class="p-5 bg-navy-900 text-white rounded-xl hover:bg-navy-800 text-left sm:col-span-2">
          <div class="font-bold text-sm text-gold-400">Download Full JSON Database Backup</div>
          <div class="text-xs text-slate-300 mt-1">Exports all active tables into a dated local backup file for safekeeping.</div>
        </button>
      </div>
    `;
    el.querySelector("#exp-catalog").addEventListener("click", () => exportCsv("dal-catalog.csv", state.books));
    el.querySelector("#exp-copies").addEventListener("click", () => exportCsv("dal-inventory.csv", state.copies));
    el.querySelector("#exp-loans").addEventListener("click", () => exportCsv("dal-circulation.csv", state.txns));
    el.querySelector("#exp-members").addEventListener("click", () => exportCsv("dal-members.csv", state.members));
    el.querySelector("#exp-backup").addEventListener("click", async () => {
      const dateStr = new Date().toISOString().slice(0, 10);
      const snapshot = { exported_at: new Date().toISOString(), ...state };
      downloadFile(`digital-angkor-backup-${dateStr}.json`, JSON.stringify(snapshot, null, 2), "application/json");
      await api.getClient().from("backups").insert({
        backup_label: `Manual backup ${dateStr}`,
        format: "JSON",
        created_by: api.getProfile()?.email || "admin",
        record_count: state.books.length + state.copies.length + state.members.length + state.txns.length
      }).catch(() => {});
      showToast("Full JSON backup downloaded.", "success");
    });
  }

  function renderRecycleBin(el) {
    el.innerHTML = `
      <p class="text-xs text-slate-600 mb-4">Soft-deleted records are safely stored here. Restoring returns the record to its original table.</p>
      <div class="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Table</th><th class="p-3 text-left">Record</th><th class="p-3 text-left">Deleted By</th><th class="p-3 text-left">Deleted At</th><th class="p-3 text-right">Restore</th></tr></thead>
          <tbody>
            ${state.deleted.length ? state.deleted.map((r) => `<tr class="border-t">
              <td class="p-3 font-mono">${escapeHtml(r.source_table)}</td>
              <td class="p-3 font-semibold">${escapeHtml(r.record_label || r.original_id)}</td>
              <td class="p-3">${escapeHtml(r.deleted_by || "—")}</td>
              <td class="p-3">${formatDate(r.deleted_at, true)}</td>
              <td class="p-3 text-right"><button type="button" data-restore-id="${escapeHtml(r.id)}" class="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold">Restore</button></td>
            </tr>`).join("") : `<tr><td colspan="5" class="p-6 text-center text-slate-500">Recycle Bin is empty.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
    el.querySelectorAll("[data-restore-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const rec = state.deleted.find((x) => x.id === btn.dataset.restoreId);
        if (!rec) return;
        try {
          const sb = api.getClient();
          if (rec.source_table === "books" && rec.snapshot?.archived !== undefined) {
            await sb.from("books").update({ archived: false }).eq("id", rec.original_id);
          } else {
            await sb.from(rec.source_table).upsert(rec.snapshot);
          }
          await sb.from("deleted_records").delete().eq("id", rec.id);
          await api.logAudit("RESTORE", `${rec.source_table}:${rec.original_id}`, rec.record_label || "");
          showToast("Record restored successfully.", "success");
          await loadAllData();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function renderAuditLogs(el) {
    el.innerHTML = `
      <div class="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Time</th><th class="p-3 text-left">Actor</th><th class="p-3 text-left">Action</th><th class="p-3 text-left">Target</th><th class="p-3 text-left">Details</th></tr></thead>
          <tbody>
            ${state.logs.slice(0, 100).map((l) => `<tr class="border-t">
              <td class="p-3 whitespace-nowrap">${formatDate(l.created_at, true)}</td>
              <td class="p-3">${escapeHtml(l.actor_email || "—")}</td>
              <td class="p-3 font-mono font-semibold">${escapeHtml(l.action)}</td>
              <td class="p-3">${escapeHtml(l.target || "—")}</td>
              <td class="p-3 text-slate-600">${escapeHtml(l.details || "")}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderSettings(el) {
    if (!api.isSuperAdmin()) {
      el.innerHTML = `<div class="p-6 bg-amber-50 border border-amber-200 rounded-2xl text-sm text-amber-900">Only a <strong>Super Administrator</strong> can rename the library, edit borrowing/fine policies, or modify public interface text.</div>`;
      return;
    }
    const s = state.settings || {};
    const defs = window.LMSI18n.getDefaults();
    const curOv = (s.ui_overrides && typeof s.ui_overrides === "object") ? s.ui_overrides : { en: {}, kh: {} };
    const uiKeys = [
      ["brand", "Library Name (Header)"],
      ["tagline", "Library Tagline"],
      ["nav_home", "Nav: Home"],
      ["nav_explore", "Nav: Explore Books"],
      ["nav_physical", "Nav: Physical Collection"],
      ["nav_digital", "Nav: Digital Collection"],
      ["nav_categories", "Nav: Categories"],
      ["nav_contact", "Nav: Contact"],
      ["nav_login", "Nav: Login / Register"],
      ["nav_portal", "Nav: My Library"],
      ["nav_admin", "Nav: Admin Center"],
      ["hero_badge", "Hero Badge"],
      ["hero_title", "Hero Main Title"],
      ["hero_sub", "Hero Subtitle"],
      ["search_placeholder", "Search Placeholder"],
      ["search_btn", "Search Button"],
      ["stat_titles", "Stat: Catalog Titles"],
      ["stat_copies", "Stat: Physical Copies"],
      ["stat_ebooks", "Stat: Digital E-Books"],
      ["stat_members", "Stat: Active Members"],
      ["sec_announcements", "Heading: Announcements"],
      ["sec_featured", "Heading: Featured Books"],
      ["sec_new_arrivals", "Heading: New Arrivals"],
      ["sec_digital", "Heading: Digital E-Books"],
      ["sec_contact", "Heading: Hours & Contact"],
      ["btn_details", "Button: View Details"],
      ["btn_read", "Button: Read Online"],
      ["footer_rights", "Footer Copyright Line"]
    ];

    el.innerHTML = `
      <form id="settings-form" class="space-y-6 max-w-5xl text-xs">
        <div class="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
          <h3 class="font-display font-bold text-base text-navy-900 mb-4">1. Library Identity &amp; Contact</h3>
          <div class="grid sm:grid-cols-2 gap-3.5">
            <div><label class="font-semibold">Library Name (English)</label><input name="library_name_en" value="${escapeHtml(s.library_name_en || defs.en.brand)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Library Name (Khmer)</label><input name="library_name_kh" value="${escapeHtml(s.library_name_kh || defs.kh.brand)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Tagline (English)</label><input name="tagline_en" value="${escapeHtml(s.tagline_en || defs.en.tagline)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Tagline (Khmer)</label><input name="tagline_kh" value="${escapeHtml(s.tagline_kh || defs.kh.tagline)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Address</label><input name="address" value="${escapeHtml(s.address || "")}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Phone</label><input name="phone" value="${escapeHtml(s.phone || "")}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Email</label><input name="email" value="${escapeHtml(s.email || "")}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Operating Hours</label><input name="hours" value="${escapeHtml(s.hours || "")}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
          </div>
        </div>

        <div class="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
          <h3 class="font-display font-bold text-base text-navy-900 mb-4">2. Borrowing, Renewal &amp; Fine Policies</h3>
          <div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div><label class="font-semibold">Max Borrow Limit</label><input name="max_borrow_limit" type="number" value="${escapeHtml(s.max_borrow_limit ?? 5)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Loan Duration (Days)</label><input name="loan_duration_days" type="number" value="${escapeHtml(s.loan_duration_days ?? 14)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Max Renewals</label><input name="max_renewals" type="number" value="${escapeHtml(s.max_renewals ?? 2)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Fine / Day (USD)</label><input name="fine_per_day_usd" type="number" step="0.05" value="${escapeHtml(s.fine_per_day_usd ?? 0.5)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Grace Period (Days)</label><input name="grace_period_days" type="number" value="${escapeHtml(s.grace_period_days ?? 1)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Pickup Hold (Days)</label><input name="reservation_pickup_days" type="number" value="${escapeHtml(s.reservation_pickup_days ?? 3)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">KHR Exchange Rate</label><input name="khr_rate" type="number" value="${escapeHtml(s.khr_rate ?? 4050)}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
            <div><label class="font-semibold">Academic Year</label><input name="academic_year" value="${escapeHtml(s.academic_year || "2026–2027")}" class="w-full mt-1 px-3 py-2 border rounded-xl"/></div>
          </div>
        </div>

        <div class="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
          <h3 class="font-display font-bold text-base text-navy-900 mb-1">3. Full Public Interface Text Editor (EN &amp; KH)</h3>
          <p class="text-slate-500 mb-4">Rename every navigation link, hero text, stat label, section heading, button, and footer message across the public website.</p>
          <div class="space-y-2.5">
            ${uiKeys.map(([key, label]) => `
              <div class="grid md:grid-cols-12 gap-2 items-center border-b border-slate-100 pb-2.5">
                <div class="md:col-span-3 font-semibold text-navy-900">${escapeHtml(label)}</div>
                <input data-ui-lang="en" data-ui-key="${escapeHtml(key)}" value="${escapeHtml(curOv.en?.[key] || defs.en[key] || "")}" class="md:col-span-5 px-3 py-1.5 border rounded-lg" placeholder="English"/>
                <input data-ui-lang="kh" data-ui-key="${escapeHtml(key)}" value="${escapeHtml(curOv.kh?.[key] || defs.kh[key] || "")}" class="md:col-span-4 px-3 py-1.5 border rounded-lg" placeholder="Khmer"/>
              </div>
            `).join("")}
          </div>
        </div>

        <button type="submit" class="px-6 py-3 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold text-sm shadow">Save All Branding, Policies &amp; Interface Changes</button>
      </form>
    `;

    el.querySelector("#settings-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const ui_overrides = { en: {}, kh: {} };
      el.querySelectorAll("[data-ui-key]").forEach((inp) => {
        ui_overrides[inp.dataset.uiLang][inp.dataset.uiKey] = inp.value;
      });
      const payload = {
        ...Object.fromEntries(fd.entries()),
        ui_overrides
      };
      const { error } = await api.getClient().from("settings").update(payload).eq("id", 1);
      if (error) {
        showToast(`Save failed (${error.message}). If missing column "ui_overrides", run sql/002_ui_customization.sql in Supabase.`, "error");
        return;
      }
      await api.logAudit("SETTINGS_UPDATE", "settings:1", "Super Admin updated branding, policies, and UI text");
      showToast("All library branding, policies, and interface labels saved!", "success");
      await loadAllData();
    });
  }

  async function renderPermissions(el) {
    if (!api.isSuperAdmin()) {
      el.innerHTML = `<div class="p-6 bg-amber-50 border border-amber-200 rounded-2xl text-sm text-amber-900">Super Administrator access required.</div>`;
      return;
    }
    const perms = getRolePerms();
    const modules = [
      ["dashboard", "Dashboard Overview"],
      ["catalog", "Book Catalog"],
      ["copies", "Physical Inventory"],
      ["digital", "Digital E-Books"],
      ["circulation", "Circulation & Loans"],
      ["members", "Members & Cards"],
      ["acquisitions", "Acquisitions & Donations"],
      ["announcements", "Announcements"],
      ["reports", "Reports & Backups"],
      ["recycle", "Recycle Bin"],
      ["audit", "System Audit Logs"],
      ["settings", "Settings & Interface CMS"]
    ];

    const { data: profiles } = await api.getClient().from("profiles").select("*").order("created_at", { ascending: false });
    const staffList = profiles || [];

    el.innerHTML = `
      <div class="space-y-6 max-w-5xl text-xs">
        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <div class="mb-4">
            <h3 class="font-display font-bold text-base text-navy-900">Module Access Control by Role</h3>
            <p class="text-slate-500 mt-1">Control exactly which admin functions <strong>Librarian</strong> and <strong>Admin</strong> accounts can open. Super Administrators always have full access.</p>
          </div>
          <form id="perms-form">
            <div class="overflow-x-auto">
              <table class="w-full border border-slate-200 rounded-xl overflow-hidden">
                <thead class="bg-slate-50 border-b text-slate-700">
                  <tr>
                    <th class="p-3 text-left">Module / Function</th>
                    <th class="p-3 text-center">Librarian</th>
                    <th class="p-3 text-center">Admin User</th>
                    <th class="p-3 text-center">Super Admin</th>
                  </tr>
                </thead>
                <tbody>
                  ${modules.map(([key, label]) => `
                    <tr class="border-t border-slate-100 hover:bg-slate-50">
                      <td class="p-3 font-semibold text-navy-900">${escapeHtml(label)}</td>
                      <td class="p-3 text-center"><input type="checkbox" data-role="librarian" data-mod="${key}" ${perms.librarian[key] ? "checked" : ""} class="w-4 h-4 accent-[#0f2942]"/></td>
                      <td class="p-3 text-center"><input type="checkbox" data-role="admin" data-mod="${key}" ${perms.admin[key] ? "checked" : ""} class="w-4 h-4 accent-[#0f2942]"/></td>
                      <td class="p-3 text-center text-emerald-700 font-bold">Always On</td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            </div>
            <button type="submit" class="mt-4 px-5 py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white font-bold">Save Role Permissions</button>
          </form>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <h3 class="font-display font-bold text-base text-navy-900 mb-3">Manage Staff &amp; User Roles (${staffList.length})</h3>
          <div class="overflow-x-auto">
            <table class="w-full border border-slate-200">
              <thead class="bg-slate-50 border-b text-slate-700">
                <tr><th class="p-3 text-left">Name</th><th class="p-3 text-left">Email</th><th class="p-3 text-left">Current Role</th><th class="p-3 text-right">Update Role</th></tr>
              </thead>
              <tbody>
                ${staffList.map((u) => `
                  <tr class="border-t border-slate-100">
                    <td class="p-3 font-semibold">${escapeHtml(u.full_name || "User")}</td>
                    <td class="p-3">${escapeHtml(u.email || "—")}</td>
                    <td class="p-3"><span class="px-2 py-0.5 rounded-full bg-navy-50 text-navy-900 font-semibold">${escapeHtml(u.role || "Member")}</span></td>
                    <td class="p-3 text-right">
                      <select data-user-role="${escapeHtml(u.id)}" class="px-2 py-1 border rounded-lg bg-white">
                        ${["Super Administrator", "Admin", "Librarian", "Member"].map((r) => `<option ${(u.role || "Member") === r ? "selected" : ""}>${r}</option>`).join("")}
                      </select>
                      <button type="button" data-save-role="${escapeHtml(u.id)}" class="ml-1 px-2.5 py-1 rounded-lg bg-gold-500 text-navy-950 font-bold">Save</button>
                    </td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    el.querySelector("#perms-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const updated = { librarian: {}, admin: {} };
      el.querySelectorAll("input[data-role][data-mod]").forEach((cb) => {
        updated[cb.dataset.role][cb.dataset.mod] = cb.checked;
      });
      const { error } = await api.getClient().from("settings").update({ role_permissions: updated }).eq("id", 1);
      if (error) {
        showToast(`Save failed (${error.message}). Run sql/004_role_permissions.sql in Supabase SQL Editor first.`, "error");
        return;
      }
      await api.logAudit("PERMISSIONS_UPDATE", "settings:1", "Super Admin updated Librarian/Admin access matrix");
      showToast("Staff role permissions saved and applied!", "success");
      await loadAllData();
    });

    el.querySelectorAll("[data-save-role]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const uid = btn.dataset.saveRole;
        const newRole = el.querySelector(`[data-user-role="${uid}"]`).value;
        const { error } = await api.getClient().from("profiles").update({ role: newRole }).eq("id", uid);
        if (error) { showToast(error.message, "error"); return; }
        await api.logAudit("USER_ROLE_CHANGE", uid, `Changed role to ${newRole}`);
        showToast(`Role updated to ${newRole}.`, "success");
        renderPermissions(el);
      });
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
