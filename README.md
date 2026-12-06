# Personal Website

Single-page landing site for [jedwards.cc](https://jedwards.cc).

## Stack

- [Vite](https://vite.dev/) + [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- Plain CSS — light/dark via `prefers-color-scheme`
- [Cloudflare Pages](https://pages.cloudflare.com/) hosting
- Self-hosted analytics: beacon (`src/analytics.ts`) → Pages Function (`functions/api/collect.ts`) → homelab OTLP (Loki/Grafana). Cookieless; honours GPC/DNT. Set `OTLP_INGEST_URL` and `OTLP_INGEST_TOKEN` on the Pages project — unset, the function no-ops. Events: `pageview`, `email_click`, `outbound_click` (link host only), `engagement` (visible seconds, sent once). Geo, network, language and device are derived server-side from `request.cf` and request headers; only the `ref` and `utm_*` query params are kept. No IP, full User-Agent, full query or full outbound URL is forwarded.
- Contact form below the fold → Pages Function (`functions/api/contact.ts`) → homelab PostgREST insert into `messages`. Validates name/email/message, drops honeypot (`website`) submissions with a 204, and forwards `{name, email, message, country, language}`. Set `CONTACT_INGEST_URL` and `CONTACT_INGEST_TOKEN` on the Pages project — unset, the endpoint answers 503 so the form shows an error. Message bodies and emails are never logged.

## Scripts

| Command           | What it does                                     |
| ----------------- | ------------------------------------------------ |
| `bun run dev`     | Vite dev server on http://localhost:3000         |
| `bun run build`   | Type-check + production build to `dist/`         |
| `bun run preview` | Serve the built `dist/` on http://localhost:4173 |
| `bun run deploy`  | Build + `wrangler pages deploy dist`             |

## Deploy

Auto-deploys on push to `main` via Cloudflare Pages. The Pages project is provisioned
via Terraform at `modules/cloudflare/main.tf` in
[lilbro-tf](https://github.com/jedwards1230/lilbro-tf).

The static `public/404.html` is served automatically on unmatched routes.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md) for build, test, lint, and PR workflow.

## License

MIT — see [LICENSE](LICENSE).
