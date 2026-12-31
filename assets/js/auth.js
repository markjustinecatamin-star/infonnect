/**
 * Infonnect — Authentication & Role-Based Session Guard (v2.1)
 *
 * UI guards only control what the browser renders; real authorization is
 * enforced server-side by PostgreSQL Row-Level Security (RLS) in schema.sql.
 * Uses auth.getUser() for verified server-side identity checks when gating CMS access.
 */

import { supabase } from "./config.js";

const PROFILE_SELECT = "id, full_name, role, bio, avatar_url, is_active, created_at";

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(email ?? "").trim(),
    password: String(password ?? ""),
  });
  if (error) throw error;

  const profile = await getCurrentProfile();
  if (!profile || !profile.is_active) {
    await supabase.auth.signOut();
    throw new Error("Account is deactivated. Contact an Infonnect administrator.");
  }

  return { session: data.session, user: data.user, profile };
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

/**
 * Fetches the authenticated user's profile directly from Supabase Auth + DB.
 */
export async function getCurrentProfile() {
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) return null;

  const { data, error } = await supabase
    .from("profiles")
    .select(PROFILE_SELECT)
    .eq("id", user.id)
    .single();

  if (error) throw error;
  return data;
}

/**
 * Verifies the user against Supabase Auth, confirms the account is active,
 * and checks allowed roles. Returns null if unauthenticated, inactive, or unauthorized.
 */
export async function checkAccess(allowedRoles = ["staffer", "editor", "admin"]) {
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) return null;

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select(PROFILE_SELECT)
    .eq("id", user.id)
    .single();

  if (
    profileError ||
    !profile ||
    !profile.is_active ||
    !allowedRoles.includes(profile.role)
  ) {
    return null;
  }

  return { user, profile };
}

export function canModerate(profile) {
  return Boolean(profile?.is_active && ["editor", "admin"].includes(profile.role));
}

export function isAdmin(profile) {
  return Boolean(profile?.is_active && profile.role === "admin");
}

export function onAuthStateChange(callback) {
  return supabase.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });
}