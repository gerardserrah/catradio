# Project Rules

## Environments (Dev vs Prod)
This repository serves two environments from the `main` branch on Vercel (`catradio.gerard.sh`):
- **Prod (`/`)**: `index.html`, `sw.js`, `manifest.json`, and `api/*.js` (`api/dvr.js`, `api/graella.js`, `api/resum.js`, `api/talls.js`).
- **Dev (`/dev/`)**: `dev/index.html`, `dev/sw.js`, `dev/manifest.json`, and `api/dev/*.js`.

### Default Workflow
1. **By default, ALL new changes requested by the user MUST go ONLY to dev files** (`dev/index.html`, `api/dev/*.js`, `dev/sw.js`). **Never edit prod files directly** (`index.html`, `sw.js`, `api/*.js`) unless the user explicitly asks to edit prod directly.
2. **Publishing to prod**: When the user asks to publish (e.g., "publica", "passa-ho a producció", "puja-ho a l'oficial"):
   - Run `node scripts/devsync.mjs promote`
   - Run `node scripts/devsync.mjs check` (must output `IDENTICAL`)
   - Stage, commit, and push to `origin main`
3. **Resetting dev from prod**: Run `node scripts/devsync.mjs init`.
4. **Shared static assets**: `fonts/`, `logos/`, and root images (`icona-*.png`, `splash-dark.png`, `catinfo_cover.png`, `catradio_player.jpg`) live at the repository root and are shared by both environments; adding or modifying assets there affects both.

## Git Auto-Push
Whenever you finish making file changes in this repository:
1. Stage all changes (`git add`).
2. Create a commit with a clear, descriptive message (`git commit -m "..."`).
3. Push the commit to GitHub (`git push origin main`).

*(Note: Always use `/opt/homebrew/bin/git` and `node` on this machine).*
