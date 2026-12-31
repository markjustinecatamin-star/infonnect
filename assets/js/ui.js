/**
 * Infonnect — Safe DOM Rendering, Accessibility, SVG Icons & Offline Utilities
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

const OFFLINE_PHOTO_PLACEHOLDER = "/assets/icons/offline-photo.svg";

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

export function sanitizeUrl(url) {
  const trimmed = String(url ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/")) return trimmed;

  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "blob:"
    ) {
      return parsed.href;
    }
    return "";
  } catch {
    return "";
  }
}

export function slugify(text) {
  const base =
    String(text ?? "")
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "story";

  const shortId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 4)
      : Math.random().toString(36).slice(2, 6);

  return `${base}-${shortId}`;
}

export function formatCategoryLabel(slug) {
  const raw = String(slug ?? "general").trim();
  const labels = {
    general: "General News",
    tech: "Tech & Innovation",
    opinion: "Editorial & Opinion",
    announcements: "Announcements",
  };
  if (labels[raw.toLowerCase()]) return labels[raw.toLowerCase()];
  return raw
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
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

export function formatRelativeTime(isoString) {
  if (!isoString) return "Just now";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";

  const diffSeconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSeconds < 60) return "Just now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(date);
}

export function createOfflineIconSvg(className = "h-4 w-4 shrink-0") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);

  const elements = [
    ["line", { x1: "2", y1: "2", x2: "22", y2: "22" }],
    ["path", { d: "M8.5 16.5a5 5 0 0 1 7 0" }],
    ["path", { d: "M2 8.82a15 15 0 0 1 4.17-2.65" }],
    ["path", { d: "M10.66 5c4.01-.36 8.14.9 11.34 3.76" }],
    ["path", { d: "M16.85 11.25a10 10 0 0 1 2.22 1.68" }],
    ["path", { d: "M5 13a10 10 0 0 1 5.24-2.76" }],
    ["line", { x1: "12", y1: "20", x2: "12.01", y2: "20" }],
  ];

  for (const [tag, attrs] of elements) {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    svg.appendChild(el);
  }
  return svg;
}

export function attachOfflineImageFallback(imgEl) {
  if (!imgEl) return;
  imgEl.addEventListener("error", () => {
    if (imgEl.dataset.fallbackApplied === "1") return;
    imgEl.dataset.fallbackApplied = "1";
    imgEl.src = OFFLINE_PHOTO_PLACEHOLDER;
    imgEl.alt = imgEl.alt || "Cover photo unavailable offline";
  });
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
    p.className = "mb-5 text-base sm:text-[17px] leading-relaxed text-slate-800";

    const lines = block.split("\n");
    lines.forEach((line, idx) => {
      if (idx > 0) p.appendChild(document.createElement("br"));
      p.appendChild(document.createTextNode(line));
    });

    container.appendChild(p);
  }
}

/**
 * Builds a minimalist, AP/Reuters-style editorial card DOM element without innerHTML.
 * Public feed cards show ONLY: Category Pill, Headline, Relative Time,
 * and Excerpt on Lead Hero only.
 */
export function createArticleCardElement(article, { isHero = false } = {}) {
  const card = document.createElement("article");
  card.className = isHero
    ? "group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md md:grid md:grid-cols-2"
    : "group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md";

  const articleHref = `/article.html?slug=${encodeURIComponent(article.slug || "")}`;
  const safeCover = sanitizeUrl(article.cover_image_url);

  if (safeCover || isHero) {
    const mediaLink = document.createElement("a");
    mediaLink.href = articleHref;
    mediaLink.className = isHero
      ? "block h-56 w-full overflow-hidden bg-slate-900 md:h-full md:min-h-[260px]"
      : "block h-44 w-full overflow-hidden bg-slate-900";
    mediaLink.tabIndex = -1;
    mediaLink.setAttribute("aria-hidden", "true");

    const img = document.createElement("img");
    img.src = safeCover || OFFLINE_PHOTO_PLACEHOLDER;
    img.alt = String(article.cover_image_alt || article.title || "");
    img.loading = isHero ? "eager" : "lazy";
    img.className =
      "h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]";
    attachOfflineImageFallback(img);
    mediaLink.appendChild(img);
    card.appendChild(mediaLink);
  }

  const body = document.createElement("div");
  body.className = isHero
    ? "flex flex-1 flex-col justify-center p-5 sm:p-7"
    : "flex flex-1 flex-col p-4 sm:p-5";

  const metaTop = document.createElement("div");
  metaTop.className = "mb-2.5 flex flex-wrap items-center gap-2";

  if (article.is_breaking) {
    const breaking = document.createElement("span");
    breaking.className =
      "inline-flex items-center rounded bg-red-700 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white";
    breaking.textContent = "Breaking";
    metaTop.appendChild(breaking);
  }

  const category = document.createElement("span");
  category.className =
    "inline-flex items-center rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-blue-700";
  category.textContent = formatCategoryLabel(
    article.category_slug || article.category
  );
  metaTop.appendChild(category);
  body.appendChild(metaTop);

  const heading = document.createElement(isHero ? "h2" : "h3");
  heading.className = isHero
    ? "mb-3 text-2xl sm:text-3xl font-extrabold leading-tight tracking-tight text-slate-900"
    : "mb-3 text-lg font-bold leading-snug tracking-tight text-slate-900";

  const link = document.createElement("a");
  link.href = articleHref;
  link.className =
    "hover:text-blue-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded";
  link.textContent = article.title || "Untitled";
  heading.appendChild(link);
  body.appendChild(heading);

  if (isHero) {
    const excerptText =
      article.excerpt ||
      String(article.content ?? "").slice(0, 180).trim();
    if (excerptText) {
      const excerpt = document.createElement("p");
      excerpt.className = "mb-4 text-sm sm:text-base leading-relaxed text-slate-600";
      excerpt.textContent = excerptText;
      body.appendChild(excerpt);
    }
  }

  const time = document.createElement("time");
  const rawDate = article.published_at || article.created_at || "";
  time.dateTime = rawDate;
  time.className = "mt-auto text-xs font-medium text-slate-500";
  time.textContent = formatRelativeTime(rawDate);
  body.appendChild(time);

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
      "fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm px-2 sm:px-0";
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
  toast.className = `rounded-lg px-4 py-3 text-sm font-medium shadow-lg transition-opacity ${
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
    badge.replaceChildren();

    const dot = document.createElement("span");
    dot.className = online
      ? "h-2 w-2 rounded-full bg-emerald-600"
      : "h-2 w-2 rounded-full bg-amber-600";
    dot.setAttribute("aria-hidden", "true");

    const label = document.createElement("span");
    label.textContent = online ? "Online" : "Offline";

    badge.append(dot, label);
    badge.setAttribute(
      "aria-label",
      online
        ? "Connected to internet"
        : "Offline Edition — reading saved stories"
    );
    badge.className = online
      ? "inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800"
      : "inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900";
  };

  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  update();
}

export function updateOfflineBanner(bannerId = "offline-reader-banner", cachedCount = null) {
  const banner = document.getElementById(bannerId);
  if (!banner) return;

  const render = () => {
    if (navigator.onLine) {
      banner.classList.add("hidden");
      return;
    }

    banner.replaceChildren();
    banner.className =
      "mb-6 flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950";

    const iconWrap = document.createElement("div");
    iconWrap.className =
      "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800";
    iconWrap.appendChild(createOfflineIconSvg("h-5 w-5"));

    const copy = document.createElement("div");
    const title = document.createElement("p");
    title.className = "font-semibold leading-snug";
    title.textContent = "Offline Edition — Reading Saved Stories";

    const sub = document.createElement("p");
    sub.className = "text-xs text-amber-800";
    if (typeof cachedCount === "number") {
      sub.textContent = `${cachedCount} saved ${cachedCount === 1 ? "article" : "articles"} available on this device.`;
    } else {
      sub.textContent = "Showing stories previously cached on this device.";
    }

    copy.append(title, sub);
    banner.append(iconWrap, copy);
    banner.classList.remove("hidden");
  };

  render();
  if (!banner.dataset.listenerAttached) {
    banner.dataset.listenerAttached = "1";
    window.addEventListener("online", render);
    window.addEventListener("offline", render);
  }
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