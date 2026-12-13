# Personal Website

Single-page landing site for [jedwards.cc](https://jedwards.cc).

## Stack

- [Vite](https://vite.dev/) + [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- Pre-rendered at build time: `bun run build` renders `<App/>` to HTML (`src/entry-server.tsx` via Vite's SSR build, injected by `scripts/prerender.ts`) so the served `index.html` carries the page content for clients that don't run JavaScript; the browser hydrates it. `index.html` also carries the title, description, canonical URL, OpenGraph/Twitter tags and a schema.org `Person` JSON-LD block.
- Plain CSS — light/dark via `prefers-color-scheme`
- [Cloudflare Pages](https://pages.cloudflare.com/) hosting
- Devtools easter egg (`src/consoleEgg.ts`): one plain console line after hydration, "You're not supposed to see this." No events, no network calls.
- Self-hosted analytics: beacon (`src/analytics.ts`) → Pages Function (`functions/api/collect.ts`) → homelab OTLP (Loki/Grafana). Cookieless; the beacon honours GPC/DNT. Set `OTLP_INGEST_URL` and `OTLP_INGEST_TOKEN` on the Pages project — unset, the functions no-op. Beacon events: `pageview`, `email_click`, `outbound_click` (link host only), `engagement` (visible seconds, sent once). Pages middleware (`functions/_middleware.ts`) also logs a server-side `hit` (with `http.status`) for every GET of an HTML document, so crawlers and AI agents that never run JS are counted; humans sending `Sec-GPC: 1` or `DNT: 1` are skipped (even on a probe path or a 404), while User-Agent bots and `datacenter` clients are always logged. Geo, network, language and device are derived server-side from `request.cf` and request headers; only the `ref` and `utm_*` query params are kept. Every event carries a bot classification (`functions/_lib/bots.ts`): `bot.name`, `bot.operator`, `bot.category` (`ai_training`, `ai_search`, `ai_assistant`, `search`, `social`, `seo`, `monitor`, `scanner`, `headless`, `other`, `datacenter`, or empty for humans), `bot.verified` (client IP inside the operator's published crawler ranges, cached ~24h) and `net.datacenter` (hosting/cloud ASN, from a hand-maintained list); `bot` is true for any non-empty category. A client with no bot User-Agent is `datacenter` when its ASN is a hosting network, and on `hit` events only it becomes `scanner` with `bot.name` `path-probe` when it requests a known probe path (`/.git`, `/.svn`, `/.env*`, `/.aws`, `/@fs/`, `/wp-*`, `*.php`, `/.well-known/`, …; list in `PROBE_PATH_PATTERNS`) or the response is a 404, unless it sent GPC/DNT and was not logged at all. Clients matched by User-Agent keep their classification, and beacon events are never reclassified. No IP, full User-Agent, full query or full outbound URL is forwarded — the IP is only compared against the published ranges.
- Contact form below the fold → Pages Function (`functions/api/contact.ts`) → homelab PostgREST insert into `messages`. Validates name/email/message, drops honeypot (`website`) submissions with a 204, and forwards `{name, email, message, country, language}`. Set `CONTACT_INGEST_URL` and `CONTACT_INGEST_TOKEN` on the Pages project — unset, the endpoint answers 503 so the form shows an error. Message bodies and emails are never logged.

## Scripts

| Command           | What it does                                          |
| ----------------- | ----------------------------------------------------- |
| `bun run dev`     | Vite dev server on http://localhost:3000              |
| `bun run build`   | Type-check + production build + pre-render to `dist/` |
| `bun run preview` | Serve the built `dist/` on http://localhost:4173      |
| `bun run deploy`  | Build + `wrangler pages deploy dist`                  |

## Deploy

Auto-deploys on push to `main` via Cloudflare Pages. The Pages project is provisioned
via Terraform at `modules/cloudflare/main.tf` in
[lilbro-tf](https://github.com/jedwards1230/lilbro-tf). There is deliberately no
`wrangler.toml`: Pages would treat it as the config source and overwrite the
OpenTofu-managed settings on every deploy (see `CLAUDE.md` § Deploy).

The static `public/404.html` is served automatically on unmatched routes.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for build, test, lint, and PR workflow.

## License

MIT — see [LICENSE](LICENSE).
