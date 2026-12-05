---
trigger: always_on
---
# Dev-First Workflow & Auto-Push to GitHub

## Environments (Dev by Default)
There are two environments in `/Users/Gerard/.gemini/antigravity/scratch/catradio`, both deployed from `main` by Vercel:
- **Prod (`/`)**: `index.html`, `sw.js`, `manifest.json`, `api/*.js`
- **Dev (`/dev/`)**: `dev/index.html`, `dev/sw.js`, `dev/manifest.json`, `api/dev/*.js`

Rules:
- **Default to dev**: Apply all new edits requested by the user ONLY to dev files (`dev/index.html`, `api/dev/*.js`, `dev/sw.js`). Never edit prod files directly unless the user explicitly asks.
- **Promote to prod**: When the user says to publish ("publica", "passa-ho a producció", "puja-ho a l'oficial", etc.), run `node scripts/devsync.mjs promote`, verify with `node scripts/devsync.mjs check` (must print `IDENTICAL`), then commit and push.
- **Reset dev from prod**: Run `node scripts/devsync.mjs init`.
- **Shared assets**: `fonts/`, `logos/`, and root images live at the root and are shared by both prod and dev.

## Auto-Push to GitHub
Whenever you complete a task that modifies, creates, or deletes files in this repository:
1. Stage the changes (`/opt/homebrew/bin/git add`).
2. Create a commit with a clear, descriptive message (`/opt/homebrew/bin/git commit -m "..."`).
3. Push the changes to `origin main` (`/opt/homebrew/bin/git push origin main`).

Note: Always use `/opt/homebrew/bin/git` and `node` on this machine (never `/usr/bin/git`).
