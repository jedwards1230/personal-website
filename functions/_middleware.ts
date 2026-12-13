/**
 * Server-side `hit` logging (Cloudflare Pages middleware).
 *
 * The beacon (src/analytics.ts) only fires for clients that run JavaScript,
 * which most crawlers and AI agents do not. This middleware logs every GET
 * for an HTML document as a `hit` event, with the same derived attributes as
 * beacon events plus `http.status`, through the same OTLP pipeline.
 *
 * Page serving always comes first: the response is produced by `next()`, the
 * hit is built and sent inside `waitUntil`, and every failure is swallowed.
 * Clients with no bot User-Agent on a non-hosting ASN that send Sec-GPC or
 * DNT are never logged, whatever the path or status. User-Agent bots and
 * `datacenter` clients are always logged. Otherwise, a client with no bot
 * User-Agent that requests a known probe path (`/.git`, `/.env`, `/wp-*`, …)
 * or gets a 404 is logged as a `scanner` (`path-probe`), since real visitors
 * do not land on missing pages. The GPC/DNT check runs before that
 * reclassification, so a person's preference always wins.
 */

import { type BotDeps, classifyHit } from "./_lib/bots";
import {
	buildOtlpPayload,
	deriveContext,
	type Env,
	ingestConfigured,
	runtimeDeps,
	sendOtlp,
} from "./_lib/telemetry";

const MAX_PATH_LENGTH = 512;
const DOCUMENT_ACCEPT_RE = /text\/html|application\/xhtml\+xml|\*\/\*/i;
const DOCUMENT_DESTS = new Set(["document", "iframe", "frame", "embed"]);

/**
 * Whether a request is a GET for an HTML document: not under /api/, no file
 * extension other than `.html`, and no Accept / Sec-Fetch-Dest header that
 * clearly marks an asset or API fetch. A missing Accept counts as a document,
 * since many crawlers send none.
 */
export function isDocumentRequest(request: Request): boolean {
	if (request.method !== "GET") return false;
	const path = new URL(request.url).pathname;
	if (path === "/api" || path.startsWith("/api/")) return false;
	const last = path.slice(path.lastIndexOf("/") + 1);
	if (last.includes(".") && !last.toLowerCase().endsWith(".html")) {
		return false;
	}
	const accept = request.headers.get("accept")?.trim();
	if (accept && !DOCUMENT_ACCEPT_RE.test(accept)) return false;
	const dest = request.headers.get("sec-fetch-dest");
	if (dest && !DOCUMENT_DESTS.has(dest.toLowerCase())) return false;
	return true;
}

/** Whether the client asked not to be tracked (Global Privacy Control / DNT). */
export function prefersNoTracking(headers: Headers): boolean {
	return headers.get("sec-gpc") === "1" || headers.get("dnt") === "1";
}

/**
 * Classify and forward one hit. Resolves to whether a record was sent; never
 * rejects.
 */
export async function logHit(
	request: Request,
	cf: unknown,
	status: number,
	env: Required<Env>,
	nowMs: number,
	deps: BotDeps
): Promise<boolean> {
	try {
		const url = new URL(request.url);
		const derived = await deriveContext(
			request,
			cf,
			{
				referrer: request.headers.get("referer") ?? "",
				query: url.search,
				link: "",
			},
			deps
		);
		// GPC/DNT is a person's preference, so it is checked against the
		// User-Agent/ASN classification, before any probe reclassification:
		// a human with GPC who lands on a missing page is not logged.
		// User-Agent bots and `datacenter` clients are always logged.
		if (derived.bot.category === "" && prefersNoTracking(request.headers)) {
			return false;
		}
		// Probe paths and 404s mark an otherwise human-looking client as a
		// scanner.
		const ctx = {
			...derived,
			bot: classifyHit(derived.bot, url.pathname, status),
		};
		const payload = buildOtlpPayload(
			{
				type: "hit",
				path: url.pathname.slice(0, MAX_PATH_LENGTH),
				status,
			},
			ctx,
			nowMs
		);
		await sendOtlp(env, payload, deps.fetch);
		return true;
	} catch (err) {
		console.error("hit logging failed", err);
		return false;
	}
}

export const onRequest: PagesFunction<Env> = async context => {
	const response = await context.next();
	try {
		const { request, env } = context;
		if (ingestConfigured(env) && isDocumentRequest(request)) {
			context.waitUntil(
				logHit(
					request,
					request.cf,
					response.status,
					env,
					Date.now(),
					runtimeDeps()
				)
			);
		}
	} catch (err) {
		console.error("hit logging failed", err);
	}
	return response;
};
