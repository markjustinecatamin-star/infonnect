/**
 * Infonnect — Safe DOM Rendering, Accessibility & Network Status Utilities
 *
 * Security mandate: All untrusted text is rendered via safe DOM nodes
 * (textContent) or escaped through escapeHtml(). URLs are strictly validated
 * to block javascript: / data: URI injection.
 */

const HTML_ESCAPE_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

export function sanitizeUrl(url) {
  const trimmed = String(url ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/")) return trimmed;

  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
    return "";
  } catch {
    return "";
  }
}

export function slugify(text) {
  const base = String(text ?? "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 72);

  return `${base || "article"}-${Date.now().toString(36)}`;
}

export function formatDate(isoString) {
  if (!isoString) return "Unpublished";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/**
 * Populates a container element with safe textContent paragraph nodes (zero innerHTML).
 */
export function renderSafeParagraphsInto(container, content) {
  if (!container) return;
  container.replaceChildren();

  const blocks = String(content ?? "")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  for (const block of blocks) {
    const p = document.createElement("p");
    p.className = "mb-4 leading-relaxed";

    const lines = block.split("\n");
    lines.forEach((line, idx) => {
      if (idx > 0) p.appendChild(document.createElement("br"));
      p.appendChild(document.createTextNode(line));
    });

    container.appendChild(p);
  }
}

/**
 * Builds an accessible news card DOM element safely without innerHTML.
 */
export function createArticleCardElement(article) {
  const card = document.createElement("article");
  card.className =
    "flex flex-col rounded-lg border border-slate-200 bg-white shadow-sm transition hover:shadow-md overflow-hidden";

  const safeCover = sanitizeUrl(article.cover_image_url);
  if (safeCover) {
    const img = document.createElement("img");
    img.src = safeCover;
    img.alt = String(article.title ?? "");
    img.loading = "lazy";
    img.className = "h-44 w-full object-cover rounded-t-lg bg-slate-200";
    card.appendChild(img);
  }

  const body = document.createElement("div");
  body.className = "flex flex-1 flex-col p-4";

  const metaTop = document.createElement("div");
  metaTop.className =
    "mb-2 flex items-center gap-2 text-xs font-medium text-slate-600";

  if (article.is_breaking) {
    const breaking = document.createElement("span");
    breaking.className =
      "inline-block rounded bg-red-700 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-white";
    breaking.textContent = "Breaking";
    metaTop.appendChild(breaking);
  }

  const category = document.createElement("span");
  category.className = "uppercase tracking-wider text-sky-800";
  category.textContent = article.category || "General";
  metaTop.appendChild(category);
  body.appendChild(metaTop);

  const heading = document.createElement("h3");
  heading.className = "mb-2 text-lg font-bold leading-snug text-slate-900";
  const link = document.createElement("a");
  link.href = `/article.html?slug=${encodeURIComponent(article.slug || "")}`;
  link.className =
    "hover:underline focus:outline-none focus:ring-2 focus:ring-sky-600";
  link.textContent = article.title || "Untitled";
  heading.appendChild(link);
  body.appendChild(heading);

  const excerpt = document.createElement("p");
  excerpt.className = "mb-4 flex-1 text-sm text-slate-700";
  excerpt.textContent = article.excerpt || article.content?.slice(0, 140) || "";
  body.appendChild(excerpt);

  const footer = document.createElement("div");
  footer.className =
    "mt-auto flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500";

  const author = document.createElement("span");
  author.textContent = article.author?.full_name || "Infonnect Desk";

  const time = document.createElement("time");
  const rawDate = article.published_at || article.created_at || "";
  time.dateTime = rawDate;
  time.textContent = formatDate(rawDate);

  footer.appendChild(author);
  footer.appendChild(time);
  body.appendChild(footer);

  card.appendChild(body);
  return card;
}

export function showToast(message, type = "info") {
  let container = document.getElementById("infonnect-toast-root");
  if (!container) {
    container = document.createElement("div");
    container.id = "infonnect-toast-root";
    container.setAttribute("aria-live", "polite");
    container.className =
      "fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm";
    document.body.appendChild(container);
  }

  const colorMap = {
    success: "bg-emerald-800 text-white",
    error: "bg-red-800 text-white",
    warning: "bg-amber-700 text-white",
    info: "bg-slate-900 text-white",
  };

  const toast = document.createElement("div");
  toast.role = "status";
  toast.className = `rounded-md px-4 py-3 text-sm font-medium shadow-lg transition-opacity ${
    colorMap[type] || colorMap.info
  }`;
  toast.textContent = String(message ?? "");
  container.appendChild(toast);

  window.setTimeout(() => {
    toast.style.opacity = "0";
    window.setTimeout(() => toast.remove(), 300);
  }, 4000);
}

export function initNetworkBadge(elementId = "network-status-badge") {
  const badge = document.getElementById(elementId);
  if (!badge) return;

  const update = () => {
    const online = navigator.onLine;
    badge.textContent = online ? "Online" : "Offline Mode";
    badge.setAttribute(
      "aria-label",
      online
        ? "Connected to internet"
        : "Reading offline from cached articles"
    );
    badge.className = online
      ? "inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-900"
      : "inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900";
  };

  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  update();
}

export function initAccessibilityControls() {
  const CONTRAST_KEY = "infonnect-pref-high-contrast";
  const DYSLEXIA_KEY = "infonnect-pref-dyslexia";

  const applyPrefs = () => {
    document.documentElement.classList.toggle(
      "a11y-high-contrast",
      localStorage.getItem(CONTRAST_KEY) === "1"
    );
    document.documentElement.classList.toggle(
      "a11y-dyslexia",
      localStorage.getItem(DYSLEXIA_KEY) === "1"
    );
  };

  applyPrefs();

  const contrastBtn = document.getElementById("toggle-contrast");
  if (contrastBtn) {
    contrastBtn.setAttribute(
      "aria-pressed",
      String(localStorage.getItem(CONTRAST_KEY) === "1")
    );
    contrastBtn.addEventListener("click", () => {
      const next = localStorage.getItem(CONTRAST_KEY) !== "1";
      localStorage.setItem(CONTRAST_KEY, next ? "1" : "0");
      contrastBtn.setAttribute("aria-pressed", String(next));
      applyPrefs();
    });
  }

  const dyslexiaBtn = document.getElementById("toggle-dyslexia");
  if (dyslexiaBtn) {
    dyslexiaBtn.setAttribute(
      "aria-pressed",
      String(localStorage.getItem(DYSLEXIA_KEY) === "1")
    );
    dyslexiaBtn.addEventListener("click", () => {
      const next = localStorage.getItem(DYSLEXIA_KEY) !== "1";
      localStorage.setItem(DYSLEXIA_KEY, next ? "1" : "0");
      dyslexiaBtn.setAttribute("aria-pressed", String(next));
      applyPrefs();
    });
  }
}