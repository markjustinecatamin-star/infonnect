-- =============================================================================
-- INFONNECT: ENTERPRISE OFFLINE-FIRST NEWS PORTAL (v2.1)
-- Database Schema, Server-Side SHA-256 Signing, Full-Text Search, Zero-Trust RLS
-- Target: Supabase PostgreSQL 15+
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. CUSTOM TYPES
-- -----------------------------------------------------------------------------
DO $$ BEGIN
    CREATE TYPE user_role AS ENUM ('staffer', 'editor', 'admin');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    CREATE TYPE article_status AS ENUM ('draft', 'in_review', 'changes_requested', 'published', 'archived');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- -----------------------------------------------------------------------------
-- 2. CORE TABLES
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
    id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name   TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
    role        user_role NOT NULL DEFAULT 'staffer',
    bio         TEXT NOT NULL DEFAULT '',
    avatar_url  TEXT,
    is_active   BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.categories (
    slug        TEXT PRIMARY KEY CHECK (slug ~ '^[a-z0-9-]+$'),
    name        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    sort_order  INT NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.categories (slug, name, description, sort_order) VALUES
    ('general', 'General News', 'Campus and community updates', 1),
    ('tech', 'Tech & Innovation', 'Information systems, startups, and digital tools', 2),
    ('opinion', 'Editorial & Opinion', 'Columns and perspectives', 3),
    ('announcements', 'Announcements', 'Official advisories and alerts', 4)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.articles (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug              TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
    title             TEXT NOT NULL CHECK (char_length(trim(title)) >= 3),
    excerpt           TEXT NOT NULL DEFAULT '',
    content           TEXT NOT NULL,
    category_slug     TEXT NOT NULL DEFAULT 'general' REFERENCES public.categories(slug) ON UPDATE CASCADE,
    tags              TEXT[] NOT NULL DEFAULT '{}',
    cover_image_url   TEXT,
    cover_image_alt   TEXT NOT NULL DEFAULT '',
    author_id         UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    reviewed_by       UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    review_notes      TEXT,
    status            article_status NOT NULL DEFAULT 'draft',
    is_breaking       BOOLEAN NOT NULL DEFAULT false,
    reading_time_mins INT NOT NULL DEFAULT 1,
    view_count        BIGINT NOT NULL DEFAULT 0,
    integrity_hash    TEXT CHECK (integrity_hash IS NULL OR integrity_hash ~ '^[a-f0-9]{64}$'),
    search_vector     tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(excerpt, '')), 'B') ||
        setweight(to_tsvector('english', coalesce(content, '')), 'C')
    ) STORED,
    published_at      TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_articles_status_published
    ON public.articles (status, published_at DESC)
    WHERE status = 'published';

CREATE INDEX IF NOT EXISTS idx_articles_breaking
    ON public.articles (is_breaking, published_at DESC)
    WHERE status = 'published' AND is_breaking = true;

CREATE INDEX IF NOT EXISTS idx_articles_category
    ON public.articles (category_slug);

CREATE INDEX IF NOT EXISTS idx_articles_tags
    ON public.articles USING GIN (tags);

CREATE INDEX IF NOT EXISTS idx_articles_search
    ON public.articles USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS idx_articles_author
    ON public.articles (author_id);

CREATE TABLE IF NOT EXISTS public.audit_logs (
    id          BIGSERIAL PRIMARY KEY,
    actor_id    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    action      TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id   TEXT NOT NULL,
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
    ON public.audit_logs (created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. HELPER FUNCTIONS & PUBLIC RPCs (SECURITY DEFINER)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT role FROM public.profiles WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE(public.get_my_role() = 'admin', false);
$$;

CREATE OR REPLACE FUNCTION public.is_editor_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE(public.get_my_role() IN ('editor', 'admin'), false);
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT COALESCE((SELECT is_active FROM public.profiles WHERE id = auth.uid()), false);
$$;

-- Zero-cookie privacy-safe view counter RPC
CREATE OR REPLACE FUNCTION public.increment_article_views(p_slug TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.articles
    SET view_count = view_count + 1
    WHERE slug = p_slug AND status = 'published';
END;
$$;

REVOKE ALL ON FUNCTION public.increment_article_views(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_article_views(TEXT) TO anon, authenticated;

-- Full-text search RPC over published articles
CREATE OR REPLACE FUNCTION public.search_articles(
    p_query TEXT DEFAULT '',
    p_category TEXT DEFAULT NULL,
    p_limit INT DEFAULT 20
)
RETURNS TABLE (
    id UUID,
    slug TEXT,
    title TEXT,
    excerpt TEXT,
    category_slug TEXT,
    tags TEXT[],
    cover_image_url TEXT,
    cover_image_alt TEXT,
    is_breaking BOOLEAN,
    reading_time_mins INT,
    view_count BIGINT,
    published_at TIMESTAMPTZ,
    author_id UUID,
    integrity_hash TEXT,
    rank REAL
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
    WITH q AS (
        SELECT
            NULLIF(trim(coalesce(p_query, '')), '') AS raw_q,
            websearch_to_tsquery('english', NULLIF(trim(coalesce(p_query, '')), '')) AS tsq
    )
    SELECT
        a.id,
        a.slug,
        a.title,
        a.excerpt,
        a.category_slug,
        a.tags,
        a.cover_image_url,
        a.cover_image_alt,
        a.is_breaking,
        a.reading_time_mins,
        a.view_count,
        a.published_at,
        a.author_id,
        a.integrity_hash,
        CASE
            WHEN q.tsq IS NULL THEN 0::REAL
            ELSE ts_rank(a.search_vector, q.tsq)
        END AS rank
    FROM public.articles a
    CROSS JOIN q
    WHERE a.status = 'published'
      AND (p_category IS NULL OR p_category = 'all' OR a.category_slug = p_category)
      AND (q.tsq IS NULL OR a.search_vector @@ q.tsq)
    ORDER BY
        CASE WHEN q.tsq IS NULL THEN a.is_breaking::int ELSE 0 END DESC,
        rank DESC,
        a.published_at DESC NULLS LAST
    LIMIT LEAST(GREATEST(coalesce(p_limit, 20), 1), 50);
$$;

GRANT EXECUTE ON FUNCTION public.search_articles(TEXT, TEXT, INT) TO anon, authenticated;

-- Auto-update timestamps
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS trg_articles_updated_at ON public.articles;
CREATE TRIGGER trg_articles_updated_at
    BEFORE UPDATE ON public.articles
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- Auto-provision profile with least-privilege role ('staffer') on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, full_name, role)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data ->> 'full_name', split_part(NEW.email, '@', 1)),
        'staffer'
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- -----------------------------------------------------------------------------
-- 4. EDITORIAL GUARDRAIL & SERVER-SIDE SHA-256 SIGNING TRIGGER
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_article_workflow()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    word_count INT;
BEGIN
    IF NOT public.is_active_user() THEN
        RAISE EXCEPTION 'Account is deactivated. Contact an Infonnect administrator.';
    END IF;

    -- Auto-calculate reading time (~200 words per minute)
    word_count := array_length(regexp_split_to_array(trim(NEW.content), '\s+'), 1);
    NEW.reading_time_mins := GREATEST(1, CEIL(COALESCE(word_count, 1)::numeric / 200.0));

    -- Editors & Admins: editorial authority + automatic server-side SHA-256 signing
    IF public.is_editor_or_admin() THEN
        IF NEW.status = 'published' THEN
            IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published' THEN
                NEW.published_at := COALESCE(NEW.published_at, now());
                NEW.reviewed_by := auth.uid();
            END IF;
            NEW.integrity_hash := encode(
                digest(
                    NEW.title || '|' || NEW.content || '|' || NEW.author_id::text || '|' || NEW.published_at::text,
                    'sha256'
                ),
                'hex'
            );
        ELSIF NEW.status = 'changes_requested' THEN
            NEW.reviewed_by := auth.uid();
        END IF;
        RETURN NEW;
    END IF;

    -- Staffer strict restrictions
    IF TG_OP = 'INSERT' THEN
        NEW.author_id := auth.uid();
        IF NEW.status NOT IN ('draft', 'in_review') THEN
            RAISE EXCEPTION 'Staffers may only create articles with status draft or in_review.';
        END IF;
        NEW.is_breaking := false;
        NEW.integrity_hash := NULL;
        NEW.published_at := NULL;
        NEW.reviewed_by := NULL;
        NEW.review_notes := NULL;
        NEW.view_count := 0;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.author_id IS DISTINCT FROM OLD.author_id THEN
            RAISE EXCEPTION 'Cannot reassign article ownership.';
        END IF;
        IF OLD.status IN ('published', 'archived') THEN
            RAISE EXCEPTION 'Staffers cannot modify published or archived articles.';
        END IF;
        IF NEW.status NOT IN ('draft', 'in_review') THEN
            RAISE EXCEPTION 'Staffers cannot publish or archive articles directly.';
        END IF;
        NEW.is_breaking := OLD.is_breaking;
        NEW.integrity_hash := OLD.integrity_hash;
        NEW.published_at := OLD.published_at;
        NEW.reviewed_by := OLD.reviewed_by;
        NEW.review_notes := OLD.review_notes;
        NEW.view_count := OLD.view_count;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_articles_workflow ON public.articles;
CREATE TRIGGER trg_articles_workflow
    BEFORE INSERT OR UPDATE ON public.articles
    FOR EACH ROW EXECUTE FUNCTION public.enforce_article_workflow();

-- -----------------------------------------------------------------------------
-- 5. IMMUTABLE AUDIT LOG TRIGGERS
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_article_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
        VALUES (
            auth.uid(),
            'ARTICLE_CREATED',
            'article',
            NEW.id::text,
            jsonb_build_object('title', NEW.title, 'status', NEW.status)
        );
        RETURN NEW;
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.title IS NOT DISTINCT FROM NEW.title
           AND OLD.content IS NOT DISTINCT FROM NEW.content
           AND OLD.status IS NOT DISTINCT FROM NEW.status
           AND OLD.is_breaking IS NOT DISTINCT FROM NEW.is_breaking
           AND OLD.review_notes IS NOT DISTINCT FROM NEW.review_notes THEN
            RETURN NEW;
        END IF;

        INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
        VALUES (
            auth.uid(),
            CASE
                WHEN OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'published' THEN 'ARTICLE_PUBLISHED'
                WHEN OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'changes_requested' THEN 'ARTICLE_RETURNED'
                WHEN OLD.status IS DISTINCT FROM NEW.status THEN 'ARTICLE_STATUS_CHANGED'
                ELSE 'ARTICLE_UPDATED'
            END,
            'article',
            NEW.id::text,
            jsonb_build_object(
                'title', NEW.title,
                'old_status', OLD.status,
                'new_status', NEW.status,
                'integrity_hash', NEW.integrity_hash
            )
        );
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
        VALUES (
            auth.uid(),
            'ARTICLE_DELETED',
            'article',
            OLD.id::text,
            jsonb_build_object('title', OLD.title, 'status', OLD.status)
        );
        RETURN OLD;
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_articles_audit ON public.articles;
CREATE TRIGGER trg_articles_audit
    AFTER INSERT OR UPDATE OR DELETE ON public.articles
    FOR EACH ROW EXECUTE FUNCTION public.log_article_audit();

CREATE OR REPLACE FUNCTION public.log_profile_role_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF OLD.role IS DISTINCT FROM NEW.role OR OLD.is_active IS DISTINCT FROM NEW.is_active THEN
        INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
        VALUES (
            auth.uid(),
            'PROFILE_GOVERNANCE_CHANGED',
            'profile',
            NEW.id::text,
            jsonb_build_object(
                'old_role', OLD.role,
                'new_role', NEW.role,
                'is_active', NEW.is_active
            )
        );
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_role_audit ON public.profiles;
CREATE TRIGGER trg_profiles_role_audit
    AFTER UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.log_profile_role_audit();

CREATE OR REPLACE FUNCTION public.block_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only and immutable.';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
    BEFORE UPDATE OR DELETE ON public.audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.block_audit_mutation();

-- -----------------------------------------------------------------------------
-- 6. ROW-LEVEL SECURITY (RLS) POLICIES
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- CATEGORIES
DROP POLICY IF EXISTS "categories_public_read" ON public.categories;
CREATE POLICY "categories_public_read"
    ON public.categories FOR SELECT USING (true);

DROP POLICY IF EXISTS "categories_admin_manage" ON public.categories;
CREATE POLICY "categories_admin_manage"
    ON public.categories FOR ALL
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- PROFILES
DROP POLICY IF EXISTS "profiles_public_read" ON public.profiles;
CREATE POLICY "profiles_public_read"
    ON public.profiles FOR SELECT USING (true);

DROP POLICY IF EXISTS "profiles_self_update" ON public.profiles;
CREATE POLICY "profiles_self_update"
    ON public.profiles FOR UPDATE
    USING (auth.uid() = id AND is_active = true)
    WITH CHECK (auth.uid() = id AND role = public.get_my_role() AND is_active = true);

DROP POLICY IF EXISTS "profiles_admin_update" ON public.profiles;
CREATE POLICY "profiles_admin_update"
    ON public.profiles FOR UPDATE
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ARTICLES
DROP POLICY IF EXISTS "articles_public_read_published" ON public.articles;
CREATE POLICY "articles_public_read_published"
    ON public.articles FOR SELECT
    USING (status = 'published');

DROP POLICY IF EXISTS "articles_staffer_read_own" ON public.articles;
CREATE POLICY "articles_staffer_read_own"
    ON public.articles FOR SELECT
    USING (auth.uid() = author_id AND public.is_active_user());

DROP POLICY IF EXISTS "articles_editor_admin_read_all" ON public.articles;
DROP POLICY IF EXISTS "articles_admin_read_all" ON public.articles;
CREATE POLICY "articles_editor_admin_read_all"
    ON public.articles FOR SELECT
    USING (public.is_editor_or_admin());

DROP POLICY IF EXISTS "articles_staffer_insert" ON public.articles;
CREATE POLICY "articles_staffer_insert"
    ON public.articles FOR INSERT
    WITH CHECK (
        auth.uid() = author_id
        AND public.is_active_user()
        AND status IN ('draft', 'in_review')
    );

DROP POLICY IF EXISTS "articles_staffer_update_own" ON public.articles;
CREATE POLICY "articles_staffer_update_own"
    ON public.articles FOR UPDATE
    USING (
        auth.uid() = author_id
        AND public.is_active_user()
        AND status IN ('draft', 'in_review', 'changes_requested')
    )
    WITH CHECK (
        auth.uid() = author_id
        AND public.is_active_user()
        AND status IN ('draft', 'in_review')
    );

DROP POLICY IF EXISTS "articles_staffer_delete_own_draft" ON public.articles;
CREATE POLICY "articles_staffer_delete_own_draft"
    ON public.articles FOR DELETE
    USING (auth.uid() = author_id AND public.is_active_user() AND status = 'draft');

DROP POLICY IF EXISTS "articles_editor_moderate" ON public.articles;
CREATE POLICY "articles_editor_moderate"
    ON public.articles FOR UPDATE
    USING (public.is_editor_or_admin())
    WITH CHECK (public.is_editor_or_admin());

DROP POLICY IF EXISTS "articles_admin_all" ON public.articles;
CREATE POLICY "articles_admin_all"
    ON public.articles FOR ALL
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- AUDIT LOGS
DROP POLICY IF EXISTS "audit_logs_admin_read" ON public.audit_logs;
CREATE POLICY "audit_logs_admin_read"
    ON public.audit_logs FOR SELECT
    USING (public.is_admin());

-- -----------------------------------------------------------------------------
-- 7. SUPABASE STORAGE BUCKET & IDEMPOTENT POLICIES (article-media)
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'article-media',
    'article-media',
    true,
    524288,
    ARRAY['image/webp', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "article_media_public_read" ON storage.objects;
CREATE POLICY "article_media_public_read"
    ON storage.objects FOR SELECT
    USING (bucket_id = 'article-media');

DROP POLICY IF EXISTS "article_media_authenticated_upload" ON storage.objects;
CREATE POLICY "article_media_authenticated_upload"
    ON storage.objects FOR INSERT
    TO authenticated
    WITH CHECK (
        bucket_id = 'article-media'
        AND public.is_active_user()
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

DROP POLICY IF EXISTS "article_media_owner_or_admin_delete" ON storage.objects;
CREATE POLICY "article_media_owner_or_admin_delete"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'article-media'
        AND (
            (storage.foldername(name))[1] = auth.uid()::text
            OR public.is_admin()
        )
    );