# Infonnect

An offline-first news and editorial publishing platform built with Vanilla ES6+ JavaScript, Tailwind CSS, Service Workers, IndexedDB, Supabase PostgreSQL (Row-Level Security), and Cloudflare Workers.

**Live Site:** https://infonnect.markjustine-catamin.workers.dev  
**Repository:** https://github.com/markjustinecatamin-star/infonnect

---

## Features

- **Offline-First Reading:** Caches published articles via Service Worker (Stale-While-Revalidate) and IndexedDB with a dedicated `offline.html` fallback.
- **Cryptographic Integrity:** Published stories are signed with SHA-256 hashes (Web Crypto API) so readers can verify content authenticity in the browser.
- **Client-Side WebP Compression:** Cover images are compressed in the browser via the HTML5 Canvas API before upload to minimize bandwidth and stay within free-tier storage.
- **Zero-Trust Editorial Workflow (Schema v2.1):** Enforces `staffer`, `editor`, and `admin` roles directly inside PostgreSQL Row-Level Security (RLS) with `draft`, `in_review`, `changes_requested`, `published`, and `archived` statuses.
- **Immutable Audit Logs:** Tracks editorial and administrative actions in append-only database logs.
- **Full-Text Search & Categories:** Supports category filtering (`category_slug`), search, breaking news flags, reading time, and view counts.

---

## Tech Stack

- **Frontend:** HTML5, Vanilla ES6+ JavaScript, Tailwind CSS
- **Offline Layer:** Service Worker (`sw.js`), Web App Manifest (`manifest.json`), IndexedDB
- **Backend & Auth:** Supabase (PostgreSQL v2.1 schema, Auth, Storage, RLS)
- **Security:** Web Crypto API (SHA-256), `_headers` security policies, `.assetsignore`, build-time env injection (`scripts/build-config.mjs`)
- **Hosting:** Cloudflare Workers Static Assets (`wrangler.jsonc`)

---

## Project Structure

```text
infonnect/
├── .github/                  # CI workflows (CodeQL, quality gate, Dependabot)
├── assets/
│   ├── css/styles.css        # Custom styles
│   └── js/
│       ├── auth.js           # Supabase authentication & session helpers
│       ├── config.js         # App configuration
│       ├── crypto.js         # SHA-256 integrity hashing
│       ├── db.js             # Supabase database queries & RPCs
│       ├── env.js            # Auto-generated at build time (gitignored)
│       ├── image-compress.js # Client-side WebP compression
│       └── ui.js             # Safe DOM rendering helpers
├── scripts/
│   └── build-config.mjs      # Emits assets/js/env.js from environment variables
├── _headers                  # HTTP security headers
├── .assetsignore             # Excludes internal files from public deployment
├── .env.example              # Environment variable template (safe placeholders)
├── .gitignore
├── article.html              # Single article reader & integrity view
├── dashboard.html            # Staff, Editor & Admin CMS portal
├── index.html                # Public news feed
├── manifest.json             # PWA manifest
├── offline.html              # Offline fallback page
├── schema.sql                # Supabase PostgreSQL schema v2.1
├── sw.js                     # Service Worker
└── wrangler.jsonc            # Cloudflare deployment config
```
