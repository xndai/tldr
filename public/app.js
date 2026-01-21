const pdfjsLib = window.pdfjsLib;

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

const listContainer = document.getElementById("paper-list");
const searchInput = document.getElementById("search");
const statusEl = document.getElementById("status");
const viewerTitle = document.getElementById("viewer-title");
const viewer = document.getElementById("viewer");
const pagesContainer = document.getElementById("pdf-pages");
const zoomLabel = document.getElementById("zoom-label");

const zoomInButton = document.getElementById("zoom-in");
const zoomOutButton = document.getElementById("zoom-out");

let currentScale = 1.0;
let currentPdf = null;
let currentPaperId = null;
let currentReadingPosition = null;
let updateTimer = null;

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

  setStatus("Loading paper...");
  const response = await fetch(`/api/papers/${paperId}`);
  if (!response.ok) {
    setStatus("Failed to load paper details.");
    return;
  }
  const data = await response.json();
  currentPaperId = data.paper.id;
  currentReadingPosition = data.readingPosition ?? null;
  viewerTitle.textContent = data.paper.title;
  await loadPdf(`/api/papers/${paperId}/file`);
  setStatus("");
};

const loadPdf = async (url) => {
  pagesContainer.innerHTML = "";
  currentPdf = await pdfjsLib.getDocument(url).promise;
  await renderPdf();
  restoreReadingPosition();
};

const renderPdf = async () => {
  pagesContainer.innerHTML = "";
  const pageCount = currentPdf.numPages;
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = await currentPdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: currentScale });
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    canvas.width = viewport.width;
    canvas.height = viewport.height;

    const container = document.createElement("div");
    container.className = "pdf-page";
    container.dataset.pageNumber = String(pageNumber);
    container.appendChild(canvas);
    pagesContainer.appendChild(container);

    await page.render({ canvasContext: context, viewport }).promise;
  }
  zoomLabel.textContent = `${Math.round(currentScale * 100)}%`;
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
  if (!currentPaperId || !currentPdf) return;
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
  if (!currentPage) return;
  const pageNumber = Number(currentPage.dataset.pageNumber);
  const pageHeight = currentPage.clientHeight;
  const scrollY = Math.min(
    1,
    Math.max(0, (scrollTop - currentPage.offsetTop) / pageHeight),
  );

  await fetch(`/api/papers/${currentPaperId}/reading-position`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      position: {
        paperId: currentPaperId,
        pageNumber,
        scrollY,
      },
    }),
  });
};

viewer.addEventListener("scroll", () => {
  debounceUpdate(() => {
    updateReadingPosition().catch(() => undefined);
  }, 600);
});

zoomInButton.addEventListener("click", async () => {
  if (!currentPdf) return;
  currentScale = Math.min(2.0, currentScale + 0.1);
  await renderPdf();
  restoreReadingPosition();
});

zoomOutButton.addEventListener("click", async () => {
  if (!currentPdf) return;
  currentScale = Math.max(0.5, currentScale - 0.1);
  await renderPdf();
  restoreReadingPosition();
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
