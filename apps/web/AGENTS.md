# Web - Next.js Dashboard

Frontend for the Kodus platform.

## What Agents Get Wrong

- UI components use **Radix UI** (themes + primitives) with **CVA** for variants
- Styling is **TailwindCSS 4** — uses CSS variables for theming, dark theme by default
- State management: React Query for server state, React Context for app state (SelectedTeam, Permissions, Byok), nuqs for URL params
- Auth is **NextAuth v5 beta** with JWT sessions
- Route structure uses App Router **grouped routes**: `(app)` for authenticated, `(auth)` for public, `(setup)` for onboarding
- Cockpit dashboard uses **parallel routes** (`@bugRatioAnalytics`, `@prCycleTimeAnalytics`, etc.)
- Forms use **react-hook-form + Zod**
- Rich text editor is **TipTap**
- Charts use **Victory** and **react-google-charts**
- English only (no i18n layer)

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
