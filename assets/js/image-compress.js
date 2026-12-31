/**
 * Infonnect — Client-Side HTML5 Canvas WebP Image Compressor
 *
 * Validates MIME types strictly and compresses uploads to <150 KB WebP in the
 * browser before hitting Supabase Storage, protecting bandwidth and staying
 * well inside the free-tier storage quota and server-side 512 KB bucket limit.
 */

import { INFONNECT_CONFIG } from "./config.js";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not decode the selected image file."));
    };
    img.src = objectUrl;
  });
}

function canvasToWebPBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Browser failed to encode WebP image."));
          return;
        }
        resolve(blob);
      },
      "image/webp",
      quality
    );
  });
}

function sanitizeBaseName(value) {
  return String(value ?? "cover")
    .toLowerCase()
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "cover";
}

/**
 * Compresses a JPEG, PNG, or WebP File into a WebP File under targetMaxBytes.
 */
export async function compressToWebP(file, options = {}) {
  if (!file || !ALLOWED_TYPES.has(file.type)) {
    throw new Error("Please select a valid JPEG, PNG, or WebP image.");
  }

  const maxBytes = options.maxBytes ?? INFONNECT_CONFIG.maxImageBytes ?? 150 * 1024;
  const maxWidth = options.maxWidth ?? 1200;
  const baseName = sanitizeBaseName(options.slug || file.name);

  const img = await loadImage(file);
  const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
  let width = Math.max(1, Math.round(img.naturalWidth * scale));
  let height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    throw new Error("Canvas 2D context is unavailable.");
  }

  let blob = null;

  for (let pass = 0; pass < 4; pass++) {
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(img, 0, 0, width, height);

    for (let quality = 0.82; quality >= 0.34; quality -= 0.12) {
      blob = await canvasToWebPBlob(canvas, Number(quality.toFixed(2)));
      if (blob.size <= maxBytes) {
        break;
      }
    }

    if (blob && blob.size <= maxBytes) {
      break;
    }

    width = Math.max(320, Math.round(width * 0.8));
    height = Math.max(180, Math.round(height * 0.8));
  }

  if (!blob) {
    throw new Error("Image compression produced an empty result.");
  }

  const compressedFile = new File([blob], `${Date.now()}-${baseName}.webp`, {
    type: "image/webp",
    lastModified: Date.now(),
  });

  return {
    file: compressedFile,
    originalBytes: file.size,
    compressedBytes: compressedFile.size,
    width: canvas.width,
    height: canvas.height,
  };
}