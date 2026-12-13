# personal-website

@CONTRIBUTING.md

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

## Layout

```
.
├── src/
│   ├── App.tsx        # the homepage: splash, contact section, footer
│   ├── profile.ts     # name, role, email, summary + links slots rendered by App
│   ├── consoleEgg.ts  # one-line devtools console greeting
│   ├── ContactForm.tsx # contact form → /api/contact
│   ├── main.tsx       # browser entry: hydrates the pre-rendered #root
│   ├── entry-server.tsx # build-time render (renderToString) of App
│   └── index.css      # Plain CSS (variables + prefers-color-scheme)
├── functions/
│   ├── _middleware.ts # server-side `hit` events for HTML document GETs
│   ├── _lib/
│   │   ├── bots.ts      # UA → bot name/operator/category, IP-range verification, datacenter ASNs, hit probe-path → scanner
│   │   └── telemetry.ts # shared event derivation + OTLP builder/sender
│   └── api/
│       ├── collect.ts # Pages Function: analytics beacon → homelab OTLP logs
│       └── contact.ts # Pages Function: contact form → homelab PostgREST
├── public/            # static assets (favicon); _routes.json keeps /assets/* off Functions
│   └── 404.html       # CF Pages 404 fallback
├── tests/
│   ├── smoke.spec.ts  # Playwright smoke
│   └── unit/          # `bun run test:unit` (collector, middleware, bot logic)
├── scripts/
│   └── prerender.ts   # post-build: injects entry-server's HTML into dist/index.html
├── index.html         # Vite entry + head metadata (title, OG/Twitter, JSON-LD)
├── vite.config.ts
└── .github/workflows/ci.yml
```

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

## CI

`.github/workflows/ci.yml` runs lint, typecheck, build, and Playwright e2e on every
PR (both jobs install and build independently). Both must be green before merging.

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
own, so **no seeded fixtures or mock data are required** (it does not run the
Pages Functions, so a form submit there shows the error state). The only route
is `/`.

**Dark mode** is driven purely by `prefers-color-scheme` in `src/index.css`
(there is no `data-theme` toggle). To screenshot dark mode via Playwright MCP,
emulate the color scheme (`browser_resize`/`browser_run_code_unsafe` with the
emulation API, or launch with the dark scheme) rather than setting an attribute.

The Playwright MCP server is declared in `.mcp.json` (`--browser firefox`). On
Claude Code on the web, `.claude/hooks/session-start.sh` installs the firefox
browser binary (for the MCP server) and chromium (for the automated suite below)
so `browser_navigate` and `test:e2e` both work without manual setup; locally,
run `bunx playwright install firefox chromium` once.

This interactive visual check is **separate from the automated `test:e2e`
suite**: `bun run test:e2e` runs `tests/smoke.spec.ts` against `chromium` via
`wrangler pages dev` on the built `dist/` (to exercise the production 404.html
fallback), while visual verification drives the live Vite dev server in firefox
for ad-hoc screenshots. They complement each other — neither replaces the other.

## Conventions

- **Indentation**: tabs (see `.prettierrc` — `useTabs: true`, `tabWidth: 4`)
- **Linting**: ESLint flat config (`eslint.config.js`)
- **Formatting**: run `bun run format` before committing
