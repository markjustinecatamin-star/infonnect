/**
 * Infonnect — Data Access Layer (Supabase PostgreSQL v2.1 & Storage)
 *
 * Zero-Trust Note: All queries execute under the caller's JWT and are strictly
 * bounded by PostgreSQL RLS policies and workflow triggers in schema.sql.
 */

import { INFONNECT_CONFIG, supabase } from "./config.js";

const ARTICLE_SELECT = `
  id,
  slug,
  title,
  excerpt,
  content,
  category_slug,
  tags,
  cover_image_url,
  cover_image_alt,
  author_id,
  reviewed_by,
  review_notes,
  status,
  is_breaking,
  reading_time_mins,
  view_count,
  integrity_hash,
  published_at,
  created_at,
  updated_at,
  author:profiles!articles_author_id_fkey ( id, full_name, avatar_url )
`;

/* -------------------------------------------------------------------------- */
/* SLUG HELPERS (COLLISION-PROOF)                                             */
/* -------------------------------------------------------------------------- */

export function slugify(text) {
  return String(text ?? "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "story";
}

export function generateUniqueSlug(title) {
  const shortId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 4)
      : Math.random().toString(36).slice(2, 6);
  return `${slugify(title)}-${shortId}`;
}

/* -------------------------------------------------------------------------- */
/* PUBLIC READER QUERIES                                                      */
/* -------------------------------------------------------------------------- */

export async function fetchCategories() {
  const { data, error } = await supabase
    .from("categories")
    .select("slug, name, description, sort_order")
    .order("sort_order", { ascending: true });

  if (error) throw error;
  return data ?? [];
}

export async function fetchPublishedArticles({
  limit = INFONNECT_CONFIG.offlineArticleLimit,
  categorySlug = null,
  category = null,
} = {}) {
  const selectedCategory = String(categorySlug ?? category ?? "").trim();

  let query = supabase
    .from("articles")
    .select(ARTICLE_SELECT)
    .eq("status", "published")
    .order("is_breaking", { ascending: false })
    .order("published_at", { ascending: false })
    .limit(limit);

  if (selectedCategory && selectedCategory.toLowerCase() !== "all") {
    query = query.eq("category_slug", selectedCategory.toLowerCase());
  }

  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export async function searchArticles(
  searchQuery = "",
  { categorySlug = null, limit = 20 } = {}
) {
  const q = String(searchQuery ?? "").trim();
  const normalizedCategory = String(categorySlug ?? "").trim().toLowerCase();
  const pCategory =
    normalizedCategory && normalizedCategory !== "all"
      ? normalizedCategory
      : null;

  const { data, error } = await supabase.rpc("search_articles", {
    p_query: q,
    p_category: pCategory,
    p_limit: limit,
  });

  if (error) throw error;
  return data ?? [];
}

export async function fetchArticleBySlug(slug) {
  const safeSlug = String(slug ?? "").trim();
  if (!safeSlug) return null;

  const { data, error } = await supabase
    .from("articles")
    .select(ARTICLE_SELECT)
    .eq("slug", safeSlug)
    .eq("status", "published")
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function incrementArticleViews(slug) {
  const safeSlug = String(slug ?? "").trim();
  if (!safeSlug || !navigator.onLine) return;

  const sessionKey = `infonnect_viewed_${safeSlug}`;
  if (sessionStorage.getItem(sessionKey)) return;

  const { error } = await supabase.rpc("increment_article_views", {
    p_slug: safeSlug,
  });

  if (!error) {
    sessionStorage.setItem(sessionKey, "1");
  }
}

/**
 * Matches overlapping tags (+2 each) and category_slug (+1) for suggested reading.
 */
export async function fetchSuggestedArticles(article, limit = 3) {
  if (!article) return [];

  const { data, error } = await supabase
    .from("articles")
    .select(ARTICLE_SELECT)
    .eq("status", "published")
    .neq("id", article.id)
    .order("published_at", { ascending: false })
    .limit(20);

  if (error) throw error;

  const targetTags = new Set(
    (article.tags ?? []).map((t) => String(t).toLowerCase())
  );

  return (data ?? [])
    .map((candidate) => {
      let score = candidate.category_slug === article.category_slug ? 1 : 0;
      for (const tag of candidate.tags ?? []) {
        if (targetTags.has(String(tag).toLowerCase())) score += 2;
      }
      return { candidate, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.candidate);
}

/* -------------------------------------------------------------------------- */
/* STAFF, EDITOR & ADMIN CMS QUERIES                                          */
/* -------------------------------------------------------------------------- */

export async function fetchEditorArticles() {
  const { data, error } = await supabase
    .from("articles")
    .select(ARTICLE_SELECT)
    .order("updated_at", { ascending: false });

  if (error) throw error;
  return data ?? [];
}

export async function createArticle(payload) {
  const { data, error } = await supabase
    .from("articles")
    .insert(payload)
    .select(ARTICLE_SELECT)
    .single();

  if (error) throw error;
  return data;
}

export async function updateArticle(id, updates) {
  const { data, error } = await supabase
    .from("articles")
    .update(updates)
    .eq("id", id)
    .select(ARTICLE_SELECT)
    .single();

  if (error) throw error;
  return data;
}

export async function submitArticleForReview(id) {
  return updateArticle(id, { status: "in_review" });
}

/**
 * Editor/Admin: returns draft to author with feedback notes.
 */
export async function requestArticleChanges(id, reviewNotes = "") {
  const cleanedNotes = String(reviewNotes ?? "").trim();
  if (!cleanedNotes) {
    throw new Error("Please provide review notes explaining the requested changes.");
  }

  return updateArticle(id, {
    status: "changes_requested",
    review_notes: cleanedNotes,
  });
}

/**
 * Editor/Admin: publishes article. PostgreSQL trigger enforces
 * published_at, reviewed_by, and unforgeable SHA-256 integrity_hash.
 */
export async function approveAndPublishArticle(
  article,
  { isBreaking = false } = {}
) {
  return updateArticle(article.id, {
    status: "published",
    is_breaking: isBreaking,
    review_notes: null,
  });
}

export async function archiveArticle(id) {
  return updateArticle(id, { status: "archived", is_breaking: false });
}

export async function deleteArticle(id) {
  const { error } = await supabase.from("articles").delete().eq("id", id);
  if (error) throw error;
}

/* -------------------------------------------------------------------------- */
/* STORAGE UPLOAD (RLS-COMPLIANT: ${user.id}/${Date.now()}-${slug}.webp)      */
/* -------------------------------------------------------------------------- */

export async function uploadArticleImage(file, userId, slug = "cover") {
  const safeUserId = String(userId ?? "").trim();
  if (!safeUserId) {
    throw new Error("Authenticated user ID is required for image uploads.");
  }
  if (!file) {
    throw new Error("Image file is required for upload.");
  }

  const safeSlug = slugify(slug || file.name.replace(/\.[^.]+$/, ""));
  const filePath = `${safeUserId}/${Date.now()}-${safeSlug}.webp`;

  const { error: uploadError } = await supabase.storage
    .from(INFONNECT_CONFIG.storageBucket)
    .upload(filePath, file, {
      contentType: "image/webp",
      cacheControl: "31536000",
      upsert: false,
    });

  if (uploadError) throw uploadError;

  const { data } = supabase.storage
    .from(INFONNECT_CONFIG.storageBucket)
    .getPublicUrl(filePath);

  return data.publicUrl;
}

/* -------------------------------------------------------------------------- */
/* ADMIN USER & AUDIT LOG QUERIES                                             */
/* -------------------------------------------------------------------------- */

export async function fetchAllProfiles() {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name, role, avatar_url, is_active, created_at")
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data ?? [];
}

export async function updateUserRole(userId, newRole) {
  const allowedRoles = ["staffer", "editor", "admin"];
  if (!allowedRoles.includes(newRole)) {
    throw new Error("Invalid role value.");
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({ role: newRole })
    .eq("id", userId)
    .select("id, full_name, role, is_active")
    .single();

  if (error) throw error;
  return data;
}

export async function setUserActiveStatus(userId, isActive) {
  const { data, error } = await supabase
    .from("profiles")
    .update({ is_active: Boolean(isActive) })
    .eq("id", userId)
    .select("id, full_name, role, is_active")
    .single();

  if (error) throw error;
  return data;
}

export async function fetchAuditLogs(limit = 50) {
  const { data, error } = await supabase
    .from("audit_logs")
    .select(
      "id, actor_id, action, entity_type, entity_id, metadata, created_at"
    )
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) throw error;
  return data ?? [];
}