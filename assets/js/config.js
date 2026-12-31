/**
 * Infonnect — Core Configuration & Supabase Client Singleton
 *
 * Zero-Trust Security:
 * - Never hardcode API keys or URLs in tracked source files.
 * - Credentials are injected at build time into gitignored ./env.js via
 *   scripts/build-config.mjs (from local .env or Cloudflare Pages Env Vars).
 * - Only the public Project URL and Publishable/Anon key belong in the browser;
 *   real access control is enforced by PostgreSQL Row-Level Security (RLS).
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { ENV } from "./env.js";

export const SUPABASE_URL = ENV.SUPABASE_URL;
export const SUPABASE_PUBLISHABLE_KEY = ENV.SUPABASE_PUBLISHABLE_KEY;

// Defense-in-depth runtime guard against accidental privileged key exposure
if (
  String(SUPABASE_PUBLISHABLE_KEY).startsWith("sb_secret_") ||
  String(SUPABASE_PUBLISHABLE_KEY).toLowerCase().includes("service_role")
) {
  throw new Error(
    "Security violation: privileged secret key detected in browser config."
  );
}

export const INFONNECT_CONFIG = Object.freeze({
  appName: "Infonnect",
  offlineArticleLimit: 15, // Top 15 latest articles auto-cached for offline reading
  storageBucket: "article-media",
  maxImageBytes: 150 * 1024, // 150 KB client-side WebP compression budget
  defaultCategory: "General",
  categories: Object.freeze([
    "General",
    "Local",
    "National",
    "World",
    "Technology",
    "Business",
    "Sports",
    "Opinion",
  ]),
});

export function isSupabaseConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: "infonnect-auth-session",
  },
});