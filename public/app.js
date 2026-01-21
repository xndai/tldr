const pdfjsLib = window.pdfjsLib;

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

const listContainer = document.getElementById("paper-list");
const searchInput = document.getElementById("search");
const statusEl = document.getElementById("status");
const viewer = document.getElementById("viewer");
const pagesContainer = document.getElementById("pdf-pages");

const currentScale = 1.0;
let currentPdf = null;
let currentPaperId = null;
let currentReadingPosition = null;
let updateTimer = null;
let lastSentPosition = null;

const setStatus = (message) => {
  statusEl.textContent = message;
};

const debounceUpdate = (fn, waitMs) => {
  if (updateTimer) {
    clearTimeout(updateTimer);
  }
  updateTimer = setTimeout(fn, waitMs);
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

const renderList = (items) => {
  listContainer.innerHTML = "";
  if (!items.length) {
    listContainer.innerHTML = "<div class='status'>No papers found.</div>";
    return;
  }

  items.forEach((paper) => {
    const card = document.createElement("div");
    card.className = "paper-card";
    card.dataset.paperId = paper.id;
    card.innerHTML = `
      <div class="paper-card__title">${paper.title}</div>
      <div class="paper-card__meta">${paper.authors.join(", ") || "Unknown author"}</div>
      <div class="paper-card__meta">${paper.pageCount ? `${paper.pageCount} pages` : ""}</div>
    `;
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
  await loadPdf(`/api/papers/${paperId}/file`);
  setStatus("");
};

const loadPdf = async (url) => {
  pagesContainer.innerHTML = "";
  currentPdf = await pdfjsLib.getDocument(url).promise;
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

const renderPdf = async (targetPageNumber) => {
  pagesContainer.innerHTML = "";
  const pdfRef = currentPdf;
  const pageCount = pdfRef.numPages;
  const targetPage = Math.min(Math.max(1, targetPageNumber), pageCount);
  const viewports = new Map();

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const container = document.createElement("div");
    container.className = "pdf-page";
    container.dataset.pageNumber = String(pageNumber);
    pagesContainer.appendChild(container);
  }

  for (let pageNumber = 1; pageNumber <= targetPage; pageNumber += 1) {
    const page = await pdfRef.getPage(pageNumber);
    const viewport = page.getViewport({ scale: currentScale });
    viewports.set(pageNumber, viewport);
    const container = pagesContainer.querySelector(
      `.pdf-page[data-page-number='${pageNumber}']`,
    );
    if (container) {
      container.style.width = `${viewport.width}px`;
      container.style.height = `${viewport.height}px`;
    }
    if (pageNumber === targetPage) {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      if (container) {
        container.appendChild(canvas);
      }
      await page.render({ canvasContext: context, viewport }).promise;
    }
  }

  restoreReadingPosition();

  setTimeout(() => {
    renderRemainingPages(pdfRef, pageCount, viewports, targetPage);
  }, 0);
};

const renderRemainingPages = async (pdfRef, pageCount, viewports, targetPage) => {
  if (pdfRef !== currentPdf) return;
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    if (pageNumber === targetPage) continue;
    const container = pagesContainer.querySelector(
      `.pdf-page[data-page-number='${pageNumber}']`,
    );
    if (!container) continue;
    if (container.querySelector("canvas")) continue;

    const page = await pdfRef.getPage(pageNumber);
    const viewport = viewports.get(pageNumber) ?? page.getViewport({ scale: currentScale });
    viewports.set(pageNumber, viewport);
    container.style.width = `${viewport.width}px`;
    container.style.height = `${viewport.height}px`;

    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    container.appendChild(canvas);
    await page.render({ canvasContext: context, viewport }).promise;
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
});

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
