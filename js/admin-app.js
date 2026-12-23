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

  async function init() {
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
    renderTab();
  }

  function switchTab(tab) {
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
      audit: "System Audit Logs",
      settings: "Library Settings"
    };
    document.getElementById("admin-page-title").textContent = titles[activeTab] || activeTab;
    const container = document.getElementById("admin-content");

    switch (activeTab) {
      case "dashboard": renderDashboard(container); break;
      case "catalog": renderCatalog(container); break;
      case "copies": renderCopies(container); break;
      case "digital": renderDigital(container); break;
      case "circulation": renderCirculation(container); break;
      case "members": renderMembers(container); break;
      case "acquisitions": renderAcquisitions(container); break;
      case "announcements": renderAnnouncements(container); break;
      case "reports": renderReports(container); break;
      case "recycle": renderRecycleBin(container); break;
      case "audit": renderAuditLogs(container); break;
      case "settings": renderSettings(container); break;
    }
  }

  function renderDashboard(el) {
    const activeBooks = state.books.filter((b) => !b.archived);
    const activeLoans = state.txns.filter((t) => String(t.status).toLowerCase() === "borrowed");
    const unpaidFines = state.fines.filter((f) => String(f.status).toLowerCase() !== "paid")
      .reduce((sum, f) => sum + Number(f.amount_usd || 0) - Number(f.paid_usd || 0), 0);

    el.innerHTML = `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <div class="bg-white p-5 rounded-xl border border-slate-200"><div class="text-xs text-slate-500">Active Titles</div><div class="text-2xl font-extrabold text-navy-900 mt-1">${activeBooks.length}</div></div>
        <div class="bg-white p-5 rounded-xl border border-slate-200"><div class="text-xs text-slate-500">Physical Copies</div><div class="text-2xl font-extrabold text-navy-900 mt-1">${state.copies.length}</div></div>
        <div class="bg-white p-5 rounded-xl border border-slate-200"><div class="text-xs text-slate-500">Active Loans</div><div class="text-2xl font-extrabold text-gold-600 mt-1">${activeLoans.length}</div></div>
        <div class="bg-white p-5 rounded-xl border border-slate-200"><div class="text-xs text-slate-500">Unpaid Fines</div><div class="text-2xl font-extrabold text-rose-700 mt-1">${formatCurrency(unpaidFines, state.settings.khr_rate).usd}</div></div>
      </div>
      <div class="grid lg:grid-cols-2 gap-6">
        <div class="bg-white p-5 rounded-xl border border-slate-200">
          <h3 class="font-bold text-sm text-navy-900 mb-3">Physical Copy Status</h3>
          <canvas id="chart-copies" height="190"></canvas>
        </div>
        <div class="bg-white p-5 rounded-xl border border-slate-200">
          <h3 class="font-bold text-sm text-navy-900 mb-3">Catalog by Category</h3>
          <canvas id="chart-cats" height="190"></canvas>
        </div>
      </div>
    `;

    if (window.Chart) {
      const statusCounts = {};
      state.copies.forEach((c) => { const s = c.status || "Available"; statusCounts[s] = (statusCounts[s] || 0) + 1; });
      charts.push(new Chart(document.getElementById("chart-copies"), {
        type: "doughnut",
        data: {
          labels: Object.keys(statusCounts),
          datasets: [{ data: Object.values(statusCounts), backgroundColor: ["#0f2942", "#c59b27", "#1e4a73", "#dc2626", "#64748b"] }]
        },
        options: { plugins: { legend: { position: "bottom" } } }
      }));

      const catCounts = {};
      activeBooks.forEach((b) => { const c = b.category || "Uncategorized"; catCounts[c] = (catCounts[c] || 0) + 1; });
      const topCats = Object.entries(catCounts).sort((a, b) => b[1] - a[1]).slice(0, 6);
      charts.push(new Chart(document.getElementById("chart-cats"), {
        type: "bar",
        data: {
          labels: topCats.map((x) => x[0]),
          datasets: [{ label: "Titles", data: topCats.map((x) => x[1]), backgroundColor: "#0f2942", borderRadius: 6 }]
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
            <tr><th class="p-3 text-left">ISBN</th><th class="p-3 text-left">Title</th><th class="p-3 text-left">Author</th><th class="p-3 text-left">Category</th><th class="p-3 text-left">Year</th><th class="p-3 text-right">Actions</th></tr>
          </thead>
          <tbody>
            ${activeBooks.map((b) => `
              <tr class="border-t border-slate-100 hover:bg-slate-50">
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
      openModal("Add New Book", `
        <form id="new-book-form" class="grid sm:grid-cols-2 gap-3 text-xs">
          <div class="sm:col-span-2"><label class="font-semibold">Title (English) *</label><input name="title" required class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div class="sm:col-span-2"><label class="font-semibold">Title (Khmer)</label><input name="title_kh" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Author *</label><input name="author" required class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">ISBN</label><input name="isbn" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Category</label><input name="category" placeholder="e.g., History, Education" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Language</label><select name="language" class="w-full mt-1 px-3 py-2 border rounded-lg"><option>English</option><option>Khmer</option><option>French</option></select></div>
          <div><label class="font-semibold">Publisher</label><input name="publisher" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Publication Year</label><input name="pub_year" type="number" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Call Number</label><input name="call_number" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Shelf Location</label><input name="shelf_location" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div class="sm:col-span-2"><label class="font-semibold">Cover Image URL (optional)</label><input name="cover_url" type="url" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div class="sm:col-span-2"><label class="font-semibold">Description</label><textarea name="description" rows="2" class="w-full mt-1 px-3 py-2 border rounded-lg"></textarea></div>
          <div class="sm:col-span-2 pt-2"><button type="submit" class="w-full py-2.5 rounded-lg bg-navy-900 text-white font-semibold">Save Book Record</button></div>
        </form>
      `);
      document.getElementById("new-book-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const payload = Object.fromEntries(fd.entries());
        if (payload.isbn && state.books.some((b) => b.isbn === payload.isbn && !b.archived)) {
          showToast("Warning: Duplicate ISBN already exists in catalog.", "warning");
        }
        payload.pub_year = payload.pub_year ? Number(payload.pub_year) : null;
        payload.book_code = `DAL-B-${String(Date.now()).slice(-6)}`;
        payload.archived = false;
        try {
          const { error } = await api.getClient().from("books").insert(payload);
          if (error) throw error;
          await api.logAudit("BOOK_CREATE", payload.title, payload.isbn || "");
          showToast("Book added to catalog.", "success");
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
    const availCopies = state.copies.filter((c) => String(c.status).toLowerCase() === "available");
    el.innerHTML = `
      <div class="grid lg:grid-cols-12 gap-6">
        <div class="lg:col-span-4 bg-white p-5 rounded-xl border border-slate-200 h-fit">
          <h3 class="font-bold text-sm text-navy-900 mb-3">Quick Checkout (Atomic RPC)</h3>
          <form id="checkout-form" class="space-y-3 text-xs">
            <div><label class="font-semibold">Member</label>
              <select name="member_id" required class="w-full mt-1 px-3 py-2 border rounded-lg">
                ${state.members.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.membership_code)} — ${escapeHtml(m.name_en)}</option>`).join("")}
              </select>
            </div>
            <div><label class="font-semibold">Available Copy</label>
              <select name="copy_id" required class="w-full mt-1 px-3 py-2 border rounded-lg">
                ${availCopies.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.barcode)} (${escapeHtml(c.accession_no)})</option>`).join("")}
              </select>
            </div>
            <button type="submit" class="w-full py-2.5 rounded-lg bg-navy-900 text-white font-semibold">Check Out Book</button>
          </form>
        </div>
        <div class="lg:col-span-8 bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table class="w-full text-xs">
            <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Txn</th><th class="p-3 text-left">Member</th><th class="p-3 text-left">Due Date</th><th class="p-3 text-left">Status</th><th class="p-3 text-right">Return</th></tr></thead>
            <tbody>
              ${state.txns.map((t) => {
                const mem = state.members.find((m) => m.id === t.member_id);
                const isBorrowed = String(t.status).toLowerCase() === "borrowed";
                return `<tr class="border-t">
                  <td class="p-3 font-mono">${escapeHtml(t.txn_code)}</td>
                  <td class="p-3">${escapeHtml(mem?.name_en || t.member_id)}</td>
                  <td class="p-3">${formatDate(t.due_date)}</td>
                  <td class="p-3 font-semibold">${escapeHtml(t.status)}</td>
                  <td class="p-3 text-right">${isBorrowed ? `<button type="button" data-return-txn="${escapeHtml(t.id)}" class="px-2.5 py-1 rounded bg-emerald-600 text-white font-semibold">Return</button>` : "—"}</td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    el.querySelector("#checkout-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const { error } = await api.getClient().rpc("checkout_book", {
          p_member_id: fd.get("member_id"),
          p_copy_id: fd.get("copy_id")
        });
        if (error) throw error;
        showToast("Book checked out successfully.", "success");
        await loadAllData();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    el.querySelectorAll("[data-return-txn]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const { error } = await api.getClient().rpc("return_book", {
            p_txn_id: btn.dataset.returnTxn,
            p_condition: "Good"
          });
          if (error) throw error;
          showToast("Book returned and copy marked available.", "success");
          await loadAllData();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  }

  function renderMembers(el) {
    el.innerHTML = `
      <div class="flex items-center justify-between mb-4">
        <span class="text-sm text-slate-600">${state.members.length} registered members</span>
        <button type="button" id="btn-add-member" class="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold">+ Add Member</button>
      </div>
      <div class="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table class="w-full text-xs">
          <thead class="bg-slate-50 border-b"><tr><th class="p-3 text-left">Code</th><th class="p-3 text-left">Name</th><th class="p-3 text-left">Email</th><th class="p-3 text-left">Type</th><th class="p-3 text-right">Actions</th></tr></thead>
          <tbody>
            ${state.members.map((m) => `<tr class="border-t">
              <td class="p-3 font-mono">${escapeHtml(m.membership_code)}</td>
              <td class="p-3 font-semibold">${escapeHtml(m.name_en)}</td>
              <td class="p-3">${escapeHtml(m.email || "—")}</td>
              <td class="p-3">${escapeHtml(m.member_type || "Member")}</td>
              <td class="p-3 text-right space-x-1">
                <button type="button" data-member-card="${escapeHtml(m.id)}" class="px-2 py-1 rounded bg-navy-50 text-navy-900 font-semibold">Card</button>
                <button type="button" data-del-member="${escapeHtml(m.id)}" class="px-2 py-1 rounded bg-rose-50 text-rose-700 font-semibold">Delete</button>
              </td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
    `;

    // Safe event delegation — fixes the old inline onclick XSS/quoting bug!
    el.querySelectorAll("[data-member-card]").forEach((btn) => {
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

    el.querySelector("#btn-add-member").addEventListener("click", () => {
      openModal("Register Library Member", `
        <form id="new-member-form" class="space-y-3 text-xs">
          <input name="name_en" required placeholder="Full Name (English)" class="w-full px-3 py-2 border rounded-lg"/>
          <input name="name_kh" placeholder="Full Name (Khmer)" class="w-full px-3 py-2 border rounded-lg"/>
          <input name="email" type="email" placeholder="Email" class="w-full px-3 py-2 border rounded-lg"/>
          <input name="phone" placeholder="Phone" class="w-full px-3 py-2 border rounded-lg"/>
          <select name="member_type" class="w-full px-3 py-2 border rounded-lg"><option>Student</option><option>Faculty</option><option>Staff</option><option>General Reader</option></select>
          <button type="submit" class="w-full py-2.5 rounded-lg bg-navy-900 text-white font-semibold">Create Member</button>
        </form>
      `);
      document.getElementById("new-member-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const payload = Object.fromEntries(new FormData(e.target).entries());
        payload.membership_code = `DAL-M-${String(Date.now()).slice(-6)}`;
        payload.status = "Active";
        const { error } = await api.getClient().from("members").insert(payload);
        if (error) { showToast(error.message, "error"); return; }
        showToast("Member registered.", "success");
        closeModal();
        await loadAllData();
      });
    });

    el.querySelectorAll("[data-del-member]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const m = state.members.find((x) => x.id === btn.dataset.delMember);
        if (!m || !confirm(`Move member "${m.name_en}" to Recycle Bin?`)) return;
        try {
          await api.softDelete("members", m, "Member removed by admin");
          showToast("Moved to Recycle Bin.", "success");
          await loadAllData();
        } catch (err) {
          showToast(err.message, "error");
        }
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
        <button type="button" id="btn-add-ann" class="px-4 py-2 rounded-lg bg-navy-900 text-white text-xs font-semibold">+ Post Announcement</button>
      </div>
      <div class="space-y-3">
        ${state.announcements.map((a) => `<div class="bg-white p-4 rounded-xl border border-slate-200">
          <div class="font-bold text-sm text-navy-900">${escapeHtml(a.title)}</div>
          <p class="text-xs text-slate-600 mt-1">${escapeHtml(a.body)}</p>
        </div>`).join("")}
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
    const s = state.settings || {};
    el.innerHTML = `
      <form id="settings-form" class="bg-white p-6 rounded-xl border border-slate-200 max-w-2xl space-y-4 text-xs">
        <div class="grid sm:grid-cols-2 gap-3">
          <div><label class="font-semibold">Address</label><input name="address" value="${escapeHtml(s.address || "")}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Phone</label><input name="phone" value="${escapeHtml(s.phone || "")}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Email</label><input name="email" value="${escapeHtml(s.email || "")}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Operating Hours</label><input name="hours" value="${escapeHtml(s.hours || "")}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">KHR Exchange Rate</label><input name="khr_rate" type="number" value="${escapeHtml(s.khr_rate || 4050)}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Max Borrow Limit</label><input name="max_borrow_limit" type="number" value="${escapeHtml(s.max_borrow_limit || 5)}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Loan Duration (Days)</label><input name="loan_duration_days" type="number" value="${escapeHtml(s.loan_duration_days || 14)}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
          <div><label class="font-semibold">Fine / Day (USD)</label><input name="fine_per_day_usd" type="number" step="0.05" value="${escapeHtml(s.fine_per_day_usd || 0.5)}" class="w-full mt-1 px-3 py-2 border rounded-lg"/></div>
        </div>
        <button type="submit" class="px-5 py-2.5 rounded-lg bg-navy-900 text-white font-semibold">Save Settings</button>
      </form>
    `;
    el.querySelector("#settings-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.target).entries());
      const { error } = await api.getClient().from("settings").update(payload).eq("id", 1);
      if (error) { showToast(error.message, "error"); return; }
      showToast("Settings saved.", "success");
      await loadAllData();
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
