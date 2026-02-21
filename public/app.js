const pdfjsLib = window.pdfjsLib;

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

const listContainer = document.getElementById("paper-list");
const searchInput = document.getElementById("search");
const statusEl = document.getElementById("status");
const viewer = document.getElementById("viewer");
const pagesContainer = document.getElementById("pdf-pages");
const notePopover = document.getElementById("note-popover");
const noteList = document.getElementById("note-list");
const noteInput = document.getElementById("note-input");
const noteSave = document.getElementById("note-save");
const noteAskAi = document.getElementById("note-ask-ai");
const noteDelete = document.getElementById("note-delete");
const defaultUserName = window.TLDR_USER_NAME || "user1";
const confirmModal = document.getElementById("confirm-modal");
const confirmTitle = document.getElementById("confirm-title");
const confirmBody = document.getElementById("confirm-body");
const confirmCancel = document.getElementById("confirm-cancel");
const confirmDelete = document.getElementById("confirm-delete");
const addModal = document.getElementById("add-modal");
const addButton = document.getElementById("add-paper");
const addUrlInput = document.getElementById("add-url");
const addCancel = document.getElementById("add-cancel");
const addConfirm = document.getElementById("add-confirm");
const addError = document.getElementById("add-error");
let pendingDelete = null;

const currentScale = 1.8;
const deviceScale = window.devicePixelRatio || 1;
const DEBUG_RENDER = true;
let currentPdf = null;
let currentPaperId = null;
let currentReadingPosition = null;
let updateTimer = null;
let lastSentPosition = null;
let currentHighlights = new Map();
let activeHighlightId = null;
let pendingHighlight = null;
let pendingHighlightCreate = null;
let suppressCloseOnce = false;
let pageRenderState = new Map();
let pageViewportCache = new Map();
let scrollRenderTimer = null;
let currentPageElements = null;
let lastVisibleLog = null;
let isDraggingPopover = false;
let dragStart = null;
let pendingHighlightToken = 0;
let pendingHighlightCancelToken = 0;
const NOTE_POPOVER_SIZE_CLASSES = [
  "note-popover--small",
  "note-popover--medium",
  "note-popover--large",
];

const setStatus = (message) => {
  statusEl.textContent = message;
};

const debugUi = (...args) => {
  console.debug("[tldr-ui]", ...args);
};

if (!noteDelete) {
  debugUi("noteDelete button not found");
}

const debugLog = (...args) => {
  if (DEBUG_RENDER) {
    const timestamp = new Date().toISOString();
    console.debug(`[tldr ${timestamp}]`, ...args);
  }
};

const debounceUpdate = (fn, waitMs) => {
  if (updateTimer) {
    clearTimeout(updateTimer);
  }
  updateTimer = setTimeout(fn, waitMs);
};

const hidePopover = () => {
  notePopover.classList.add("hidden");
  noteInput.value = "";
  activeHighlightId = null;
  pendingHighlight = null;
  if (noteDelete) {
    noteDelete.disabled = true;
  }
  renderNotesList([], []);
  renderHighlightsForAllPages();
};

const openConfirmModal = (config) => {
  pendingDelete = {
    type: config.type,
    id: config.id,
  };
  if (confirmTitle) {
    confirmTitle.textContent = config.title;
  }
  if (confirmBody) {
    confirmBody.textContent = config.body;
  }
  confirmDelete.textContent = config.confirmText || "Delete";
  confirmModal.classList.remove("hidden");
};

const closeConfirmModal = () => {
  pendingDelete = null;
  confirmDelete.textContent = "Delete";
  confirmModal.classList.add("hidden");
};

const openAddModal = () => {
  addModal.classList.remove("hidden");
  addUrlInput.value = "";
  addError.textContent = "";
  addUrlInput.focus();
};

const closeAddModal = () => {
  addModal.classList.add("hidden");
  addError.textContent = "";
};

const applyNotePopoverSize = (items) => {
  const totalLength = items.reduce((sum, item) => sum + (item.text?.length ?? 0), 0);
  let sizeClass = "note-popover--small";
  if (totalLength > 500) {
    sizeClass = "note-popover--large";
  } else if (totalLength > 200) {
    sizeClass = "note-popover--medium";
  }
  notePopover.classList.remove(...NOTE_POPOVER_SIZE_CLASSES);
  notePopover.classList.add(sizeClass);
};

const renderNotesList = (notes, aiMessages) => {
  noteList.innerHTML = "";
  const noteItems = (notes ?? []).map((note) => ({
    id: note.id,
    role: "user",
    text: note.noteText,
    createdAt: note.createdAt,
    pending: false,
  }));
  const aiItems = (aiMessages ?? []).map((message) => ({
    id: message.id,
    role: message.role,
    text: message.content ?? "",
    createdAt: message.createdAt,
    pending: Boolean(message.pending),
  }));
  const combined = [...noteItems, ...aiItems].sort((a, b) => {
    const aTime = a.createdAt ? Date.parse(a.createdAt) : 0;
    const bTime = b.createdAt ? Date.parse(b.createdAt) : 0;
    return aTime - bTime;
  });
  combined.forEach((item) => {
    const wrapper = document.createElement("div");
    wrapper.className =
      item.role === "assistant"
        ? "note-popover__message note-popover__message--assistant"
        : "note-popover__note";
    const author = document.createElement("div");
    author.className =
      item.role === "assistant"
        ? "note-popover__message-role"
        : "note-popover__author";
    author.textContent = item.role === "assistant" ? "AI" : defaultUserName;
    const body = document.createElement("div");
    if (item.pending && item.role === "assistant") {
      body.className = "note-popover__typing";
      body.textContent = "Thinking";
      const dots = document.createElement("span");
      dots.className = "note-popover__typing-dots";
      dots.textContent = "...";
      body.appendChild(dots);
    } else {
      body.textContent = item.text;
    }
    wrapper.appendChild(author);
    wrapper.appendChild(body);
    noteList.appendChild(wrapper);
  });
  applyNotePopoverSize(combined);
  if (!notePopover.classList.contains("hidden")) {
    const rect = notePopover.getBoundingClientRect();
    const { left, top } = clampPopover(rect.left, rect.top);
    notePopover.style.left = `${left}px`;
    notePopover.style.top = `${top}px`;
  }
  if (combined.length > 0) {
    requestAnimationFrame(() => {
      noteList.scrollTop = noteList.scrollHeight;
    });
  }
};

const positionPopover = (rect) => {
  notePopover.classList.remove("hidden");
  const margin = 12;
  const { offsetWidth, offsetHeight } = notePopover;
  const left = Math.min(rect.left, window.innerWidth - offsetWidth - margin);
  const top = Math.min(rect.bottom + 8, window.innerHeight - offsetHeight - margin);
  notePopover.style.left = `${Math.max(margin, left)}px`;
  notePopover.style.top = `${Math.max(margin, top)}px`;
};

const clampPopover = (left, top) => {
  const margin = 8;
  const maxLeft = window.innerWidth - notePopover.offsetWidth - margin;
  const maxTop = window.innerHeight - notePopover.offsetHeight - margin;
  return {
    left: Math.max(margin, Math.min(maxLeft, left)),
    top: Math.max(margin, Math.min(maxTop, top)),
  };
};

notePopover.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest("button, textarea, input, a, .note-popover__list")) return;
  isDraggingPopover = true;
  const rect = notePopover.getBoundingClientRect();
  dragStart = {
    offsetX: event.clientX - rect.left,
    offsetY: event.clientY - rect.top,
  };
  notePopover.classList.add("note-popover--dragging");
  event.preventDefault();
});

document.addEventListener("mousemove", (event) => {
  if (!isDraggingPopover || !dragStart) return;
  const nextLeft = event.clientX - dragStart.offsetX;
  const nextTop = event.clientY - dragStart.offsetY;
  const { left, top } = clampPopover(nextLeft, nextTop);
  notePopover.style.left = `${left}px`;
  notePopover.style.top = `${top}px`;
});

document.addEventListener("mouseup", () => {
  if (!isDraggingPopover) return;
  isDraggingPopover = false;
  dragStart = null;
  notePopover.classList.remove("note-popover--dragging");
});

const showPopoverForHighlight = (highlight, rect) => {
  renderNotesList(highlight.notes ?? [], highlight.aiMessages ?? []);
  activeHighlightId = highlight.id;
  pendingHighlight = null;
  debugUi("showPopoverForHighlight", { highlightId: highlight.id });
  positionPopover(rect);
  if (noteDelete) {
    noteDelete.disabled = false;
  }
  noteInput.focus();
};

const showPopoverForSelection = (selection, rect) => {
  renderNotesList([], []);
  activeHighlightId = null;
  pendingHighlight = selection;
  debugUi("showPopoverForSelection", {
    pageNumber: selection.pageNumber,
    rects: selection.rects.length,
  });
  renderHighlightsForPage(selection.pageNumber);
  positionPopover(rect);
  if (noteDelete) {
    noteDelete.disabled = false;
  }
  noteInput.focus();
  suppressCloseOnce = true;
  setTimeout(() => {
    suppressCloseOnce = false;
  }, 0);
};

const fetchPapers = async (query) => {
  const params = new URLSearchParams();
  params.set("sort", "last_viewed");
  if (query) {
    params.set("q", query);
  }
  const response = await fetch(`/api/papers?${params.toString()}`);
  if (!response.ok) {
    throw new Error("Failed to load papers");
  }
  return response.json();
};

const fetchHighlights = async (paperId) => {
  const response = await fetch(`/api/papers/${paperId}/highlights`);
  if (!response.ok) {
    return { items: [] };
  }
  return response.json();
};

const renderList = (items) => {
  listContainer.innerHTML = "";
  if (!items.length) {
    listContainer.innerHTML = "<div class='status'>No papers found.</div>";
    return;
  }

  const truncateTitle = (title, maxLength = 70) => {
    if (title.length <= maxLength) return title;
    const slice = title.slice(0, maxLength);
    const lastSpace = slice.lastIndexOf(" ");
    return `${slice.slice(0, lastSpace > 30 ? lastSpace : maxLength).trim()}...`;
  };

  const formatAuthors = (authors) => {
    if (!authors || authors.length === 0) return "Unknown author";
    if (authors.length <= 2) return authors.join(", ");
    return `${authors[0]}, ${authors[1]}, et al.`;
  };

  items.forEach((paper) => {
    const card = document.createElement("div");
    card.className = "paper-card";
    card.dataset.paperId = paper.id;
    card.innerHTML = `
      <div class="paper-card__title">${truncateTitle(paper.title)}</div>
      <div class="paper-card__meta">${formatAuthors(paper.authors)}</div>
      <div class="paper-card__meta">${paper.pageCount ? `${paper.pageCount} pages` : ""}</div>
    `;
    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "paper-card__delete";
    deleteButton.setAttribute("aria-label", "Delete paper");
    deleteButton.textContent = "X";
    deleteButton.addEventListener("click", (event) => {
      event.stopPropagation();
      openConfirmModal({
        type: "paper",
        id: paper.id,
        title: "Delete paper?",
        body: "Deleting a paper would also delete all notes associated with the paper.",
        confirmText: "Yes",
      });
    });
    card.appendChild(deleteButton);
    card.addEventListener("click", () => selectPaper(paper.id, card));
    listContainer.appendChild(card);
  });
};

const selectPaper = async (paperId, cardEl) => {
  const active = listContainer.querySelector(".paper-card.active");
  if (active) {
    active.classList.remove("active");
  }
  if (cardEl) {
    cardEl.classList.add("active");
  }

  hidePopover();

  if (currentPaperId) {
    updateReadingPosition().catch(() => undefined);
  }

  setStatus("Loading paper...");
  const response = await fetch(`/api/papers/${paperId}`);
  if (!response.ok) {
    setStatus("Failed to load paper details.");
    return;
  }
  const data = await response.json();
  currentPaperId = data.paper.id;
  currentReadingPosition = data.readingPosition ?? null;
  lastSentPosition = null;
  const highlightData = await fetchHighlights(paperId);
  currentHighlights = new Map(
    (highlightData.items ?? []).map((item) => [item.id, item]),
  );
  setStatus("Loading PDF...");
  loadPdf(`/api/papers/${paperId}/file`)
    .then(() => setStatus(""))
    .catch(() => setStatus("Failed to load PDF."));
};

const loadPdf = async (url) => {
  pagesContainer.innerHTML = "";
  debugLog("loadPdf start", { url });
  currentPdf = await pdfjsLib
    .getDocument({
      url,
      rangeChunkSize: 255 * 1024,
    })
    .promise;
  debugLog("loadPdf ready");
  const targetPage = currentReadingPosition?.pageNumber ?? 1;
  await renderPdf(targetPage);
};

const getCurrentPosition = () => {
  if (!currentPaperId || !currentPdf) return null;
  const scrollTop = viewer.scrollTop;
  const pages = Array.from(pagesContainer.querySelectorAll(".pdf-page"));
  let currentPage = null;
  for (let i = pages.length - 1; i >= 0; i -= 1) {
    const page = pages[i];
    if (page.offsetTop <= scrollTop + 4) {
      currentPage = page;
      break;
    }
  }
  if (!currentPage) return null;
  const pageNumber = Number(currentPage.dataset.pageNumber);
  const pageHeight = currentPage.clientHeight;
  const scrollY = Math.min(
    1,
    Math.max(0, (scrollTop - currentPage.offsetTop) / pageHeight),
  );
  const roundedScroll = Math.round(scrollY * 100) / 100;
  return {
    paperId: currentPaperId,
    pageNumber,
    scrollY: roundedScroll,
  };
};

const createPageContainer = (pageNumber) => {
  const container = document.createElement("div");
  container.className = "pdf-page";
  container.dataset.pageNumber = String(pageNumber);

  const canvas = document.createElement("canvas");
  container.appendChild(canvas);

  const textLayer = document.createElement("div");
  textLayer.className = "text-layer textLayer";
  container.appendChild(textLayer);

  const highlightLayer = document.createElement("div");
  highlightLayer.className = "highlight-layer";
  container.appendChild(highlightLayer);

  return { container, canvas, textLayer, highlightLayer };
};

const setPageSize = (container, viewport) => {
  const cssWidth = viewport.width / deviceScale;
  const cssHeight = viewport.height / deviceScale;
  container.style.width = `${cssWidth}px`;
  container.style.height = `${cssHeight}px`;
};

const ensureViewport = async (pdfRef, pageNumber) => {
  if (pageViewportCache.has(pageNumber)) {
    return pageViewportCache.get(pageNumber);
  }
  const page = await pdfRef.getPage(pageNumber);
  const viewport = page.getViewport({ scale: currentScale * deviceScale });
  pageViewportCache.set(pageNumber, viewport);
  return viewport;
};

const renderPage = async (pdfRef, pageNumber, pageElements) => {
  if (pdfRef !== currentPdf) return;
  const state = pageRenderState.get(pageNumber);
  if (state === "rendering" || state === "done") return;
  pageRenderState.set(pageNumber, "rendering");
  debugLog("renderPage start", { pageNumber });

  const elements = pageElements.get(pageNumber);
  if (!elements) return;

  const page = await pdfRef.getPage(pageNumber);
  const viewport =
    pageViewportCache.get(pageNumber) ??
    page.getViewport({ scale: currentScale * deviceScale });
  pageViewportCache.set(pageNumber, viewport);
  setPageSize(elements.container, viewport);

  await renderPageContent(pdfRef, pageNumber, viewport, elements);
  pageRenderState.set(pageNumber, "done");
  debugLog("renderPage done", { pageNumber });
};

const renderHighlightsForPage = (pageNumber) => {
  const pageEl = pagesContainer.querySelector(
    `.pdf-page[data-page-number='${pageNumber}']`,
  );
  if (!pageEl) return;
  const layer = pageEl.querySelector(".highlight-layer");
  if (!layer) return;
  layer.innerHTML = "";
  const pageWidth = pageEl.clientWidth;
  const pageHeight = pageEl.clientHeight;
  if (!pageWidth || !pageHeight) return;

  currentHighlights.forEach((highlight) => {
    if (highlight.pageNumber !== pageNumber) return;
    highlight.rects.forEach((rect) => {
      const rectEl = document.createElement("div");
      rectEl.className = "highlight-rect";
      rectEl.style.left = `${rect.x * pageWidth}px`;
      rectEl.style.top = `${rect.y * pageHeight}px`;
      rectEl.style.width = `${rect.width * pageWidth}px`;
      rectEl.style.height = `${rect.height * pageHeight}px`;
      const highlightId = String(highlight.id);
      rectEl.dataset.highlightId = highlightId;
      rectEl.addEventListener("click", (event) => {
        event.stopPropagation();
        fetchHighlight(Number(highlightId), rectEl.getBoundingClientRect());
      });
      layer.appendChild(rectEl);
    });
  });

  if (pendingHighlight && pendingHighlight.pageNumber === pageNumber) {
    pendingHighlight.rects.forEach((rect) => {
      const rectEl = document.createElement("div");
      rectEl.className = "highlight-rect pending";
      rectEl.style.left = `${rect.x * pageWidth}px`;
      rectEl.style.top = `${rect.y * pageHeight}px`;
      rectEl.style.width = `${rect.width * pageWidth}px`;
      rectEl.style.height = `${rect.height * pageHeight}px`;
      layer.appendChild(rectEl);
    });
  }
};

const fetchHighlight = async (highlightId, rect) => {
  const response = await fetch(`/api/highlights/${highlightId}`);
  if (!response.ok) {
    const fallback = currentHighlights.get(highlightId);
    if (fallback) {
      showPopoverForHighlight(fallback, rect);
    }
    return;
  }
  const data = await response.json();
  const highlight = data.highlight;
  currentHighlights.set(highlight.id, highlight);
  showPopoverForHighlight(highlight, rect);
};

const renderHighlightsForAllPages = () => {
  const pages = pagesContainer.querySelectorAll(".pdf-page");
  pages.forEach((pageEl) => {
    const pageNumber = Number(pageEl.dataset.pageNumber);
    renderHighlightsForPage(pageNumber);
  });
};

const renderTextLayer = async (page, textLayer, viewport) => {
  const textContent = await page.getTextContent();
  textLayer.innerHTML = "";
  textLayer.style.width = `${viewport.width}px`;
  textLayer.style.height = `${viewport.height}px`;
  const task = pdfjsLib.renderTextLayer({
    textContent,
    container: textLayer,
    viewport,
    textDivs: [],
  });
  await (task.promise ?? task);
};

const renderPageContent = async (pdfRef, pageNumber, viewport, elements) => {
  debugLog("renderPageContent start", { pageNumber });
  const { canvas, textLayer } = elements;
  const context = canvas.getContext("2d");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const cssWidth = viewport.width / deviceScale;
  const cssHeight = viewport.height / deviceScale;
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
  elements.container.style.setProperty("--scale-factor", currentScale);
  const page = await pdfRef.getPage(pageNumber);

  debugLog("renderCanvas start", { pageNumber });
  await page.render({ canvasContext: context, viewport }).promise;
  debugLog("renderCanvas done", { pageNumber });

  const textViewport = page.getViewport({ scale: currentScale });
  const scheduleText = () => {
    renderTextLayer(page, textLayer, textViewport)
      .then(() => {
        renderHighlightsForPage(pageNumber);
        debugLog("renderText done", { pageNumber });
      })
      .catch(() => undefined);
  };

  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(scheduleText, { timeout: 2000 });
  } else {
    setTimeout(scheduleText, 0);
  }

  debugLog("renderPageContent done", { pageNumber });
};

const renderPdf = async (targetPageNumber) => {
  pagesContainer.innerHTML = "";
  const pdfRef = currentPdf;
  const pageCount = pdfRef.numPages;
  const targetPage = Math.min(Math.max(1, targetPageNumber), pageCount);
  const pageElements = new Map();
  pageRenderState = new Map();
  pageViewportCache = new Map();
  currentPageElements = pageElements;

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const elements = createPageContainer(pageNumber);
    pageElements.set(pageNumber, elements);
    pagesContainer.appendChild(elements.container);
  }

  const targetViewport = await ensureViewport(pdfRef, targetPage);
  const targetElements = pageElements.get(targetPage);
  if (targetElements) {
    setPageSize(targetElements.container, targetViewport);
    await renderPageContent(pdfRef, targetPage, targetViewport, targetElements);
    pageRenderState.set(targetPage, "done");
    debugLog("renderPdf target rendered", { targetPage, pageCount });
  }

  restoreReadingPosition();
  renderHighlightsForPage(targetPage);

  setTimeout(() => {
    primePageSizes(pdfRef, pageCount, pageElements);
    renderVisiblePages(pdfRef, pageCount, pageElements);
  }, 0);
};

const primePageSizes = async (pdfRef, pageCount, pageElements) => {
  debugLog("primePageSizes start", { pageCount });
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    if (pdfRef !== currentPdf) return;
    const elements = pageElements.get(pageNumber);
    if (!elements) continue;
    if (pageViewportCache.has(pageNumber)) continue;
    const viewport = await ensureViewport(pdfRef, pageNumber);
    setPageSize(elements.container, viewport);
  }
  debugLog("primePageSizes done");
  renderVisiblePages(pdfRef, pageCount, pageElements);
};

const renderVisiblePages = (pdfRef, pageCount, pageElements) => {
  if (pdfRef !== currentPdf) return;
  const scrollTop = viewer.scrollTop;
  const viewportHeight = viewer.clientHeight;
  const buffer = viewportHeight * 1.5;
  const minY = Math.max(0, scrollTop - buffer);
  const maxY = scrollTop + viewportHeight + buffer;
  const signature = `${Math.round(minY)}-${Math.round(maxY)}`;
  if (lastVisibleLog !== signature) {
    lastVisibleLog = signature;
    debugLog("renderVisiblePages", { scrollTop, viewportHeight, minY, maxY });
  }

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const elements = pageElements.get(pageNumber);
    if (!elements) continue;
    const top = elements.container.offsetTop;
    const height = elements.container.clientHeight;
    if (!height) continue;
    if (top + height < minY || top > maxY) continue;
    debugLog("renderVisiblePages enqueue", { pageNumber });
    renderPage(pdfRef, pageNumber, pageElements).catch(() => undefined);
  }
};

const restoreReadingPosition = () => {
  if (!currentReadingPosition) return;
  const { pageNumber, scrollY } = currentReadingPosition;
  const pageEl = pagesContainer.querySelector(
    `.pdf-page[data-page-number='${pageNumber}']`,
  );
  if (!pageEl) return;
  const pageTop = pageEl.offsetTop;
  const pageHeight = pageEl.clientHeight;
  viewer.scrollTop = pageTop + pageHeight * scrollY;
};

const getSelectionData = () => {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const startNode =
    range.startContainer.nodeType === Node.TEXT_NODE
      ? range.startContainer.parentElement
      : range.startContainer;
  const endNode =
    range.endContainer.nodeType === Node.TEXT_NODE
      ? range.endContainer.parentElement
      : range.endContainer;
  if (!startNode || !endNode) return null;
  if (!startNode.closest(".text-layer")) return null;
  const pageEl = startNode.closest(".pdf-page");
  if (!pageEl || endNode.closest(".pdf-page") !== pageEl) return null;
  const pageRect = pageEl.getBoundingClientRect();
  const rects = Array.from(range.getClientRects())
    .filter((rect) => rect.width > 1 && rect.height > 1)
    .map((rect) => {
      const x = (rect.left - pageRect.left) / pageRect.width;
      const y = (rect.top - pageRect.top) / pageRect.height;
      const width = rect.width / pageRect.width;
      const height = rect.height / pageRect.height;
      return {
        x: Math.max(0, Math.min(1, x)),
        y: Math.max(0, Math.min(1, y)),
        width: Math.max(0, Math.min(1, width)),
        height: Math.max(0, Math.min(1, height)),
      };
    })
    .filter((rect) => rect.width > 0 && rect.height > 0);
  if (!rects.length) return null;
  const anchorRect = range.getBoundingClientRect();
  const selectionText = selection.toString().replace(/\s+/g, " ").trim();
  return {
    pageNumber: Number(pageEl.dataset.pageNumber),
    rects,
    anchorRect: anchorRect.width ? anchorRect : pageRect,
    text: selectionText,
  };
};

const createHighlight = async (selection, noteText, options = {}) => {
  if (!currentPaperId) return;
  const token = pendingHighlightToken;
  const showPopover = options.showPopover !== false;
  debugUi("createHighlight", {
    paperId: currentPaperId,
    pageNumber: selection.pageNumber,
    noteLength: noteText.length,
  });
  const response = await fetch(`/api/papers/${currentPaperId}/highlights`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pageNumber: selection.pageNumber,
      rects: selection.rects,
      noteText,
      highlightText: selection.text,
    }),
  });
  if (!response.ok) {
    debugUi("createHighlight failed", { status: response.status });
    setStatus("Unable to save highlight.");
    return;
  }
  const data = await response.json();
  const highlight = data.highlight;
  if (token !== pendingHighlightToken) {
    return null;
  }
  if (token === pendingHighlightCancelToken) {
    pendingHighlightCancelToken = 0;
    await fetch(`/api/highlights/${highlight.id}`, { method: "DELETE" }).catch(
      () => undefined,
    );
    return null;
  }
  currentHighlights.set(highlight.id, highlight);
  pendingHighlight = null;
  activeHighlightId = highlight.id;
  renderHighlightsForPage(highlight.pageNumber);
  if (showPopover) {
    showPopoverForHighlight(highlight, selection.anchorRect);
  }
  return highlight;
};

const addNoteToHighlight = async (highlightId, noteText) => {
  const response = await fetch(`/api/highlights/${highlightId}/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ noteText }),
  });
  if (!response.ok) {
    setStatus("Unable to save note.");
    return;
  }
  const data = await response.json();
  const highlight = data.highlight;
  currentHighlights.set(highlight.id, highlight);
  renderNotesList(highlight.notes ?? [], highlight.aiMessages ?? []);
};

const askAiForHighlight = async (highlightId, question, highlightText) => {
  debugUi("askAiForHighlight", {
    highlightId,
    questionLength: question.length,
    hasHighlightText: Boolean(highlightText),
  });
  const response = await fetch(`/api/highlights/${highlightId}/ask-ai`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, highlightText }),
  });
  if (!response.ok) {
    const payload = await response.text().catch(() => "");
    debugUi("askAiForHighlight failed", {
      status: response.status,
      payload,
    });
    setStatus("Unable to get AI response.");
    return null;
  }
  const data = await response.json();
  return data.messages ?? [];
};

const updateReadingPosition = async () => {
  const position = getCurrentPosition();
  if (!position) return;

  if (
    lastSentPosition &&
    lastSentPosition.paperId === position.paperId &&
    lastSentPosition.pageNumber === position.pageNumber &&
    Math.abs(lastSentPosition.scrollY - position.scrollY) < 0.01
  ) {
    return;
  }

  await fetch(`/api/papers/${currentPaperId}/reading-position`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      position,
    }),
  });

  lastSentPosition = position;
};

viewer.addEventListener("scroll", () => {
  debounceUpdate(() => {
    updateReadingPosition().catch(() => undefined);
  }, 600);
  if (scrollRenderTimer) {
    cancelAnimationFrame(scrollRenderTimer);
  }
  scrollRenderTimer = requestAnimationFrame(() => {
    if (!currentPdf || !currentPageElements) return;
    renderVisiblePages(currentPdf, currentPdf.numPages, currentPageElements);
  });
});

viewer.addEventListener("mouseup", () => {
  const selection = getSelectionData();
  if (!selection) return;
  showPopoverForSelection(selection, selection.anchorRect);
  pendingHighlight = selection;
  pendingHighlightToken += 1;
  pendingHighlightCancelToken = 0;
  const token = pendingHighlightToken;
  pendingHighlightCreate = createHighlight(selection, "", {
    showPopover: false,
  })
    .then((highlight) => {
      if (!highlight) return;
      if (token !== pendingHighlightToken) return;
      currentHighlights.set(highlight.id, highlight);
    })
    .catch(() => {
      setStatus("Unable to save highlight.");
    })
    .finally(() => {
      pendingHighlightCreate = null;
    });
  window.getSelection().removeAllRanges();
});

noteSave.addEventListener("click", async () => {
  const noteText = noteInput.value.trim();
  if (!noteText) {
    hidePopover();
    return;
  }
  if (pendingHighlight) {
    debugUi("noteSave for pendingHighlight");
    await createHighlight(pendingHighlight, noteText);
  } else if (activeHighlightId) {
    debugUi("noteSave for activeHighlight", { highlightId: activeHighlightId });
    await addNoteToHighlight(activeHighlightId, noteText);
  }
  noteInput.value = "";
  hidePopover();
});

noteAskAi.addEventListener("click", async () => {
  const question = noteInput.value.trim();
  if (!question) {
    hidePopover();
    return;
  }
  debugUi("noteAskAi click", {
    activeHighlightId,
    pendingHighlight: Boolean(pendingHighlight),
  });
  noteAskAi.disabled = true;
  let highlightId = activeHighlightId;
  let highlightText = null;
  if (pendingHighlight) {
    highlightText = pendingHighlight.text;
    if (pendingHighlightCreate) {
      debugUi("noteAskAi awaiting pending highlight create");
      await pendingHighlightCreate;
    }
    if (!activeHighlightId) {
      debugUi("noteAskAi create highlight after pending");
      const highlight = await createHighlight(pendingHighlight, "", {
        showPopover: false,
      });
      if (highlight) {
        currentHighlights.set(highlight.id, highlight);
        highlightId = highlight.id;
        activeHighlightId = highlight.id;
        renderHighlightsForPage(highlight.pageNumber);
      }
    }
  }
  if (!highlightId) {
    debugUi("noteAskAi missing highlightId");
    setStatus("Select a highlight before asking AI.");
    noteAskAi.disabled = false;
    return;
  }
  const highlight = currentHighlights.get(highlightId) || {
    id: highlightId,
    notes: [],
    aiMessages: [],
  };
  const now = new Date().toISOString();
  const optimisticMessages = [
    ...(highlight.aiMessages ?? []),
    {
      id: `optimistic-user-${Date.now()}`,
      role: "user",
      content: question,
      createdAt: now,
    },
    {
      id: `optimistic-ai-${Date.now()}`,
      role: "assistant",
      content: "",
      createdAt: now,
      pending: true,
    },
  ];
  renderNotesList(highlight.notes ?? [], optimisticMessages);
  noteInput.value = "";
  noteInput.focus();

  const messages = await askAiForHighlight(highlightId, question, highlightText);
  if (messages) {
    const highlight = currentHighlights.get(highlightId) || { id: highlightId };
    highlight.aiMessages = messages;
    currentHighlights.set(highlightId, highlight);
    renderNotesList(highlight.notes ?? [], messages);
  } else {
    renderNotesList(highlight.notes ?? [], highlight.aiMessages ?? []);
  }
  noteAskAi.disabled = false;
});

noteDelete.addEventListener("click", async () => {
  if (!activeHighlightId && pendingHighlight) {
    debugUi("noteDelete cancel pending highlight");
    pendingHighlightCancelToken = pendingHighlightToken;
    pendingHighlight = null;
    hidePopover();
    renderHighlightsForAllPages();
    return;
  }
  if (!activeHighlightId) return;
  debugUi("noteDelete click", { highlightId: activeHighlightId });
  notePopover.classList.add("hidden");
  openConfirmModal({
    type: "highlight",
    id: activeHighlightId,
    title: "Delete highlight?",
    body: "This will remove the highlight and all of its notes.",
    confirmText: "Delete",
  });
});

noteDelete.addEventListener(
  "click",
  () => {
    debugUi("noteDelete capture click", {
      target: "note-delete",
      activeHighlightId,
      popoverHidden: notePopover.classList.contains("hidden"),
    });
  },
  { capture: true },
);

confirmCancel.addEventListener("click", () => {
  debugUi("confirmCancel click");
  const wasHighlight = pendingDelete?.type === "highlight";
  closeConfirmModal();
  if (wasHighlight) {
    notePopover.classList.remove("hidden");
    noteInput.focus();
  }
});

confirmDelete.addEventListener("click", async () => {
  if (!pendingDelete) return;
  if (pendingDelete.type === "highlight") {
    debugUi("confirmDelete click", { highlightId: pendingDelete.id });
    const response = await fetch(`/api/highlights/${pendingDelete.id}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      const payload = await response.text().catch(() => "");
      debugUi("confirmDelete failed", {
        status: response.status,
        payload,
      });
      setStatus("Unable to delete highlight.");
      closeConfirmModal();
      notePopover.classList.remove("hidden");
      return;
    }
    currentHighlights.delete(pendingDelete.id);
    closeConfirmModal();
    hidePopover();
    return;
  }

  if (pendingDelete.type === "paper") {
    debugUi("confirmDelete click", { paperId: pendingDelete.id });
    const response = await fetch(`/api/papers/${pendingDelete.id}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      const payload = await response.text().catch(() => "");
      debugUi("confirmDelete failed", {
        status: response.status,
        payload,
      });
      setStatus("Unable to delete paper.");
      closeConfirmModal();
      return;
    }
    if (currentPaperId === pendingDelete.id) {
      currentPaperId = null;
      currentPdf = null;
      currentReadingPosition = null;
      currentHighlights = new Map();
      lastSentPosition = null;
      pagesContainer.innerHTML = "";
      hidePopover();
      setStatus("Select a paper.");
    }
    closeConfirmModal();
    const data = await fetchPapers(searchInput.value.trim()).catch(() => null);
    if (data?.items) {
      renderList(data.items);
    }
    return;
  }
});

confirmModal.addEventListener("click", (event) => {
  if (event.target === confirmModal) {
    closeConfirmModal();
  }
});

addButton.addEventListener("click", () => {
  openAddModal();
});

addCancel.addEventListener("click", () => {
  closeAddModal();
});

addModal.addEventListener("click", (event) => {
  if (event.target === addModal) {
    closeAddModal();
  }
});

addConfirm.addEventListener("click", async () => {
  const url = addUrlInput.value.trim();
  if (!url) {
    addError.textContent = "Please enter a document URL.";
    return;
  }
  addConfirm.disabled = true;
  try {
    const response = await fetch("/api/papers/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      addError.textContent = data?.message || "Failed to add paper.";
      return;
    }
    const currentList = await fetchPapers(searchInput.value.trim());
    renderList(currentList.items || []);
    setStatus("");
    closeAddModal();
  } catch {
    addError.textContent = "Failed to add paper.";
  } finally {
    addConfirm.disabled = false;
  }
});

document.addEventListener("click", (event) => {
  if (notePopover.classList.contains("hidden")) return;
  if (suppressCloseOnce) return;
  if (notePopover.contains(event.target)) return;
  if (event.target.closest(".highlight-rect")) return;
  if (pendingHighlight && event.target.closest(".text-layer")) return;
  hidePopover();
});

document.addEventListener(
  "click",
  (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.id === "note-delete" || target.closest("#note-delete")) {
      debugUi("document saw delete click", {
        activeHighlightId,
        popoverHidden: notePopover.classList.contains("hidden"),
      });
    }
  },
  { capture: true },
);

window.addEventListener("beforeunload", () => {
  const position = getCurrentPosition();
  if (!position) return;
  const payload = JSON.stringify({ position });
  const blob = new Blob([payload], { type: "application/json" });
  navigator.sendBeacon(
    `/api/papers/${position.paperId}/reading-position`,
    blob,
  );
});

searchInput.addEventListener("input", async (event) => {
  const query = event.target.value.trim();
  try {
    const data = await fetchPapers(query);
    renderList(data.items || []);
  } catch {
    setStatus("Unable to load papers.");
  }
});

const bootstrap = async () => {
  setStatus("Loading papers...");
  try {
    const data = await fetchPapers("");
    renderList(data.items || []);
    setStatus("");
  } catch {
    setStatus("Unable to load papers.");
  }
};

bootstrap();
