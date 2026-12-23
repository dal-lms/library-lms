/**
 * Digital Angkor Library — Public Catalog, Digital Library, Auth & Member Portal Controller
 */
(() => {
  const { escapeHtml, formatDate, formatCurrency, showToast, coverPlaceholder, generateBarcodeSvg, generateQrSvg } = window.LMSUtils;
  const api = window.LMSApi;
  const i18n = window.LMSI18n;

  let allBooks = [];
  let allCopies = [];
  let allDigital = [];
  let settings = null;

  async function init() {
    i18n.apply();
    bindEvents();

    try {
      await api.loadAuthContext();
      updateAuthUi();
      await loadPublicData();
    } catch (err) {
      console.error(err);
      showToast("Unable to connect to library database. Check config.js and Supabase status.", "error");
      document.getElementById("catalog-grid").innerHTML =
        `<div class="col-span-full text-center py-10 text-rose-700 bg-rose-50 rounded-xl border border-rose-200 text-sm">Connection error: ${escapeHtml(err.message)}</div>`;
    }
  }

  function bindEvents() {
    document.querySelectorAll("[data-lang-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => i18n.toggle());
    });

    document.getElementById("hero-search-form").addEventListener("submit", (e) => {
      e.preventDefault();
      renderCatalog();
      document.getElementById("explore").scrollIntoView({ behavior: "smooth" });
    });
    document.getElementById("category-filter").addEventListener("change", renderCatalog);
    document.getElementById("language-filter").addEventListener("change", renderCatalog);
    document.getElementById("reset-filters-btn").addEventListener("click", () => {
      document.getElementById("hero-search-input").value = "";
      document.getElementById("hero-search-filter").value = "all";
      document.getElementById("category-filter").value = "";
      document.getElementById("language-filter").value = "";
      renderCatalog();
    });

    // Auth modal controls
    document.getElementById("auth-btn").addEventListener("click", () => {
      document.getElementById("auth-modal").classList.remove("hidden");
    });
    document.getElementById("close-auth-modal").addEventListener("click", () => {
      document.getElementById("auth-modal").classList.add("hidden");
    });
    document.getElementById("tab-login").addEventListener("click", () => switchAuthTab("login"));
    document.getElementById("tab-register").addEventListener("click", () => switchAuthTab("register"));
    document.getElementById("login-form").addEventListener("submit", handleLogin);
    document.getElementById("register-form").addEventListener("submit", handleRegister);
    document.getElementById("logout-btn").addEventListener("click", async () => {
      await api.signOut();
      updateAuthUi();
      showToast("Signed out successfully.", "success");
      await loadPublicData();
    });

    // Detail & Portal modal close
    document.getElementById("close-detail-modal").addEventListener("click", () => {
      document.getElementById("book-detail-modal").classList.add("hidden");
    });
    document.getElementById("portal-btn").addEventListener("click", openMemberPortal);
    document.getElementById("close-portal-modal").addEventListener("click", () => {
      document.getElementById("portal-modal").classList.add("hidden");
    });

    window.addEventListener("dal:langchange", () => {
      renderAnnouncements();
      renderCatalog();
    });
  }

  function switchAuthTab(mode) {
    const isLogin = mode === "login";
    document.getElementById("login-form").classList.toggle("hidden", !isLogin);
    document.getElementById("register-form").classList.toggle("hidden", isLogin);
    document.getElementById("tab-login").className = isLogin
      ? "flex-1 pb-2.5 border-b-2 border-navy-900 text-navy-900"
      : "flex-1 pb-2.5 border-b-2 border-transparent text-slate-500";
    document.getElementById("tab-register").className = !isLogin
      ? "flex-1 pb-2.5 border-b-2 border-navy-900 text-navy-900"
      : "flex-1 pb-2.5 border-b-2 border-transparent text-slate-500";
  }

  function updateAuthUi() {
    const loggedIn = api.isAuthenticated();
    document.getElementById("auth-btn").classList.toggle("hidden", loggedIn);
    document.getElementById("logout-btn").classList.toggle("hidden", !loggedIn);
    document.getElementById("portal-btn").classList.toggle("hidden", !loggedIn);
    document.getElementById("admin-link-btn").classList.toggle("hidden", !api.isStaff());
  }

  async function handleLogin(e) {
    e.preventDefault();
    const email = document.getElementById("login-email").value.trim();
    const password = document.getElementById("login-password").value;
    try {
      await api.signIn(email, password);
      document.getElementById("auth-modal").classList.add("hidden");
      updateAuthUi();
      showToast(`Welcome back, ${api.getProfile()?.full_name || email}!`, "success");
      await loadPublicData();
    } catch (err) {
      showToast(err.message || "Sign in failed.", "error");
    }
  }

  async function handleRegister(e) {
    e.preventDefault();
    const name = document.getElementById("reg-name").value.trim();
    const nameKh = document.getElementById("reg-name-kh").value.trim();
    const phone = document.getElementById("reg-phone").value.trim();
    const email = document.getElementById("reg-email").value.trim();
    const password = document.getElementById("reg-password").value;
    try {
      await api.signUp(email, password, name, nameKh, phone);
      document.getElementById("auth-modal").classList.add("hidden");
      showToast("Account created! Check your email if confirmation is required, then sign in.", "success");
      switchAuthTab("login");
    } catch (err) {
      showToast(err.message || "Registration failed.", "error");
    }
  }

  async function loadPublicData() {
    const sb = api.getClient();
    settings = await api.fetchSettings();
    applySettings();

    const [booksRes, copiesRes, digitalRes, annRes, memCountRes] = await Promise.all([
      sb.from("books").select("*").eq("archived", false).order("created_at", { ascending: false }),
      sb.from("book_copies").select("*"),
      sb.from("digital_resources").select("*").order("created_at", { ascending: false }),
      sb.from("announcements").select("*").order("published_date", { ascending: false }).limit(5),
      sb.from("members").select("id", { count: "exact", head: true })
    ]);

    allBooks = booksRes.data || [];
    allCopies = copiesRes.data || [];
    allDigital = (digitalRes.data || []).filter((d) => !d.archived);

    document.getElementById("stat-titles").textContent = allBooks.length.toLocaleString();
    document.getElementById("stat-copies").textContent = allCopies.length.toLocaleString();
    document.getElementById("stat-ebooks").textContent = allDigital.length.toLocaleString();
    document.getElementById("stat-members").textContent = (memCountRes.count ?? 0).toLocaleString();

    populateFilters();
    renderAnnouncements(annRes.data || []);
    renderCatalog();
    renderPhysicalSection();
    renderDigitalSection();
    renderCategoriesAndAuthors();
  }

  function applySettings() {
    if (!settings) return;
    if (settings.address) document.getElementById("contact-address").textContent = settings.address;
    if (settings.phone) document.getElementById("contact-phone").textContent = settings.phone;
    if (settings.email) document.getElementById("contact-email").textContent = settings.email;
    if (settings.hours) document.getElementById("contact-hours").textContent = settings.hours;
  }

  let latestAnnouncements = [];
  function renderAnnouncements(list) {
    if (Array.isArray(list)) latestAnnouncements = list;
    const strip = document.getElementById("announcements-strip");
    if (!latestAnnouncements.length) {
      strip.textContent = "Welcome to Digital Angkor Library — Online catalog and e-books are open.";
      return;
    }
    const first = latestAnnouncements[0];
    const title = i18n.getLang() === "kh" && first.title_kh ? first.title_kh : first.title;
    strip.innerHTML = `<strong class="font-semibold">${escapeHtml(title)}</strong> — ${escapeHtml(first.body || "")}`;
  }

  function populateFilters() {
    const catSelect = document.getElementById("category-filter");
    const current = catSelect.value;
    const cats = [...new Set(allBooks.map((b) => b.category).filter(Boolean))].sort();
    catSelect.innerHTML = `<option value="">All Categories</option>` +
      cats.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    catSelect.value = current;
  }

  function getCopyStats(bookId) {
    const copies = allCopies.filter((c) => c.book_id === bookId);
    const available = copies.filter((c) => (c.status || "").toLowerCase() === "available").length;
    return { total: copies.length, available, copies };
  }

  function renderBookCard(book) {
    const stats = getCopyStats(book.id);
    const hasDigital = allDigital.some((d) => d.book_id === book.id);
    const displayTitle = i18n.getLang() === "kh" && book.title_kh ? book.title_kh : book.title;
    const coverHtml = book.cover_url
      ? `<img src="${escapeHtml(window.LMSUtils.safeUrl(book.cover_url))}" alt="${escapeHtml(displayTitle)}" class="w-full h-full object-cover" loading="lazy"/>`
      : coverPlaceholder(displayTitle, book.author, hasDigital && stats.total === 0);

    return `
      <article class="book-cover-card bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col">
        <div class="h-44 overflow-hidden relative bg-navy-900">
          ${coverHtml}
          <span class="absolute top-2.5 right-2.5 px-2 py-0.5 rounded text-[10px] font-bold ${stats.available > 0 ? "bg-emerald-600 text-white" : hasDigital ? "bg-gold-500 text-navy-950" : "bg-slate-800/90 text-slate-100"}">
            ${stats.available > 0 ? `${stats.available} Available` : hasDigital ? "E-Book Ready" : stats.total > 0 ? "All Borrowed" : "Cataloged"}
          </span>
        </div>
        <div class="p-4 flex-1 flex flex-col">
          <div class="text-[11px] font-semibold text-gold-600 uppercase tracking-wide truncate">${escapeHtml(book.category || "General")}</div>
          <h3 class="font-bold text-sm text-navy-900 mt-1 line-clamp-2">${escapeHtml(displayTitle)}</h3>
          <p class="text-xs text-slate-600 mt-1 truncate">${escapeHtml(book.author || "Unknown Author")}</p>
          <div class="mt-auto pt-3 flex items-center justify-between gap-2 text-[11px] text-slate-500 border-t border-slate-100">
            <span>${escapeHtml(book.pub_year || "—")} · ${escapeHtml(book.language || "EN")}</span>
            <button type="button" data-open-book="${escapeHtml(book.id)}" class="px-2.5 py-1 rounded-md bg-navy-900 hover:bg-navy-800 text-white font-semibold transition">${i18n.t("btn_details")}</button>
          </div>
        </div>
      </article>
    `;
  }

  function renderCatalog() {
    const q = document.getElementById("hero-search-input").value.trim().toLowerCase();
    const typeFilter = document.getElementById("hero-search-filter").value;
    const cat = document.getElementById("category-filter").value;
    const lang = document.getElementById("language-filter").value;

    const filtered = allBooks.filter((b) => {
      const hay = `${b.title || ""} ${b.title_kh || ""} ${b.author || ""} ${b.isbn || ""} ${b.call_number || ""} ${b.keywords || ""}`.toLowerCase();
      if (q && !hay.includes(q)) return false;
      if (cat && b.category !== cat) return false;
      if (lang && b.language !== lang) return false;
      if (typeFilter === "physical" && !allCopies.some((c) => c.book_id === b.id)) return false;
      if (typeFilter === "digital" && !allDigital.some((d) => d.book_id === b.id)) return false;
      return true;
    });

    const grid = document.getElementById("catalog-grid");
    if (!filtered.length) {
      grid.innerHTML = `<div class="col-span-full text-center py-10 text-slate-500 bg-slate-50 rounded-xl border border-slate-200 text-sm">No matching books found. Try clearing your filters.</div>`;
      return;
    }
    grid.innerHTML = filtered.slice(0, 12).map(renderBookCard).join("");
    grid.querySelectorAll("[data-open-book]").forEach((btn) => {
      btn.addEventListener("click", () => openBookDetail(btn.dataset.openBook));
    });
  }

  function renderPhysicalSection() {
    const physicalBooks = allBooks.filter((b) => allCopies.some((c) => c.book_id === b.id)).slice(0, 4);
    const el = document.getElementById("physical-grid");
    if (!physicalBooks.length) {
      el.innerHTML = `<div class="col-span-full text-sm text-slate-500">No physical copies registered yet.</div>`;
      return;
    }
    el.innerHTML = physicalBooks.map(renderBookCard).join("");
    el.querySelectorAll("[data-open-book]").forEach((btn) => {
      btn.addEventListener("click", () => openBookDetail(btn.dataset.openBook));
    });
  }

  function renderDigitalSection() {
    const el = document.getElementById("digital-grid");
    if (!allDigital.length) {
      el.innerHTML = `<div class="col-span-full text-sm text-slate-500">No digital e-books published yet.</div>`;
      return;
    }
    el.innerHTML = allDigital.map((d) => {
      const level = d.access_level || "Public";
      const isPublic = level.toLowerCase() === "public";
      const canRead = isPublic || api.isAuthenticated();
      return `
        <div class="bg-white rounded-xl border border-slate-200 p-5 flex flex-col justify-between shadow-sm hover:shadow-md transition">
          <div>
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase ${isPublic ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "badge-gold"}">${escapeHtml(level)}</span>
              <span class="text-[11px] text-slate-500">${escapeHtml(d.file_format || "PDF")}</span>
            </div>
            <h3 class="font-bold text-navy-900 text-sm">${escapeHtml(d.title)}</h3>
            <p class="text-xs text-slate-600 mt-1 line-clamp-2">${escapeHtml(d.description || d.category || "Digital academic resource")}</p>
          </div>
          <div class="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
            <span class="text-[11px] text-slate-500">${escapeHtml(d.category || "General")}</span>
            ${canRead
              ? `<button type="button" data-read-digital="${escapeHtml(d.id)}" class="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold">${i18n.t("btn_read")}</button>`
              : `<button type="button" data-prompt-login class="px-3 py-1.5 rounded-lg bg-gold-100 text-navy-900 border border-gold-500/40 text-xs font-semibold">Sign in to Read</button>`
            }
          </div>
        </div>
      `;
    }).join("");

    el.querySelectorAll("[data-read-digital]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const res = allDigital.find((x) => x.id === btn.dataset.readDigital);
        if (res) window.LMSPdfReader.open(res);
      });
    });
    el.querySelectorAll("[data-prompt-login]").forEach((btn) => {
      btn.addEventListener("click", () => document.getElementById("auth-modal").classList.remove("hidden"));
    });
  }

  function renderCategoriesAndAuthors() {
    const catCounts = {};
    const authCounts = {};
    allBooks.forEach((b) => {
      if (b.category) catCounts[b.category] = (catCounts[b.category] || 0) + 1;
      if (b.author) authCounts[b.author] = (authCounts[b.author] || 0) + 1;
    });

    document.getElementById("categories-list").innerHTML = Object.entries(catCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([cat, count]) => `
        <button type="button" data-pick-cat="${escapeHtml(cat)}" class="px-3.5 py-2 rounded-full bg-white border border-slate-200 hover:border-gold-500 hover:bg-gold-100/40 text-sm font-medium text-navy-900 transition">
          ${escapeHtml(cat)} <span class="text-xs text-slate-500 ml-1">(${count})</span>
        </button>
      `).join("") || `<span class="text-sm text-slate-500">Categories will appear as books are added.</span>`;

    document.querySelectorAll("[data-pick-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("category-filter").value = btn.dataset.pickCat;
        renderCatalog();
        document.getElementById("explore").scrollIntoView({ behavior: "smooth" });
      });
    });

    document.getElementById("authors-list").innerHTML = Object.entries(authCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([author, count]) => `
        <div class="flex items-center justify-between bg-white px-4 py-2.5 rounded-lg border border-slate-200">
          <span class="font-medium text-sm text-navy-900">${escapeHtml(author)}</span>
          <span class="text-xs text-slate-500">${count} title${count > 1 ? "s" : ""}</span>
        </div>
      `).join("") || `<span class="text-sm text-slate-500">Authors will appear as books are added.</span>`;
  }

  function openBookDetail(bookId) {
    const book = allBooks.find((b) => b.id === bookId);
    if (!book) return;
    const copies = allCopies.filter((c) => c.book_id === book.id);
    const linkedDigital = allDigital.filter((d) => d.book_id === book.id);

    document.getElementById("detail-modal-title").textContent = book.title;
    const body = document.getElementById("book-detail-body");
    body.innerHTML = `
      <div class="grid md:grid-cols-12 gap-6">
        <div class="md:col-span-4 h-60 rounded-xl overflow-hidden shadow">
          ${book.cover_url
            ? `<img src="${escapeHtml(window.LMSUtils.safeUrl(book.cover_url))}" class="w-full h-full object-cover" alt=""/>`
            : coverPlaceholder(book.title, book.author, linkedDigital.length > 0 && copies.length === 0)}
        </div>
        <div class="md:col-span-8 space-y-2.5 text-sm">
          ${book.title_kh ? `<div class="text-lg font-bold text-navy-900">${escapeHtml(book.title_kh)}</div>` : ""}
          <p><strong>Author:</strong> ${escapeHtml(book.author || "—")}</p>
          <p><strong>ISBN:</strong> <span class="font-mono">${escapeHtml(book.isbn || "—")}</span> · <strong>Call No:</strong> ${escapeHtml(book.call_number || "—")}</p>
          <p><strong>Publisher:</strong> ${escapeHtml(book.publisher || "—")} (${escapeHtml(book.pub_year || "—")})</p>
          <p><strong>Category:</strong> ${escapeHtml(book.category || "—")} · <strong>Language:</strong> ${escapeHtml(book.language || "—")}</p>
          <p><strong>Shelf Location:</strong> ${escapeHtml(book.shelf_location || "—")}</p>
          <p class="text-slate-600 pt-2 leading-relaxed">${escapeHtml(book.description || "No description provided.")}</p>
          <div class="flex flex-wrap gap-2 pt-3">
            <button type="button" id="btn-reserve-copy" class="px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold">${i18n.t("btn_reserve")}</button>
            <button type="button" id="btn-save-reading-list" class="px-4 py-2 rounded-lg border border-gold-500 text-navy-900 hover:bg-gold-100/60 text-xs font-semibold">Save to Reading List</button>
          </div>
        </div>
      </div>

      ${linkedDigital.length ? `
        <div class="mt-6 pt-5 border-t border-slate-200">
          <h4 class="font-bold text-navy-900 text-sm mb-2">Digital Versions</h4>
          <div class="space-y-2">
            ${linkedDigital.map((d) => `
              <div class="flex items-center justify-between p-3 bg-navy-50 rounded-lg text-xs">
                <span><strong>${escapeHtml(d.title)}</strong> (${escapeHtml(d.access_level || "Public")})</span>
                <button type="button" data-read-detail="${escapeHtml(d.id)}" class="px-3 py-1 rounded bg-gold-500 text-navy-950 font-semibold">Read Online</button>
              </div>
            `).join("")}
          </div>
        </div>
      ` : ""}

      <div class="mt-6 pt-5 border-t border-slate-200">
        <h4 class="font-bold text-navy-900 text-sm mb-2">Physical Copies (${copies.length})</h4>
        ${copies.length ? `
          <div class="overflow-x-auto">
            <table class="w-full text-xs border border-slate-200 rounded-lg overflow-hidden">
              <thead class="bg-slate-100 text-slate-700">
                <tr>
                  <th class="p-2 text-left">Accession No</th>
                  <th class="p-2 text-left">Barcode</th>
                  <th class="p-2 text-left">Location</th>
                  <th class="p-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody>
                ${copies.map((c) => `
                  <tr class="border-t border-slate-100">
                    <td class="p-2 font-mono">${escapeHtml(c.accession_no)}</td>
                    <td class="p-2 font-mono">${escapeHtml(c.barcode)}</td>
                    <td class="p-2">${escapeHtml(c.location || book.shelf_location || "—")}</td>
                    <td class="p-2 font-semibold ${String(c.status).toLowerCase() === "available" ? "text-emerald-700" : "text-amber-700"}">${escapeHtml(c.status)}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        ` : `<p class="text-xs text-slate-500">No physical copies registered for this title.</p>`}
      </div>
    `;

    body.querySelector("#btn-reserve-copy").addEventListener("click", () => reserveBook(book.id));
    body.querySelector("#btn-save-reading-list").addEventListener("click", () => saveToReadingList(book.id));
    body.querySelectorAll("[data-read-detail]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const res = allDigital.find((d) => d.id === btn.dataset.readDetail);
        if (res) window.LMSPdfReader.open(res);
      });
    });

    document.getElementById("book-detail-modal").classList.remove("hidden");
  }

  async function reserveBook(bookId) {
    if (!api.isAuthenticated() || !api.getMember()) {
      document.getElementById("auth-modal").classList.remove("hidden");
      showToast("Please sign in with an active member account to reserve a book.", "warning");
      return;
    }
    try {
      const sb = api.getClient();
      await sb.from("reservations").insert({
        member_id: api.getMember().id,
        book_id: bookId,
        request_date: new Date().toISOString().slice(0, 10),
        status: "Pending"
      });
      showToast("Reservation submitted! Staff will notify you when ready for pickup.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function saveToReadingList(bookId) {
    if (!api.isAuthenticated()) {
      document.getElementById("auth-modal").classList.remove("hidden");
      return;
    }
    try {
      const sb = api.getClient();
      await sb.from("reading_lists").upsert({
        user_id: api.getSession().user.id,
        book_id: bookId,
        list_name: "My Reading List"
      }, { onConflict: "user_id,book_id,list_name" });
      showToast("Saved to your reading list.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function openMemberPortal() {
    if (!api.isAuthenticated()) return;
    const modal = document.getElementById("portal-modal");
    const body = document.getElementById("portal-body");
    const profile = api.getProfile();
    const member = api.getMember();
    document.getElementById("portal-subtitle").textContent = `${profile?.full_name || ""} · ${profile?.role || "Member"}`;
    body.innerHTML = `<div class="text-sm text-slate-500">Loading your library records...</div>`;
    modal.classList.remove("hidden");

    const sb = api.getClient();
    const userId = api.getSession().user.id;
    const memberId = member?.id;

    const [txnsRes, resvRes, finesRes, progRes] = await Promise.all([
      memberId ? sb.from("borrowing_transactions").select("*").eq("member_id", memberId).order("created_at", { ascending: false }) : { data: [] },
      memberId ? sb.from("reservations").select("*").eq("member_id", memberId).order("created_at", { ascending: false }) : { data: [] },
      memberId ? sb.from("fines").select("*").eq("member_id", memberId).order("created_at", { ascending: false }) : { data: [] },
      sb.from("reading_progress").select("*").eq("user_id", userId).order("updated_at", { ascending: false })
    ]);

    const txns = txnsRes.data || [];
    const resvs = resvRes.data || [];
    const fines = finesRes.data || [];
    const progs = progRes.data || [];

    body.innerHTML = `
      ${member ? `
        <div class="printable-area bg-navy-900 text-white rounded-xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div class="space-y-1">
            <div class="text-[11px] uppercase tracking-wider text-gold-400 font-bold">Digital Member Card</div>
            <div class="text-lg font-bold">${escapeHtml(member.name_en)}</div>
            ${member.name_kh ? `<div class="text-sm text-slate-200">${escapeHtml(member.name_kh)}</div>` : ""}
            <div class="text-xs font-mono text-gold-100">${escapeHtml(member.membership_code)} · ${escapeHtml(member.member_type || "Member")}</div>
          </div>
          <div class="flex items-center gap-3 bg-white p-2 rounded-lg">
            ${generateQrSvg(member.membership_code, 76)}
          </div>
        </div>
        <div class="text-right no-print -mt-3">
          <button type="button" onclick="window.print()" class="text-xs font-semibold text-navy-900 underline">Print Member Card</button>
        </div>
      ` : `<div class="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">No linked member record found yet. Contact the library desk to issue your membership card.</div>`}

      <div>
        <h4 class="font-bold text-navy-900 text-sm mb-2">Borrowing History &amp; Active Loans (${txns.length})</h4>
        ${txns.length ? `<div class="overflow-x-auto"><table class="w-full text-xs border border-slate-200">
          <thead class="bg-slate-100"><tr><th class="p-2 text-left">Txn</th><th class="p-2 text-left">Due Date</th><th class="p-2 text-left">Status</th></tr></thead>
          <tbody>${txns.map((t) => `<tr class="border-t"><td class="p-2 font-mono">${escapeHtml(t.txn_code)}</td><td class="p-2">${formatDate(t.due_date)}</td><td class="p-2 font-semibold">${escapeHtml(t.status)}</td></tr>`).join("")}</tbody>
        </table></div>` : `<p class="text-xs text-slate-500">No loans yet.</p>`}
      </div>

      <div>
        <h4 class="font-bold text-navy-900 text-sm mb-2">Continue Reading (${progs.length})</h4>
        ${progs.length ? `<div class="space-y-2">${progs.map((p) => {
          const res = allDigital.find((d) => d.id === p.resource_id);
          return `<div class="flex items-center justify-between p-3 rounded-lg bg-navy-50 text-xs">
            <span><strong>${escapeHtml(res?.title || "Digital Book")}</strong> — Page ${Number(p.last_page)} / ${Number(p.total_pages)}</span>
            ${res ? `<button type="button" data-resume-read="${escapeHtml(res.id)}" class="px-2.5 py-1 rounded bg-navy-900 text-white font-semibold">Resume</button>` : ""}
          </div>`;
        }).join("")}</div>` : `<p class="text-xs text-slate-500">Open any PDF e-book to automatically track reading progress here.</p>`}
      </div>

      <div class="grid sm:grid-cols-2 gap-4">
        <div>
          <h4 class="font-bold text-navy-900 text-sm mb-2">Reservations (${resvs.length})</h4>
          <p class="text-xs text-slate-600">${resvs.length ? resvs.map((r) => `${escapeHtml(r.status)} (${formatDate(r.request_date)})`).join(" · ") : "No active reservations."}</p>
        </div>
        <div>
          <h4 class="font-bold text-navy-900 text-sm mb-2">Fines (${fines.length})</h4>
          <p class="text-xs text-slate-600">${fines.length ? fines.map((f) => `${escapeHtml(f.status)}: ${formatCurrency(f.amount_usd, settings?.khr_rate).usd}`).join(" · ") : "No fines recorded."}</p>
        </div>
      </div>
    `;

    body.querySelectorAll("[data-resume-read]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const res = allDigital.find((d) => d.id === btn.dataset.resumeRead);
        if (res) {
          modal.classList.add("hidden");
          window.LMSPdfReader.open(res);
        }
      });
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
