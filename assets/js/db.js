/**
 * Infonnect — Data Access Layer (Supabase PostgreSQL & Storage)
 *
 * Zero-Trust Note: All queries execute under the caller's JWT and are strictly
 * bounded by PostgreSQL RLS policies and workflow triggers in schema.sql.
 */

import { INFONNECT_CONFIG, supabase } from "./config.js";
import { computeArticleHash } from "./crypto.js";

const ARTICLE_SELECT = `
  id,
  slug,
  title,
  excerpt,
  content,
  category,
  tags,
  cover_image_url,
  author_id,
  status,
  is_breaking,
  integrity_hash,
  published_at,
  created_at,
  updated_at,
  author:profiles!articles_author_id_fkey ( id, full_name, avatar_url )
`;

/* -------------------------------------------------------------------------- */
/* PUBLIC READER QUERIES                                                      */
/* -------------------------------------------------------------------------- */

export async function fetchPublishedArticles({
  limit = INFONNECT_CONFIG.offlineArticleLimit,
  category = null,
} = {}) {
  let query = supabase
    .from("articles")
    .select(ARTICLE_SELECT)
    .eq("status", "published")
    .order("is_breaking", { ascending: false })
    .order("published_at", { ascending: false })
    .limit(limit);

  if (category && category !== "All") {
    query = query.eq("category", category);
  }

  const { data, error } = await query;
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

/**
 * Matches overlapping tags (+2 each) and category (+1) for suggested reading.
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
      let score = candidate.category === article.category ? 1 : 0;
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
/* STAFF & ADMIN CMS QUERIES                                                  */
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
 * Admin-only: signs article with SHA-256 integrity hash and publishes it.
 */
export async function approveAndPublishArticle(
  article,
  { isBreaking = false } = {}
) {
  const publishedAt = new Date().toISOString();
  const integrityHash = await computeArticleHash({
    title: article.title,
    content: article.content,
    author_id: article.author_id,
    published_at: publishedAt,
  });

  return updateArticle(article.id, {
    status: "published",
    is_breaking: isBreaking,
    published_at: publishedAt,
    integrity_hash: integrityHash,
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
/* STORAGE UPLOAD                                                             */
/* -------------------------------------------------------------------------- */

export async function uploadArticleImage(file, userId) {
  const safeUserId = String(userId ?? "").trim();
  if (!safeUserId) {
    throw new Error("Authenticated user ID is required for image uploads.");
  }

  const filePath = `${safeUserId}/${file.name}`;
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
    .select("id, full_name, role, avatar_url, created_at")
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data ?? [];
}

export async function updateUserRole(userId, newRole) {
  if (newRole !== "staffer" && newRole !== "admin") {
    throw new Error("Invalid role value.");
  }

  const { data, error } = await supabase
    .from("profiles")
    .update({ role: newRole })
    .eq("id", userId)
    .select("id, full_name, role")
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