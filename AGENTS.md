# personal-website

See [CONTRIBUTING](CONTRIBUTING.md) for local checks and PR preparation.

Single-page landing site for [jedwards.cc](https://jedwards.cc) — a React SPA that is
pre-rendered to static HTML at build time and hydrated in the browser (no server rendering).

## Stack

- Vite 8 + React 19 + TypeScript 6
- Plain CSS (no framework) — variables + media query for light/dark in `src/index.css`
- Bun for installs (`bun.lock`, text format since Bun 1.2)
- Inter font loaded from Google Fonts (`index.html`)
- Cloudflare Pages hosting (V3 build image required — V2 is pinned to Node 18)

## Commands

| Command           | Description                                            |
| ----------------- | ------------------------------------------------------ |
| `bun run dev`     | Vite dev server on http://localhost:3000               |
| `bun run build`   | Type-check, client build, then pre-render into `dist/` |
| `bun run preview` | Serve built `dist/` on http://localhost:4173           |
| `bun run deploy`  | Build + manual deploy via `wrangler pages deploy dist` |

## Task map

- Contact delivery or analytics → [Pages Functions](#pages-functions).
- Static HTML, metadata, or browser hydration → [Pre-rendering](#pre-rendering).
- Styling or contact interaction → [Visual Verification](#visual-verification).
- Hosting configuration → [Deploy](#deploy).

## Pages Functions

[`functions/api/contact.ts`](functions/api/contact.ts) handles `/api/contact`;
[`src/ContactForm.tsx`](src/ContactForm.tsx) owns the browser form and its status.
For analytics, start at [`functions/_middleware.ts`](functions/_middleware.ts)
(document hits) or [`functions/api/collect.ts`](functions/api/collect.ts)
(beacons); shared event and bot handling lives in `functions/_lib/`.
Vite does not run Pages Functions. Use [unit and smoke checks](CONTRIBUTING.md#build-test--lint)
without live delivery.

## Pre-rendering

`bun run build` runs `vite build`, then `vite build --ssr src/entry-server.tsx`
(to the gitignored `dist-ssr/`), then `scripts/prerender.ts`, which replaces the
empty `<div id="root"></div>` in `dist/index.html` with `renderToString(<App/>)`
and deletes `dist-ssr/`. Clients that never run JavaScript (crawlers, link
previews, AI agents) get the full content; `src/main.tsx` then calls
`hydrateRoot` (or `createRoot` when `#root` is empty, as under `bun run dev`).

- `App.tsx` is the only source of page content. Keep its render pure: no
  `window`, `document`, `navigator` or `location` reads during render (use
  effects/handlers), or hydration will mismatch. The e2e suite fails on any
  console error or warning during hydration.
- `initAnalytics()` and `initConsoleEgg()` run once in `main.tsx`, after the hydrate call — never
  from a component.
- The `<title>`, description, OpenGraph/Twitter tags and Person JSON-LD in
  `index.html` repeat the name, role and email from `src/profile.ts`; the
  "head metadata matches the page" e2e test fails if they drift.

## Deploy

Cloudflare Pages auto-deploys on push to `main`. The Pages build image must be V3
(V2 is hardcoded to Node 18, which can't run Vite 8). The CF Pages project is
provisioned in [lilbro-tf](https://github.com/jedwards1230/lilbro-tf) at
`modules/cloudflare/main.tf` — change image/build settings there, not in the dashboard.

**Don't add a `wrangler.toml` with `pages_build_output_dir`.** Pages treats that file as
the project's configuration source on every git deploy. It then overwrites the
OpenTofu-managed settings: it drops the production `ENVIRONMENT` / `NODE_VERSION` /
`BUN_VERSION` vars and the `nodejs_compat` flag, which leaves lilbro-tf with permanent
drift (jedwards1230/lilbro-tf#97). The build output dir lives in OpenTofu's
`build_config`. Local commands pass what they need as flags instead:
`bun run deploy` passes `--project-name`, and the e2e `wrangler pages dev` in
`playwright.config.ts` passes the compatibility date and flags.

## Visual Verification

For CSS/layout/rendered-output changes, verify visually before a PR (skip for
config/tooling-only changes):

```bash
bun install --frozen-lockfile
# Run the Vite dev server (it renders the full UI — see note below).
bun run dev -- --port 9875
# Use Playwright (MCP): navigate to http://localhost:9875/ and screenshot the
# homepage in both light and dark mode. Save under .playwright-mcp/ (gitignored)
# so screenshots are never committed.
```

This site is a **pre-rendered SPA** — `src/App.tsx` renders the entire homepage: the
full-viewport splash (name, role, email, scroll hint) and, below the fold, the
contact form and privacy footer. The Vite dev server renders the full UI on its
own, so no seeded data is needed for layout. Inspect the contact section as
well as the splash in both themes. Don't submit to a live site. To exercise
the form in a browser, intercept `/api/contact` before submission and return
a synthetic `503`; the error status should appear and the message remain.

**Dark mode** is driven purely by `prefers-color-scheme` in `src/index.css`
(there is no `data-theme` toggle). To screenshot dark mode via Playwright MCP,
emulate the color scheme (`browser_resize`/`browser_run_code_unsafe` with the
emulation API, or launch with the dark scheme) rather than setting an attribute.

The Playwright MCP server is declared in `.mcp.json`, pinned to 0.0.88 with
`--browser chromium --headless --isolated --sandbox`: no window, a fresh profile
per session, Chromium's own sandbox on. Claude Code on the web sessions run as root,
where Chromium's sandbox can't start, so there (and only there) the entry uses the
preinstalled Google Chrome with `--no-sandbox` and needs no downloaded browser.
The automated suite below needs its own Chromium build, which is
**usually not installed on a fresh web session**: `.claude/hooks/session-start.sh`
installs it only with the project's own `node_modules/.bin/playwright` (so the build
matches `@playwright/test` in `bun.lock`), never from npm, and nothing installs
dependencies before the hook runs. Before `bun run test:e2e`, run
`bun install --frozen-lockfile` and then `bunx playwright install chromium`.
Locally, run that and `bunx @playwright/mcp@0.0.88 install-browser chromium` once.

Pair the theme inspection with the [Chromium smoke and Bun unit
checks](CONTRIBUTING.md#build-test--lint). The former intercepts contact
delivery at the browser; the latter stubs upstream `fetch` and exercises
the Pages Function. Neither sends real contact requests or proves delivery.

For visible changes, inspect the captures and embed them with theme, browser,
and viewport labels in the GitHub PR description before review. If unavailable,
give exact repro steps and report what you verified.

## Conventions

- **Indentation**: tabs (see `.prettierrc` — `useTabs: true`, `tabWidth: 4`)
- **Linting**: ESLint flat config (`eslint.config.js`)
- **Formatting**: run `bun run format` before committing
