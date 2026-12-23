/**
 * Digital Angkor Library — Integrated PDF.js Online Reader
 * Works seamlessly with both Supabase Storage PDFs (signed URLs) and public external URLs.
 * Automatically falls back to iframe / direct open link when external servers block CORS.
 */
window.LMSPdfReader = (() => {
  let pdfDoc = null;
  let currentResource = null;
  let currentPage = 1;
  let totalPages = 0;
  let scale = 1.25;
  let rendering = false;
  let pendingPage = null;
  let saveTimer = null;

  function ensureWorker() {
    if (window.pdfjsLib && !window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    }
  }

  function ensureModal() {
    let modal = document.getElementById("pdf-reader-modal");
    if (modal) return modal;

    modal = document.createElement("div");
    modal.id = "pdf-reader-modal";
    modal.className = "fixed inset-0 z-50 hidden modal-backdrop flex flex-col";
    modal.innerHTML = `
      <div class="pdf-reader-shell w-full h-full">
        <div class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#071422] text-white border-b border-white/10">
          <div class="flex items-center gap-3 min-w-0">
            <span class="px-2 py-0.5 rounded bg-[#c59b27]/25 text-[#fbf4de] text-[11px] font-semibold">Digital Reader</span>
            <h3 id="pdf-reader-title" class="text-sm font-semibold truncate max-w-xs sm:max-w-md">Document</h3>
          </div>
          <div class="flex flex-wrap items-center gap-1.5 text-xs">
            <div id="pdf-controls-group" class="flex items-center gap-1.5">
              <button id="pdf-prev-btn" class="px-2.5 py-1.5 rounded bg-white/10 hover:bg-white/20">Prev</button>
              <span class="px-2 text-slate-200">Page <input id="pdf-page-input" type="number" min="1" value="1" class="w-12 text-center bg-white/10 border border-white/20 rounded px-1 py-0.5 text-white"/> / <span id="pdf-total-pages">0</span></span>
              <button id="pdf-next-btn" class="px-2.5 py-1.5 rounded bg-white/10 hover:bg-white/20">Next</button>
              <span class="w-px h-5 bg-white/20 mx-1"></span>
              <button id="pdf-zoom-out" class="px-2 py-1.5 rounded bg-white/10 hover:bg-white/20" title="Zoom out">−</button>
              <span id="pdf-zoom-label" class="w-12 text-center text-slate-200">125%</span>
              <button id="pdf-zoom-in" class="px-2 py-1.5 rounded bg-white/10 hover:bg-white/20" title="Zoom in">+</button>
              <button id="pdf-bookmark-btn" class="px-2.5 py-1.5 rounded bg-[#c59b27] text-[#071422] font-semibold hover:bg-[#dbb54c]">Bookmark</button>
            </div>
            <button id="pdf-fullscreen-btn" class="px-2.5 py-1.5 rounded bg-white/10 hover:bg-white/20">Fullscreen</button>
            <a id="pdf-external-link" href="#" target="_blank" rel="noopener noreferrer" class="hidden"></a>
            <button id="pdf-close-btn" class="px-2.5 py-1.5 rounded bg-rose-600 hover:bg-rose-500 font-semibold">Close</button>
          </div>
        </div>
        <div id="pdf-status-bar" class="hidden px-4 py-2 bg-[#163859] text-amber-100 text-xs flex flex-wrap items-center justify-between gap-2">
          <span id="pdf-status-text"></span>
          <a id="pdf-retry-external" href="#" target="_blank" rel="noopener noreferrer" class="px-3 py-1 rounded bg-[#c59b27] text-[#071422] font-semibold hidden">Open in New Tab ↗</a>
        </div>
        <div class="pdf-canvas-wrap relative" id="pdf-canvas-container">
          <canvas id="pdf-render-canvas"></canvas>
          <iframe id="pdf-fallback-frame" title="Digital Resource Preview" class="hidden w-full h-full min-h-[75vh] bg-white rounded shadow-xl border-0"></iframe>
        </div>
        <div class="px-4 py-1.5 bg-[#071422] text-slate-300 text-[11px] flex items-center justify-between border-t border-white/10">
          <span id="pdf-progress-status">Reading progress saves automatically for signed-in members.</span>
          <span id="pdf-bookmarks-bar" class="flex items-center gap-1.5 overflow-x-auto max-w-[55%]"></span>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    modal.querySelector("#pdf-close-btn").addEventListener("click", close);
    modal.querySelector("#pdf-prev-btn").addEventListener("click", () => queueRenderPage(currentPage - 1));
    modal.querySelector("#pdf-next-btn").addEventListener("click", () => queueRenderPage(currentPage + 1));
    modal.querySelector("#pdf-page-input").addEventListener("change", (e) => {
      const p = parseInt(e.target.value, 10);
      if (p >= 1 && p <= totalPages) queueRenderPage(p);
    });
    modal.querySelector("#pdf-zoom-in").addEventListener("click", () => {
      scale = Math.min(2.75, +(scale + 0.25).toFixed(2));
      document.getElementById("pdf-zoom-label").textContent = `${Math.round(scale * 100)}%`;
      queueRenderPage(currentPage);
    });
    modal.querySelector("#pdf-zoom-out").addEventListener("click", () => {
      scale = Math.max(0.6, +(scale - 0.25).toFixed(2));
      document.getElementById("pdf-zoom-label").textContent = `${Math.round(scale * 100)}%`;
      queueRenderPage(currentPage);
    });
    modal.querySelector("#pdf-fullscreen-btn").addEventListener("click", () => {
      if (!document.fullscreenElement) {
        modal.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
    modal.querySelector("#pdf-bookmark-btn").addEventListener("click", addBookmark);

    return modal;
  }

  function renderPage(num) {
    if (!pdfDoc) return;
    rendering = true;
    pdfDoc.getPage(num).then((page) => {
      const canvas = document.getElementById("pdf-render-canvas");
      const ctx = canvas.getContext("2d");
      const viewport = page.getViewport({ scale });
      canvas.height = viewport.height;
      canvas.width = viewport.width;

      const task = page.render({ canvasContext: ctx, viewport });
      task.promise.then(() => {
        rendering = false;
        currentPage = num;
        document.getElementById("pdf-page-input").value = num;
        scheduleSaveProgress();
        if (pendingPage !== null) {
          const next = pendingPage;
          pendingPage = null;
          renderPage(next);
        }
      });
    });
  }

  function queueRenderPage(num) {
    if (!pdfDoc || num < 1 || num > totalPages) return;
    if (rendering) pendingPage = num;
    else renderPage(num);
  }

  function scheduleSaveProgress() {
    if (!currentResource || !window.LMSApi.isAuthenticated()) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        const sb = window.LMSApi.getClient();
        const userId = window.LMSApi.getSession().user.id;
        await sb.from("reading_progress").upsert({
          user_id: userId,
          resource_id: currentResource.id,
          last_page: currentPage,
          total_pages: totalPages,
          updated_at: new Date().toISOString()
        }, { onConflict: "user_id,resource_id" });
        const el = document.getElementById("pdf-progress-status");
        if (el) el.textContent = `Saved: Page ${currentPage} of ${totalPages}`;
      } catch {
        // Ignore gracefully
      }
    }, 700);
  }

  async function loadSavedState(resourceId) {
    if (!window.LMSApi.isAuthenticated()) return 1;
    try {
      const sb = window.LMSApi.getClient();
      const userId = window.LMSApi.getSession().user.id;
      const { data: prog } = await sb
        .from("reading_progress")
        .select("last_page")
        .eq("user_id", userId)
        .eq("resource_id", resourceId)
        .maybeSingle();
      await refreshBookmarks(resourceId);
      return prog?.last_page || 1;
    } catch {
      return 1;
    }
  }

  async function refreshBookmarks(resourceId) {
    const bar = document.getElementById("pdf-bookmarks-bar");
    if (!bar) return;
    if (!window.LMSApi.isAuthenticated()) { bar.innerHTML = ""; return; }
    try {
      const sb = window.LMSApi.getClient();
      const userId = window.LMSApi.getSession().user.id;
      const { data } = await sb
        .from("reading_bookmarks")
        .select("id,page_number,label")
        .eq("user_id", userId)
        .eq("resource_id", resourceId)
        .order("page_number", { ascending: true });
      bar.innerHTML = (data || []).map((b) =>
        `<button type="button" data-goto-page="${Number(b.page_number)}" class="px-2 py-0.5 rounded bg-white/10 hover:bg-[#c59b27] hover:text-[#071422] whitespace-nowrap">p.${Number(b.page_number)}</button>`
      ).join("");
      bar.querySelectorAll("[data-goto-page]").forEach((btn) => {
        btn.addEventListener("click", () => queueRenderPage(Number(btn.dataset.gotoPage)));
      });
    } catch {
      bar.innerHTML = "";
    }
  }

  async function addBookmark() {
    if (!currentResource) return;
    if (!window.LMSApi.isAuthenticated()) {
      window.LMSUtils.showToast("Please sign in to save bookmarks.", "warning");
      return;
    }
    try {
      const sb = window.LMSApi.getClient();
      const userId = window.LMSApi.getSession().user.id;
      await sb.from("reading_bookmarks").insert({
        user_id: userId,
        resource_id: currentResource.id,
        page_number: currentPage,
        label: `Page ${currentPage}`
      });
      window.LMSUtils.showToast(`Bookmarked page ${currentPage}.`, "success");
      await refreshBookmarks(currentResource.id);
    } catch (err) {
      window.LMSUtils.showToast(`Could not save bookmark: ${err.message}`, "error");
    }
  }

  function toEmbedUrl(url) {
    // Convert Google Drive share links into embeddable preview links
    const driveMatch = String(url).match(/drive\.google\.com\/file\/d\/([^/]+)/i);
    if (driveMatch) return `https://drive.google.com/file/d/${driveMatch[1]}/preview`;
    return url;
  }

  async function open(resource) {
    ensureWorker();
    const modal = ensureModal();
    currentResource = resource;
    modal.classList.remove("hidden");
    document.body.style.overflow = "hidden";

    const canvas = document.getElementById("pdf-render-canvas");
    const iframe = document.getElementById("pdf-fallback-frame");
    const controls = document.getElementById("pdf-controls-group");
    const statusBar = document.getElementById("pdf-status-bar");
    const statusText = document.getElementById("pdf-status-text");
    const extLink = document.getElementById("pdf-external-link");
    const retryBtn = document.getElementById("pdf-retry-external");

    document.getElementById("pdf-reader-title").textContent = resource.title || "Digital Resource";
    canvas.classList.remove("hidden");
    iframe.classList.add("hidden");
    iframe.src = "about:blank";
    controls.classList.remove("hidden");
    statusBar.classList.remove("hidden");
    statusText.textContent = "Loading digital resource securely...";
    retryBtn.classList.add("hidden");
    extLink.classList.add("hidden");

    let url = "";
    try {
      url = await window.LMSApi.resolveResourceUrl(resource);
      const isExternal = !resource.storage_path;
      const isPublic = (resource.access_level || "Public").toLowerCase() === "public";

      // Always offer a direct working open link for public or download-permitted resources
      if (url) { retryBtn.href = url; }

      // Google Drive / non-PDF web pages work best straight in preview iframe + external button
      const isDrive = /drive\.google\.com/i.test(url);
      const looksPdf = /\.pdf(\?|$)/i.test(url) || Boolean(resource.storage_path);
      if (isDrive || (isExternal && !looksPdf)) {
        canvas.classList.add("hidden");
        controls.classList.add("hidden");
        iframe.src = toEmbedUrl(url);
        iframe.classList.remove("hidden");
        statusText.textContent = "Reading online inside Digital Angkor Library.";
        return;
      }

      if (!window.pdfjsLib) throw new Error("PDF.js library unavailable.");
      const loadingTask = window.pdfjsLib.getDocument({ url, withCredentials: false });
      pdfDoc = await loadingTask.promise;
      totalPages = pdfDoc.numPages;
      document.getElementById("pdf-total-pages").textContent = totalPages;
      statusBar.classList.add("hidden");

      const startPage = Math.min(totalPages, await loadSavedState(resource.id));
      currentPage = startPage;
      document.getElementById("pdf-zoom-label").textContent = `${Math.round(scale * 100)}%`;
      renderPage(startPage);
    } catch (err) {
      pdfDoc = null;
      canvas.classList.add("hidden");
      controls.classList.add("hidden");
      if (url) {
        iframe.src = toEmbedUrl(url);
        iframe.classList.remove("hidden");
        statusText.textContent = "Reading online via embedded preview.";
      } else {
        statusText.textContent = err.message || "Unable to open this digital resource.";
      }
    }
  }

  function close() {
    const modal = document.getElementById("pdf-reader-modal");
    if (modal) modal.classList.add("hidden");
    const iframe = document.getElementById("pdf-fallback-frame");
    if (iframe) iframe.src = "about:blank";
    document.body.style.overflow = "";
    clearTimeout(saveTimer);
    pdfDoc = null;
    currentResource = null;
  }

  return { open, close };
})();
