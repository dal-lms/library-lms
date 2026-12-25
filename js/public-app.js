/**
 * Digital Angkor Library — Multi-Page Hash Router, Catalog, Digital Links, Auth & Full Member History
 */
(() => {
  const { escapeHtml, safeUrl, formatDate, formatCurrency, showToast, coverPlaceholder, generateBarcodeSvg, generateQrSvg } = window.LMSUtils;
  const api = window.LMSApi;
  const i18n = window.LMSI18n;

  const VALID_ROUTES = ["home", "explore", "physical", "digital", "categories", "contact", "my-library"];
  let allBooks = [];
  let allCopies = [];
  let allDigital = [];
  let settings = null;
  let latestAnnouncements = [];
  let aiRankedIds = null;
  let aiReasonText = "";

  async function init() {
    i18n.apply();
    bindEvents();
    window.addEventListener("hashchange", handleRoute);

    try {
      await api.loadAuthContext();
      updateAuthUi();
      await loadPublicData();
      handleRoute();
    } catch (err) {
      console.error(err);
      showToast("Unable to connect to library database. Check config.js and Supabase status.", "error");
      const grid = document.getElementById("home-featured-grid");
      if (grid) grid.innerHTML = `<div class="col-span-full text-center py-10 text-rose-700 bg-rose-50 rounded-xl border border-rose-200 text-sm">Connection error: ${escapeHtml(err.message)}</div>`;
    }
  }

  function navigate(route) {
    if (!VALID_ROUTES.includes(route)) route = "home";
    if (window.location.hash !== `#/${route}`) {
      window.location.hash = `#/${route}`;
    } else {
      handleRoute();
    }
  }

  function handleRoute() {
    const rawHash = (window.location.hash || "#/home").replace(/^#\/?/, "").split("?")[0];
    const parts = rawHash.split("/");
    const head = (parts[0] || "home").toLowerCase();

    // Dedicated Book Detail Page (#/book/<id>)
    if (head === "book" && parts[1]) {
      const bookId = decodeURIComponent(parts.slice(1).join("/"));
      document.querySelectorAll(".page-view").forEach((v) => v.classList.remove("active"));
      document.getElementById("view-book-detail")?.classList.add("active");
      document.querySelectorAll(".top-nav-link").forEach((a) => a.classList.toggle("active", a.dataset.route === "explore"));
      window.scrollTo({ top: 0, behavior: "smooth" });
      renderBookDetailPage(bookId);
      window.lucide?.createIcons();
      return;
    }

    const route = VALID_ROUTES.includes(head) ? head : "home";

    if (route === "my-library" && !api.isAuthenticated()) {
      document.getElementById("auth-modal").classList.remove("hidden");
      showToast("Please sign in to view your library profile and borrowing history.", "warning");
      return;
    }

    document.querySelectorAll(".page-view").forEach((v) => v.classList.remove("active"));
    const target = document.getElementById(`view-${route}`);
    if (target) target.classList.add("active");

    document.querySelectorAll(".top-nav-link").forEach((a) => {
      a.classList.toggle("active", a.dataset.route === route);
    });

    window.scrollTo({ top: 0, behavior: "smooth" });
    if (route === "my-library") renderMemberPortalPage();
    window.lucide?.createIcons();
  }

  function bindEvents() {
    document.querySelectorAll("[data-lang-toggle]").forEach((btn) => btn.addEventListener("click", () => i18n.toggle()));
    document.querySelectorAll("[data-route]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        navigate(el.dataset.route);
      });
    });

    document.getElementById("hero-search-form").addEventListener("submit", (e) => {
      e.preventDefault();
      aiRankedIds = null;
      aiReasonText = "";
      const q = document.getElementById("hero-search-input").value;
      const type = document.getElementById("hero-search-filter").value;
      document.getElementById("explore-search-input").value = q;
      const digInp = document.getElementById("digital-search-input");
      if (digInp) digInp.value = q;
      if (type === "digital") {
        renderDigitalSection();
        navigate("digital");
      } else if (type === "physical") {
        renderPhysicalSection(q);
        navigate("physical");
      } else {
        renderCatalog();
        navigate("explore");
      }
    });

    document.getElementById("hero-ai-search-btn")?.addEventListener("click", () => {
      const q = document.getElementById("hero-search-input").value.trim();
      document.getElementById("explore-search-input").value = q;
      navigate("explore");
      runAiSearch(q);
    });
    document.getElementById("explore-ai-search-btn")?.addEventListener("click", () => {
      const q = document.getElementById("explore-search-input").value.trim();
      runAiSearch(q);
    });

    document.getElementById("explore-search-input").addEventListener("input", () => {
      if (aiRankedIds) { aiRankedIds = null; aiReasonText = ""; }
      renderCatalog();
    });
    document.getElementById("category-filter").addEventListener("change", renderCatalog);
    document.getElementById("language-filter").addEventListener("change", renderCatalog);
    document.getElementById("digital-search-input")?.addEventListener("input", () => renderDigitalSection());
    document.getElementById("digital-reset-btn")?.addEventListener("click", () => {
      const inp = document.getElementById("digital-search-input");
      if (inp) inp.value = "";
      renderDigitalSection();
    });
    document.getElementById("reset-filters-btn").addEventListener("click", () => {
      document.getElementById("explore-search-input").value = "";
      document.getElementById("category-filter").value = "";
      document.getElementById("language-filter").value = "";
      aiRankedIds = null;
      aiReasonText = "";
      renderCatalog();
    });

    document.getElementById("auth-btn").addEventListener("click", () => document.getElementById("auth-modal").classList.remove("hidden"));
    document.getElementById("close-auth-modal").addEventListener("click", () => document.getElementById("auth-modal").classList.add("hidden"));
    document.getElementById("login-form").addEventListener("submit", handleLogin);
    document.getElementById("logout-btn").addEventListener("click", async () => {
      await api.signOut();
      updateAuthUi();
      showToast("Signed out successfully.", "success");
      await loadPublicData();
      navigate("home");
    });

    document.getElementById("close-detail-modal")?.addEventListener("click", () => document.getElementById("book-detail-modal")?.classList.add("hidden"));

    window.addEventListener("dal:langchange", () => {
      renderAnnouncements();
      renderHomePreviews();
      renderCatalog();
    });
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
    try {
      await api.signIn(document.getElementById("login-email").value.trim(), document.getElementById("login-password").value);
      document.getElementById("auth-modal").classList.add("hidden");
      updateAuthUi();
      showToast(`Welcome back, ${api.getProfile()?.full_name || "Member"}!`, "success");
      await loadPublicData();
      navigate("my-library");
    } catch (err) {
      showToast(err.message || "Sign in failed.", "error");
    }
  }

  async function loadPublicData() {
    const sb = api.getClient();
    settings = await api.fetchSettings();
    applySettings();

    const [booksRes, copiesRes, digitalRes, annRes] = await Promise.all([
      sb.from("books").select("*").eq("archived", false).order("created_at", { ascending: false }),
      sb.from("book_copies").select("*"),
      sb.from("digital_resources").select("*").order("created_at", { ascending: false }),
      sb.from("announcements").select("*").order("published_date", { ascending: false }).limit(5)
    ]);

    allBooks = booksRes.data || [];
    allCopies = copiesRes.data || [];
    allDigital = (digitalRes.data || []).filter((d) => !d.archived && (api.canAccessDigital ? api.canAccessDigital(d) : String(d.access_level || "Public").toLowerCase() === "public"));

    document.getElementById("stat-titles").textContent = allBooks.length.toLocaleString();
    document.getElementById("stat-copies").textContent = allCopies.length.toLocaleString();
    document.getElementById("stat-ebooks").textContent = allDigital.length.toLocaleString();

    populateFilters();
    renderAnnouncements(annRes.data || []);
    renderHomePreviews();
    renderCatalog();
    renderPhysicalSection();
    renderDigitalSection();
    renderCategoriesAndAuthors();
    window.lucide?.createIcons();
  }

  function applySettings() {
    if (!settings) return;
    i18n.setOverrides(settings.ui_overrides, settings);
    const setTxt = (id, val) => { const el = document.getElementById(id); if (el && val) el.textContent = val; };
    setTxt("contact-address", settings.address);
    setTxt("contact-phone", settings.phone);
    setTxt("contact-email", settings.email);
    setTxt("contact-hours", settings.hours);
    setTxt("home-contact-address", settings.address);
    setTxt("home-contact-phone", settings.phone);
    setTxt("home-contact-email", settings.email);
    setTxt("home-contact-hours", settings.hours);
    const logoWrap = document.getElementById("header-logo-wrap");
    if (logoWrap) {
      const logoUrl = safeUrl(settings.logo_url);
      if (logoUrl) {
        logoWrap.innerHTML = `<img src="${escapeHtml(logoUrl)}" alt="Library Logo" class="w-full h-full object-cover bg-white"/>`;
      }
    }
  }

  function renderAnnouncements(list) {
    if (Array.isArray(list)) latestAnnouncements = list;
    const strip = document.getElementById("announcements-strip");
    const posterWrap = document.getElementById("announcements-poster-wrap");
    if (!latestAnnouncements.length) {
      strip.textContent = "Welcome to Digital Angkor Library — Online catalog and e-books are open.";
      if (posterWrap) { posterWrap.classList.add("hidden"); posterWrap.innerHTML = ""; }
      return;
    }
    const first = latestAnnouncements[0];
    const title = i18n.getLang() === "kh" && first.title_kh ? first.title_kh : first.title;
    strip.innerHTML = `<strong class="font-semibold">${escapeHtml(title)}</strong> — ${escapeHtml(first.body || "")}`;

    const withPosters = latestAnnouncements.filter((a) => safeUrl(a.poster_url));
    if (posterWrap && withPosters.length) {
      posterWrap.classList.remove("hidden");
      posterWrap.innerHTML = `
        <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          ${withPosters.slice(0, 3).map((a) => {
            const t = i18n.getLang() === "kh" && a.title_kh ? a.title_kh : a.title;
            return `<div class="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm flex flex-col">
              <div class="h-48 bg-slate-100 overflow-hidden">
                <img src="${escapeHtml(safeUrl(a.poster_url))}" alt="${escapeHtml(t)}" class="w-full h-full object-cover" loading="lazy"/>
              </div>
              <div class="p-4">
                <div class="text-[11px] text-gold-600 font-bold uppercase">${formatDate(a.published_date)}</div>
                <div class="font-display font-bold text-navy-900 text-sm mt-0.5">${escapeHtml(t)}</div>
                <p class="text-xs text-slate-600 mt-1 line-clamp-2">${escapeHtml(a.body || "")}</p>
              </div>
            </div>`;
          }).join("")}
        </div>
      `;
    } else if (posterWrap) {
      posterWrap.classList.add("hidden");
      posterWrap.innerHTML = "";
    }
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
      ? `<img src="${escapeHtml(safeUrl(book.cover_url))}" alt="${escapeHtml(displayTitle)}" class="w-full h-full object-cover" loading="lazy"/>`
      : coverPlaceholder(displayTitle, book.author, hasDigital && stats.total === 0);

    return `
      <article data-open-book="${escapeHtml(book.id)}" class="book-cover-card bg-white rounded-xl border border-slate-200 overflow-hidden flex flex-col cursor-pointer max-w-[260px] w-full mx-auto">
        <div class="aspect-[2/3] max-h-[260px] w-full book-jacket relative bg-navy-900 overflow-hidden">
          ${coverHtml}
          <span class="absolute top-2 right-2 z-10 px-2 py-0.5 rounded-full text-[9px] font-bold shadow ${stats.available > 0 ? "bg-emerald-600 text-white" : hasDigital ? "bg-gold-500 text-navy-950" : "bg-slate-800/90 text-slate-100"}">
            ${stats.available > 0 ? `${stats.available} Available` : hasDigital ? "E-Book" : stats.total > 0 ? "Borrowed" : "Cataloged"}
          </span>
        </div>
        <div class="p-3 flex-1 flex flex-col">
          <div class="text-[10px] font-bold text-gold-600 uppercase tracking-wide truncate">${escapeHtml(book.category || "General")}</div>
          <h3 class="font-bold text-[13px] text-navy-900 mt-0.5 line-clamp-2 leading-snug">${escapeHtml(displayTitle)}</h3>
          <p class="text-[11px] text-slate-600 mt-0.5 truncate">${escapeHtml(book.author || "Unknown Author")}</p>
          <div class="mt-auto pt-2.5 flex items-center justify-between gap-2 text-[10px] text-slate-500 border-t border-slate-100">
            <span>${escapeHtml(book.pub_year || "—")} · ${escapeHtml(book.language || "EN")}</span>
            <span class="px-2.5 py-1 rounded-md bg-navy-900 hover:bg-navy-800 text-white font-semibold transition">${i18n.t("btn_details")}</span>
          </div>
        </div>
      </article>
    `;
  }

  function renderDigitalCard(d) {
    const level = String(d.access_level || "Public").trim();
    const levelLow = level.toLowerCase();
    const isPublic = levelLow === "public";
    const isStaffOnly = levelLow === "admin only" || levelLow === "private";
    const canAccess = api.canAccessDigital ? api.canAccessDigital(d) : (isPublic || (api.isAuthenticated() && !isStaffOnly));

    let actionBtn = "";
    if (canAccess) {
      actionBtn = `<button type="button" data-read-digital="${escapeHtml(d.id)}" class="px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 text-white text-xs font-semibold">${i18n.t("btn_read")}</button>`;
    } else if (isStaffOnly) {
      actionBtn = `<span class="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold">Admin Only</span>`;
    } else if (!api.isAuthenticated()) {
      actionBtn = `<button type="button" data-prompt-login class="px-3 py-1.5 rounded-lg bg-gold-100 text-navy-900 border border-gold-500/40 text-xs font-semibold">Sign in to Read</button>`;
    } else {
      actionBtn = `<span class="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-xs font-semibold">${escapeHtml(level)} Only</span>`;
    }

    const linkedBook = d.book_id ? allBooks.find((b) => b.id === d.book_id) : null;
    const rawCover = d.cover_url || linkedBook?.cover_url || "";
    const digCoverHtml = rawCover
      ? `<img src="${escapeHtml(safeUrl(rawCover))}" alt="${escapeHtml(d.title)}" class="w-full h-full object-cover" loading="lazy"/>`
      : coverPlaceholder(d.title, linkedBook?.author || d.category || "Digital E-Book", true);

    return `
      <div class="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col justify-between shadow-sm hover:shadow-md transition">
        <div class="flex gap-4">
          <div class="w-24 sm:w-28 aspect-[2/3] book-jacket rounded-xl overflow-hidden bg-navy-900 shrink-0 shadow">
            ${digCoverHtml}
          </div>
          <div class="min-w-0 flex-1 flex flex-col">
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${isPublic ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : isStaffOnly ? "bg-rose-50 text-rose-700 border border-rose-200" : "badge-gold"}">${escapeHtml(level)}</span>
              <span class="text-[11px] font-medium text-slate-500">${escapeHtml(d.file_format || "PDF")}</span>
            </div>
            <h3 class="font-display font-bold text-navy-900 text-base leading-snug line-clamp-2">${escapeHtml(d.title)}</h3>
            <p class="text-xs text-slate-600 mt-1.5 line-clamp-3">${escapeHtml(d.description || d.category || "Digital academic resource")}</p>
          </div>
        </div>
        <div class="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <span class="text-[11px] font-medium text-slate-500">${escapeHtml(d.category || "General")}</span>
          <div class="flex items-center gap-1.5">${actionBtn}</div>
        </div>
      </div>
    `;
  }

  function wireBookAndDigitalButtons(scope) {
    scope.querySelectorAll("[data-open-book]").forEach((btn) => btn.addEventListener("click", () => openBookDetail(btn.dataset.openBook)));
    scope.querySelectorAll("[data-read-digital]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const res = allDigital.find((x) => x.id === btn.dataset.readDigital);
        if (res) window.LMSPdfReader.open(res);
      });
    });
    scope.querySelectorAll("[data-prompt-login]").forEach((btn) => {
      btn.addEventListener("click", () => document.getElementById("auth-modal").classList.remove("hidden"));
    });
  }

  function renderHomePreviews() {
    const fGrid = document.getElementById("home-featured-grid");
    fGrid.innerHTML = allBooks.slice(0, 4).map(renderBookCard).join("") || `<div class="col-span-full text-sm text-slate-500">No books added yet.</div>`;
    wireBookAndDigitalButtons(fGrid);

    const dGrid = document.getElementById("home-digital-grid");
    dGrid.innerHTML = allDigital.slice(0, 3).map(renderDigitalCard).join("") || `<div class="col-span-full text-sm text-slate-500">No digital e-books published yet.</div>`;
    wireBookAndDigitalButtons(dGrid);

    const arrGrid = document.getElementById("home-arrivals-grid");
    if (arrGrid) {
      const arrivals = [...allBooks].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)).slice(0, 4);
      arrGrid.innerHTML = arrivals.map(renderBookCard).join("") || `<div class="col-span-full text-sm text-slate-500">No new arrivals yet.</div>`;
      wireBookAndDigitalButtons(arrGrid);
    }
  }

  function renderCatalog() {
    const q = document.getElementById("explore-search-input").value.trim().toLowerCase();
    const cat = document.getElementById("category-filter").value;
    const lang = document.getElementById("language-filter").value;
    const banner = document.getElementById("ai-search-banner");

    let filtered = allBooks.filter((b) => {
      if (cat && b.category !== cat) return false;
      if (lang && b.language !== lang) return false;
      if (aiRankedIds && aiRankedIds.length) return aiRankedIds.includes(String(b.id));
      if (q) {
        const hay = `${b.title || ""} ${b.title_kh || ""} ${b.author || ""} ${b.isbn || ""} ${b.call_number || ""} ${b.keywords || ""} ${b.category || ""} ${b.description || ""}`.toLowerCase();
        return hay.includes(q);
      }
      return true;
    });

    if (aiRankedIds && aiRankedIds.length) {
      const orderMap = new Map(aiRankedIds.map((id, idx) => [String(id), idx]));
      filtered.sort((a, b) => (orderMap.get(String(a.id)) ?? 999) - (orderMap.get(String(b.id)) ?? 999));
      if (banner) {
        banner.classList.remove("hidden");
        banner.innerHTML = `<span><strong>AI Search Results:</strong> ${escapeHtml(aiReasonText)} (${filtered.length} match${filtered.length === 1 ? "" : "es"})</span><button type="button" id="clear-ai-btn" class="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-semibold hover:bg-slate-50 shrink-0">Clear AI</button>`;
        banner.querySelector("#clear-ai-btn")?.addEventListener("click", () => {
          aiRankedIds = null; aiReasonText = "";
          renderCatalog();
        });
      }
    } else if (banner) {
      banner.classList.add("hidden");
      banner.innerHTML = "";
    }

    // Also search digital e-books so unified search covers both books & e-books
    const matchedDigital = allDigital.filter((d) => {
      if (cat && d.category && d.category !== cat) return false;
      if (aiRankedIds && aiRankedIds.length) {
        return d.book_id && aiRankedIds.includes(String(d.book_id));
      }
      if (q) {
        const linkedBook = d.book_id ? allBooks.find((b) => b.id === d.book_id) : null;
        const hay = `${d.title || ""} ${d.category || ""} ${d.description || ""} ${d.access_level || ""} ${linkedBook?.author || ""} ${linkedBook?.title || ""}`.toLowerCase();
        return hay.includes(q);
      }
      return false;
    });

    const grid = document.getElementById("catalog-grid");
    if (filtered.length) {
      grid.innerHTML = filtered.map(renderBookCard).join("");
    } else if (!matchedDigital.length) {
      grid.innerHTML = `<div class="col-span-full text-center py-10 text-slate-500 bg-slate-50 rounded-xl border border-slate-200 text-sm">No matching books or e-books found. Try clicking <strong>AI Search</strong> for broader recommendations.</div>`;
    } else {
      grid.innerHTML = `<div class="col-span-full text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-200 px-4 py-3">No physical catalog titles matched directly — see matching <strong>Digital E-Books</strong> below.</div>`;
    }
    wireBookAndDigitalButtons(grid);

    const digWrap = document.getElementById("catalog-digital-results");
    const digGrid = document.getElementById("catalog-digital-grid");
    const digCount = document.getElementById("catalog-digital-count");
    if (digWrap && digGrid && digCount) {
      if (matchedDigital.length) {
        digWrap.classList.remove("hidden");
        digCount.textContent = String(matchedDigital.length);
        digGrid.innerHTML = matchedDigital.map(renderDigitalCard).join("");
        wireBookAndDigitalButtons(digGrid);
      } else {
        digWrap.classList.add("hidden");
        digGrid.innerHTML = "";
      }
    }
  }

  async function runAiSearch(rawQuery) {
    const q = (rawQuery || "").trim();
    if (!q) { showToast("Enter a topic, question, or book idea for AI Search.", "warning"); return; }

    const banner = document.getElementById("ai-search-banner");
    if (banner) {
      banner.classList.remove("hidden");
      banner.innerHTML = `<span class="inline-flex items-center gap-2"><i data-lucide="sparkles" class="w-4 h-4 text-gold-600 animate-pulse"></i> Searching catalog with AI for "<strong>${escapeHtml(q)}</strong>"...</span>`;
      window.lucide?.createIcons();
    }

    // Smart local fuzzy fallback scorer
    const localScore = () => {
      const tokens = q.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
      return allBooks
        .map((b) => {
          const hay = `${b.title || ""} ${b.title_kh || ""} ${b.author || ""} ${b.category || ""} ${b.keywords || ""} ${b.description || ""} ${b.language || ""}`.toLowerCase();
          let score = 0;
          if (hay.includes(q.toLowerCase())) score += 8;
          tokens.forEach((tok) => {
            if (hay.includes(tok)) score += 3;
          });
          return { id: String(b.id), score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 12)
        .map((x) => x.id);
    };

    const apiKey = (localStorage.getItem("dal_gemini_api_key") || "").trim();
    if (!apiKey) {
      aiRankedIds = localScore();
      aiReasonText = `Smart keyword match for "${q}" (Add a Gemini API key in Admin → Book Catalog → AI Enrich for deep semantic AI search)`;
      renderCatalog();
      return;
    }

    const catalogCompact = allBooks.slice(0, 150).map((b) => ({
      id: String(b.id),
      title: b.title,
      author: b.author || "",
      category: b.category || "",
      keywords: b.keywords || "",
      lang: b.language || ""
    }));
    const prompt = `You are a library catalog search assistant. Given the user's query: "${q}", return ONLY a valid JSON object with keys: "ids" (array of up to 12 matching book "id" strings ordered by best relevance) and "summary" (one short sentence explaining the matches). Catalog:\n${JSON.stringify(catalogCompact)}`;

    const models = ["gemini-3.5-flash-lite", "gemini-3.8-flash"];
    let parsed = null;
    for (const model of models) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
        });
        if (!res.ok) continue;
        const json = await res.json();
        const txt = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const m = txt.match(/\{[\s\S]*\}/);
        if (m) {
          parsed = JSON.parse(m[0]);
          break;
        }
      } catch {
        // try next fallback model
      }
    }

    if (parsed && Array.isArray(parsed.ids) && parsed.ids.length) {
      aiRankedIds = parsed.ids.map(String);
      aiReasonText = parsed.summary || `AI-ranked matches for "${q}"`;
    } else {
      aiRankedIds = localScore();
      aiReasonText = `Smart match for "${q}"`;
    }
    renderCatalog();
  }

  function renderPhysicalSection(query = "") {
    const q = String(query || "").trim().toLowerCase();
    const physicalBooks = allBooks.filter((b) => {
      if (!allCopies.some((c) => c.book_id === b.id)) return false;
      if (!q) return true;
      const hay = `${b.title || ""} ${b.title_kh || ""} ${b.author || ""} ${b.isbn || ""} ${b.category || ""} ${b.keywords || ""}`.toLowerCase();
      return hay.includes(q);
    });
    const el = document.getElementById("physical-grid");
    el.innerHTML = physicalBooks.map(renderBookCard).join("") || `<div class="col-span-full text-sm text-slate-500">No matching physical books found.</div>`;
    wireBookAndDigitalButtons(el);
  }

  function renderDigitalSection() {
    const q = (document.getElementById("digital-search-input")?.value || "").trim().toLowerCase();
    const filtered = allDigital.filter((d) => {
      if (!q) return true;
      const linkedBook = d.book_id ? allBooks.find((b) => b.id === d.book_id) : null;
      const hay = `${d.title || ""} ${d.category || ""} ${d.description || ""} ${d.access_level || ""} ${linkedBook?.author || ""} ${linkedBook?.title || ""}`.toLowerCase();
      return hay.includes(q);
    });
    const el = document.getElementById("digital-grid");
    el.innerHTML = filtered.map(renderDigitalCard).join("") || `<div class="col-span-full text-sm text-slate-500">No matching digital e-books found.</div>`;
    wireBookAndDigitalButtons(el);
  }

  function renderCategoriesAndAuthors() {
    const catCounts = {};
    const authCounts = {};
    allBooks.forEach((b) => {
      if (b.category) catCounts[b.category] = (catCounts[b.category] || 0) + 1;
      if (b.author) authCounts[b.author] = (authCounts[b.author] || 0) + 1;
    });

    const catEl = document.getElementById("categories-list");
    catEl.innerHTML = Object.entries(catCounts).sort((a, b) => b[1] - a[1]).map(([cat, count]) => `
      <button type="button" data-pick-cat="${escapeHtml(cat)}" class="p-5 rounded-2xl bg-white border border-slate-200 hover:border-gold-500 hover:shadow-md text-left transition">
        <div class="font-bold text-navy-900 text-sm">${escapeHtml(cat)}</div>
        <div class="text-xs text-slate-500 mt-1">${count} title${count > 1 ? "s" : ""} →</div>
      </button>
    `).join("") || `<span class="text-sm text-slate-500">Categories will appear as books are added.</span>`;
    catEl.querySelectorAll("[data-pick-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("category-filter").value = btn.dataset.pickCat;
        renderCatalog();
        navigate("explore");
      });
    });

    const authEl = document.getElementById("authors-list");
    if (!authEl) return;
    authEl.innerHTML = Object.entries(authCounts).sort((a, b) => b[1] - a[1]).map(([author, count]) => `
      <button type="button" data-pick-author="${escapeHtml(author)}" class="flex items-center justify-between bg-white px-5 py-4 rounded-2xl border border-slate-200 hover:border-gold-500 hover:shadow-md transition text-left">
        <span class="font-bold text-sm text-navy-900">${escapeHtml(author)}</span>
        <span class="text-xs text-gold-600 font-semibold">${count} title${count > 1 ? "s" : ""} →</span>
      </button>
    `).join("") || `<span class="text-sm text-slate-500">Authors will appear as books are added.</span>`;
    authEl.querySelectorAll("[data-pick-author]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("explore-search-input").value = btn.dataset.pickAuthor;
        renderCatalog();
        navigate("explore");
      });
    });
  }

  function openBookDetail(bookId) {
    window.location.hash = `#/book/${encodeURIComponent(bookId)}`;
  }

  function renderBookDetailPage(bookId) {
    const body = document.getElementById("book-detail-page-body");
    if (!body) return;
    const book = allBooks.find((b) => String(b.id) === String(bookId));
    if (!book) {
      body.innerHTML = `<div class="p-8 bg-slate-50 rounded-2xl border border-slate-200 text-center space-y-3">
        <h2 class="font-display text-xl font-bold text-navy-900">Book Not Found</h2>
        <p class="text-sm text-slate-600">This title may have been archived or removed.</p>
        <a href="#/explore" data-route="explore" class="inline-block px-5 py-2.5 rounded-xl bg-navy-900 text-white text-xs font-bold">Browse Full Catalog</a>
      </div>`;
      return;
    }

    const copies = allCopies.filter((c) => c.book_id === book.id);
    const availableCount = copies.filter((c) => String(c.status || "").toLowerCase() === "available").length;
    const linkedDigital = allDigital.filter((d) => d.book_id === book.id);
    const displayTitle = i18n.getLang() === "kh" && book.title_kh ? book.title_kh : book.title;

    // Similar & Recommended Books matched by category, author, and language
    const similar = allBooks
      .filter((b) => b.id !== book.id)
      .map((b) => {
        let score = 0;
        if (book.category && b.category === book.category) score += 4;
        if (book.author && b.author && b.author.toLowerCase() === book.author.toLowerCase()) score += 5;
        if (book.language && b.language === book.language) score += 2;
        return { book: b, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map((x) => x.book);

    body.innerHTML = `
      <div class="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-10">
        <div class="grid md:grid-cols-12 gap-8 items-start">
          <div class="md:col-span-4 lg:col-span-3">
            <div class="aspect-[2/3] book-jacket rounded-2xl overflow-hidden shadow-lg bg-navy-900">
              ${book.cover_url ? `<img src="${escapeHtml(safeUrl(book.cover_url))}" class="w-full h-full object-cover" alt="${escapeHtml(displayTitle)}"/>` : coverPlaceholder(displayTitle, book.author, linkedDigital.length > 0 && copies.length === 0)}
            </div>
            <div class="mt-4 flex flex-col gap-2">
              <button type="button" id="btn-reserve-copy" class="w-full py-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 text-white text-xs font-bold shadow-sm transition">${i18n.t("btn_reserve")}</button>
              <button type="button" id="btn-save-reading-list" class="w-full py-2.5 rounded-xl border border-gold-500 text-navy-900 hover:bg-gold-100/70 text-xs font-bold transition">Save to Reading List</button>
            </div>
          </div>

          <div class="md:col-span-8 lg:col-span-9 space-y-5">
            <div>
              <div class="flex flex-wrap items-center gap-2 mb-2">
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-gold-100 text-gold-700 uppercase tracking-wide">${escapeHtml(book.category || "General")}</span>
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${availableCount > 0 ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : linkedDigital.length ? "bg-gold-500 text-navy-950" : "bg-slate-100 text-slate-700"}">
                  ${availableCount > 0 ? `${availableCount} Physical Available` : linkedDigital.length ? "Digital E-Book Ready" : "Cataloged"}
                </span>
              </div>
              <h1 class="font-display text-2xl sm:text-4xl font-bold text-navy-900 leading-tight">${escapeHtml(book.title)}</h1>
              ${book.title_kh ? `<div class="text-lg font-semibold text-slate-600 mt-1">${escapeHtml(book.title_kh)}</div>` : ""}
              <p class="text-sm font-medium text-navy-800 mt-2">By ${escapeHtml(book.author || "Unknown Author")}</p>
            </div>

            <p class="text-sm text-slate-600 leading-relaxed">${escapeHtml(book.description || "No description provided for this title yet.")}</p>

            <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs bg-slate-50 p-4 rounded-2xl border border-slate-200">
              <div><span class="text-slate-400 block">ISBN</span><span class="font-mono font-semibold text-navy-900">${escapeHtml(book.isbn || "—")}</span></div>
              <div><span class="text-slate-400 block">Call Number</span><span class="font-mono font-semibold text-navy-900">${escapeHtml(book.call_number || "—")}</span></div>
              <div><span class="text-slate-400 block">Book ID</span><span class="font-mono font-semibold text-navy-900">${escapeHtml(book.book_code || "—")}</span></div>
              <div><span class="text-slate-400 block">Publisher</span><span class="font-semibold text-navy-900">${escapeHtml(book.publisher || "—")}</span></div>
              <div><span class="text-slate-400 block">Publication Year</span><span class="font-semibold text-navy-900">${escapeHtml(book.pub_year || "—")}</span></div>
              <div><span class="text-slate-400 block">Language</span><span class="font-semibold text-navy-900">${escapeHtml(book.language || "—")}</span></div>
              <div><span class="text-slate-400 block">Shelf Location</span><span class="font-semibold text-navy-900">${escapeHtml(book.shelf_location || "—")}</span></div>
              ${book.keywords ? `<div class="sm:col-span-2"><span class="text-slate-400 block">Keywords</span><span class="font-semibold text-navy-900">${escapeHtml(book.keywords)}</span></div>` : ""}
            </div>

            ${linkedDigital.length ? `
              <div class="space-y-2 pt-2">
                <h3 class="font-display font-bold text-navy-900 text-base">Digital Versions (${linkedDigital.length})</h3>
                ${linkedDigital.map((d) => `
                  <div class="flex flex-wrap items-center justify-between gap-2 p-3.5 bg-navy-50 rounded-xl border border-navy-100 text-xs">
                    <div>
                      <strong class="text-navy-900">${escapeHtml(d.title)}</strong>
                      <span class="ml-2 px-2 py-0.5 rounded-full bg-white text-slate-600 text-[10px] font-semibold">${escapeHtml(d.access_level || "Public")}</span>
                    </div>
                    <button type="button" data-read-detail="${escapeHtml(d.id)}" class="px-4 py-1.5 rounded-lg bg-gold-500 hover:bg-gold-400 text-navy-950 font-bold">Read Online</button>
                  </div>
                `).join("")}
              </div>
            ` : ""}

            <div class="space-y-2 pt-2">
              <h3 class="font-display font-bold text-navy-900 text-base">Physical Copies (${copies.length})</h3>
              ${copies.length ? `<div class="overflow-x-auto"><table class="w-full text-xs border border-slate-200 rounded-xl overflow-hidden">
                <thead class="bg-slate-100 text-slate-700"><tr><th class="p-2.5 text-left">Accession No</th><th class="p-2.5 text-left">Barcode</th><th class="p-2.5 text-left">Shelf Location</th><th class="p-2.5 text-left">Status</th></tr></thead>
                <tbody>${copies.map((c) => `<tr class="border-t border-slate-100"><td class="p-2.5 font-mono">${escapeHtml(c.accession_no)}</td><td class="p-2.5 font-mono">${escapeHtml(c.barcode)}</td><td class="p-2.5">${escapeHtml(c.location || book.shelf_location || "—")}</td><td class="p-2.5 font-semibold ${String(c.status).toLowerCase() === "available" ? "text-emerald-700" : "text-amber-700"}">${escapeHtml(c.status)}</td></tr>`).join("")}</tbody>
              </table></div>` : `<p class="text-xs text-slate-500">No physical copies registered for this title.</p>`}
            </div>
          </div>
        </div>
      </div>

      ${similar.length ? `
        <section>
          <div class="gold-rule mb-2.5"></div>
          <h2 class="font-display text-2xl font-bold text-navy-900 mb-6">Similar &amp; Recommended Books</h2>
          <div id="similar-books-grid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            ${similar.map(renderBookCard).join("")}
          </div>
        </section>
      ` : ""}
    `;

    body.querySelector("#btn-reserve-copy")?.addEventListener("click", () => reserveBook(book.id));
    body.querySelector("#btn-save-reading-list")?.addEventListener("click", () => saveToReadingList(book.id));
    body.querySelectorAll("[data-read-detail]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const res = allDigital.find((d) => d.id === btn.dataset.readDetail);
        if (res) window.LMSPdfReader.open(res);
      });
    });
    const simGrid = body.querySelector("#similar-books-grid");
    if (simGrid) wireBookAndDigitalButtons(simGrid);
  }

  async function reserveBook(bookId) {
    if (!api.isAuthenticated() || !api.getMember()) {
      document.getElementById("auth-modal").classList.remove("hidden");
      showToast("Please sign in with an active member account to reserve a book.", "warning");
      return;
    }
    const sb = api.getClient();
    const memberId = api.getMember().id;
    try {
      if (api.isMemberIdSession && api.isMemberIdSession()) {
        const { data: rpcRes, error: rpcErr } = await sb.rpc("create_member_reservation", {
          p_member_id: memberId,
          p_book_id: bookId
        });
        if (rpcErr) {
          throw new Error(rpcErr.message.includes("create_member_reservation")
            ? "Reservation setup needed: run sql/007_v12_member_portal_and_reservations.sql in Supabase."
            : rpcErr.message);
        }
        if (!rpcRes?.ok) {
          throw new Error(rpcRes?.error || "Could not submit reservation.");
        }
      } else {
        const { error } = await sb.from("reservations").insert({
          member_id: memberId,
          book_id: bookId,
          request_date: new Date().toISOString().slice(0, 10),
          status: "Pending"
        });
        if (error) throw error;
      }
      showToast("Reservation submitted! Now visible to Admin under Books on Hold.", "success");
    } catch (err) {
      showToast(err.message || "Reservation failed.", "error");
    }
  }

  async function saveToReadingList(bookId) {
    if (!api.isAuthenticated()) {
      document.getElementById("auth-modal").classList.remove("hidden");
      return;
    }
    const sessionUserId = api.getSession()?.user?.id || null;
    if (!sessionUserId && api.getMember()?.id) {
      const key = `dal_member_reading_list_${api.getMember().id}`;
      const list = JSON.parse(localStorage.getItem(key) || "[]");
      if (!list.includes(String(bookId))) {
        list.push(String(bookId));
        localStorage.setItem(key, JSON.stringify(list));
      }
      showToast("Saved to your reading list.", "success");
      return;
    }
    try {
      const { error } = await api.getClient().from("reading_lists").upsert({
        user_id: sessionUserId,
        book_id: bookId,
        list_name: "My Reading List"
      }, { onConflict: "user_id,book_id,list_name" });
      if (error) throw error;
      showToast("Saved to your reading list.", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  /**
   * FULL DEDICATED MEMBER PROFILE & COMPLETE HISTORY PAGE (#/my-library)
   */
  async function renderMemberPortalPage() {
    if (!api.isAuthenticated()) return;
    const body = document.getElementById("portal-body");
    const profile = api.getProfile();
    const member = api.getMember();
    document.getElementById("portal-subtitle").textContent = `${profile?.full_name || profile?.email} · ${profile?.role || "Member"}`;
    body.innerHTML = `<div class="text-sm text-slate-500 py-8">Loading your full profile and library history...</div>`;

    const sb = api.getClient();
    const userId = api.getSession()?.user?.id || null;
    const memberId = member?.id || null;

    let txns = [], resvs = [], renewals = [], fines = [], progs = [], savedList = [];
    try {
      if (!userId && memberId) {
        const { data: rpcRes, error: rpcErr } = await sb.rpc("get_member_portal_data", { p_member_id: memberId });
        if (!rpcErr && rpcRes?.ok) {
          txns = rpcRes.txns || [];
          resvs = rpcRes.reservations || [];
          renewals = rpcRes.renewals || [];
          fines = rpcRes.fines || [];
        } else {
          // Graceful fallback if RPC not yet installed
          const [tR, rR, nR, fR] = await Promise.all([
            sb.from("borrowing_transactions").select("*").eq("member_id", memberId).order("created_at", { ascending: false }),
            sb.from("reservations").select("*").eq("member_id", memberId).order("created_at", { ascending: false }),
            sb.from("renewals").select("*").eq("member_id", memberId).order("created_at", { ascending: false }),
            sb.from("fines").select("*").eq("member_id", memberId).order("created_at", { ascending: false })
          ]);
          txns = tR.data || [];
          resvs = rR.data || [];
          renewals = nR.data || [];
          fines = fR.data || [];
        }
        const localIds = JSON.parse(localStorage.getItem(`dal_member_reading_list_${memberId}`) || "[]");
        savedList = localIds.map((bid) => ({ book_id: bid }));
      } else {
        const [txnsRes, resvRes, renRes, finesRes, progRes, listRes] = await Promise.all([
          memberId ? sb.from("borrowing_transactions").select("*").eq("member_id", memberId).order("created_at", { ascending: false }) : { data: [] },
          memberId ? sb.from("reservations").select("*").eq("member_id", memberId).order("created_at", { ascending: false }) : { data: [] },
          memberId ? sb.from("renewals").select("*").eq("member_id", memberId).order("created_at", { ascending: false }) : { data: [] },
          memberId ? sb.from("fines").select("*").eq("member_id", memberId).order("created_at", { ascending: false }) : { data: [] },
          userId ? sb.from("reading_progress").select("*").eq("user_id", userId).order("updated_at", { ascending: false }) : { data: [] },
          userId ? sb.from("reading_lists").select("*").eq("user_id", userId).order("created_at", { ascending: false }) : { data: [] }
        ]);
        txns = txnsRes.data || [];
        resvs = resvRes.data || [];
        renewals = renRes.data || [];
        fines = finesRes.data || [];
        progs = progRes.data || [];
        savedList = listRes.data || [];
      }
    } catch (err) {
      console.error("Portal load error:", err);
      showToast("Some history could not load: " + (err.message || "Unknown error"), "warning");
    }

    const activeLoans = txns.filter((t) => String(t.status).toLowerCase() === "borrowed").length;
    const returnedLoans = txns.filter((t) => String(t.status).toLowerCase() === "returned").length;
    const unpaidTotal = fines.filter((f) => String(f.status).toLowerCase() !== "paid")
      .reduce((s, f) => s + Number(f.amount_usd || 0) - Number(f.paid_usd || 0), 0);

    body.innerHTML = `
      <!-- Profile + Printable Digital Member Card -->
      <div class="grid lg:grid-cols-12 gap-6">
        <div class="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
          <h2 class="font-display font-bold text-lg text-navy-900 mb-4">Member Profile Information</h2>
          <div class="grid sm:grid-cols-2 gap-4 text-sm">
            <div><div class="text-xs text-slate-500">Full Name (English)</div><div class="font-semibold text-navy-900">${escapeHtml(member?.name_en || profile?.full_name || "—")}</div></div>
            <div><div class="text-xs text-slate-500">Full Name (Khmer)</div><div class="font-semibold text-navy-900">${escapeHtml(member?.name_kh || "—")}</div></div>
            <div><div class="text-xs text-slate-500">Email Address</div><div class="font-medium">${escapeHtml(member?.email || profile?.email || "—")}</div></div>
            <div><div class="text-xs text-slate-500">Phone</div><div class="font-medium">${escapeHtml(member?.phone || "—")}</div></div>
            <div><div class="text-xs text-slate-500">Membership Code</div><div class="font-mono font-bold text-navy-900">${escapeHtml(member?.membership_code || "Pending Issue")}</div></div>
            <div><div class="text-xs text-slate-500">Account Role &amp; Status</div><div><span class="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700">${escapeHtml(member?.status || profile?.status || "Active")}</span> <span class="text-xs text-slate-500 ml-1">${escapeHtml(profile?.role || "Member")}</span></div></div>
          </div>
        </div>
        <div class="lg:col-span-5">
          ${member ? `
            <div class="printable-area bg-navy-900 text-white rounded-2xl p-6 shadow-lg flex items-center justify-between gap-4">
              <div class="space-y-1 min-w-0">
                <div class="text-[10px] uppercase tracking-widest text-gold-400 font-bold">Digital Member Card</div>
                <div class="font-display text-lg font-bold truncate">${escapeHtml(member.name_en)}</div>
                <div class="text-xs font-mono text-gold-100">${escapeHtml(member.membership_code)}</div>
                <div class="pt-2 bg-white p-1 rounded inline-block">${generateBarcodeSvg(member.membership_code, 165, 34)}</div>
              </div>
              <div class="bg-white p-2 rounded-xl shrink-0">${generateQrSvg(member.membership_code, 78)}</div>
            </div>
            <button type="button" onclick="window.print()" class="mt-2.5 w-full py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-navy-900 no-print">Print Member Card</button>
          ` : `<div class="p-6 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900">Your login is active, but no member card is linked yet. Ask the library desk to issue your Member ID.</div>`}
        </div>
      </div>

      <!-- Member KPI Summary -->
      <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div class="bg-white p-5 rounded-2xl border border-slate-200"><div class="text-xs text-slate-500">Active Loans</div><div class="text-2xl font-extrabold text-navy-900 mt-1">${activeLoans}</div></div>
        <div class="bg-white p-5 rounded-2xl border border-slate-200"><div class="text-xs text-slate-500">Returned Loans</div><div class="text-2xl font-extrabold text-emerald-700 mt-1">${returnedLoans}</div></div>
        <div class="bg-white p-5 rounded-2xl border border-slate-200"><div class="text-xs text-slate-500">Reservations</div><div class="text-2xl font-extrabold text-gold-600 mt-1">${resvs.length}</div></div>
        <div class="bg-white p-5 rounded-2xl border border-slate-200"><div class="text-xs text-slate-500">Unpaid Fines</div><div class="text-2xl font-extrabold text-rose-700 mt-1">${formatCurrency(unpaidTotal, settings?.khr_rate).usd}</div></div>
      </div>

      <!-- Full Borrowing & Loan History Table -->
      <div class="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
        <div class="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 class="font-display font-bold text-navy-900 text-base">Borrowing &amp; Loan History (${txns.length})</h3>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-xs">
            <thead class="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr><th class="p-3 text-left">Transaction</th><th class="p-3 text-left">Book Title</th><th class="p-3 text-left">Copy Barcode</th><th class="p-3 text-left">Borrowed</th><th class="p-3 text-left">Due Date</th><th class="p-3 text-left">Status</th></tr>
            </thead>
            <tbody>
              ${txns.length ? txns.map((t) => {
                const bk = allBooks.find((b) => b.id === t.book_id);
                const cp = allCopies.find((c) => c.id === t.copy_id);
                const isActive = String(t.status).toLowerCase() === "borrowed";
                return `<tr class="border-t border-slate-100">
                  <td class="p-3 font-mono font-semibold">${escapeHtml(t.txn_code)}</td>
                  <td class="p-3 font-medium text-navy-900">${escapeHtml(bk?.title || "Book")}</td>
                  <td class="p-3 font-mono">${escapeHtml(cp?.barcode || "—")}</td>
                  <td class="p-3">${formatDate(t.created_at)}</td>
                  <td class="p-3">${formatDate(t.due_date)}</td>
                  <td class="p-3"><span class="px-2 py-0.5 rounded-full font-semibold ${isActive ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}">${escapeHtml(t.status)}</span></td>
                </tr>`;
              }).join("") : `<tr><td colspan="6" class="p-6 text-center text-slate-500">No borrowing transactions recorded yet.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Reservations, Renewals & Fines -->
      <div class="grid lg:grid-cols-3 gap-6">
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <h3 class="font-display font-bold text-navy-900 text-sm mb-3">Reservations History (${resvs.length})</h3>
          ${resvs.length ? `<div class="space-y-2">${resvs.map((r) => {
            const bk = allBooks.find((b) => b.id === r.book_id);
            return `<div class="p-3 rounded-xl bg-slate-50 text-xs flex justify-between gap-2"><div><div class="font-semibold text-navy-900">${escapeHtml(bk?.title || "Book")}</div><div class="text-slate-500">${formatDate(r.request_date)}</div></div><span class="font-semibold text-gold-600">${escapeHtml(r.status)}</span></div>`;
          }).join("")}</div>` : `<p class="text-xs text-slate-500">No reservations yet.</p>`}
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <h3 class="font-display font-bold text-navy-900 text-sm mb-3">Renewals History (${renewals.length})</h3>
          ${renewals.length ? `<div class="space-y-2">${renewals.map((r) => `<div class="p-3 rounded-xl bg-slate-50 text-xs flex justify-between"><span>Due: ${formatDate(r.requested_due_date)}</span><span class="font-semibold">${escapeHtml(r.status)}</span></div>`).join("")}</div>` : `<p class="text-xs text-slate-500">No renewal requests yet.</p>`}
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <h3 class="font-display font-bold text-navy-900 text-sm mb-3">Fines &amp; Payments (${fines.length})</h3>
          ${fines.length ? `<div class="space-y-2">${fines.map((f) => `<div class="p-3 rounded-xl bg-slate-50 text-xs flex justify-between"><div><div class="font-semibold">${escapeHtml(f.fine_type || "Fine")}</div><div class="text-slate-500">${formatCurrency(f.amount_usd, settings?.khr_rate).both}</div></div><span class="font-semibold">${escapeHtml(f.status)}</span></div>`).join("")}</div>` : `<p class="text-xs text-slate-500">No fines recorded.</p>`}
        </div>
      </div>

      <!-- Digital Reading History & Saved List -->
      <div class="grid lg:grid-cols-2 gap-6">
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <h3 class="font-display font-bold text-navy-900 text-sm mb-3">Digital Reading History (${progs.length})</h3>
          ${progs.length ? `<div class="space-y-3">${progs.map((p) => {
            const res = allDigital.find((d) => d.id === p.resource_id);
            const pct = Math.min(100, Math.round((Number(p.last_page) / Math.max(1, Number(p.total_pages))) * 100));
            return `<div class="p-3 rounded-xl bg-navy-50 text-xs space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-navy-900 truncate">${escapeHtml(res?.title || "Digital Resource")}</span>
                ${res ? `<button type="button" data-resume-read="${escapeHtml(res.id)}" class="px-2.5 py-1 rounded bg-navy-900 text-white font-semibold shrink-0">Resume</button>` : ""}
              </div>
              <div class="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden"><div class="h-full bg-gold-500" style="width:${pct}%"></div></div>
              <div class="text-[11px] text-slate-500">Page ${Number(p.last_page)} / ${Number(p.total_pages)} (${pct}%) · Updated ${formatDate(p.updated_at)}</div>
            </div>`;
          }).join("")}</div>` : `<p class="text-xs text-slate-500">Open any digital e-book to start tracking progress.</p>`}
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
          <h3 class="font-display font-bold text-navy-900 text-sm mb-3">Saved Reading List (${savedList.length})</h3>
          ${savedList.length ? `<div class="space-y-2">${savedList.map((item) => {
            const bk = allBooks.find((b) => b.id === item.book_id);
            return `<div class="p-3 rounded-xl bg-slate-50 text-xs flex items-center justify-between">
              <span class="font-semibold text-navy-900">${escapeHtml(bk?.title || "Saved Book")}</span>
              ${bk ? `<button type="button" data-open-book="${escapeHtml(bk.id)}" class="text-navy-900 font-semibold underline">Details</button>` : ""}
            </div>`;
          }).join("")}</div>` : `<p class="text-xs text-slate-500">Save any book from the catalog to keep it here.</p>`}
        </div>
      </div>
    `;

    body.querySelectorAll("[data-resume-read]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const res = allDigital.find((d) => d.id === btn.dataset.resumeRead);
        if (res) window.LMSPdfReader.open(res);
      });
    });
    wireBookAndDigitalButtons(body);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
