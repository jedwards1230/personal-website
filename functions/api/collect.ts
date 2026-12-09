/**
 * Self-hosted analytics collector (Cloudflare Pages Function).
 *
 * Receives `{ type, path, referrer, query, link?, seconds? }` beacons from
 * src/analytics.ts, derives coarse dimensions and a bot classification
 * (functions/_lib/telemetry.ts, functions/_lib/bots.ts) and forwards one
 * OTLP/HTTP JSON log record to the homelab ingest endpoint. The visitor's IP,
 * full User-Agent, full query string and full outbound URL are never
 * forwarded or stored.
 *
 * With OTLP_INGEST_URL or OTLP_INGEST_TOKEN unset (e.g. preview deployments)
 * the function accepts the beacon and does nothing.
 */

import {
	buildOtlpPayload,
	deriveContext,
	type Env,
	ingestConfigured,
	runtimeDeps,
	sendOtlp,
} from "../_lib/telemetry";

export const EVENT_TYPES = [
	"pageview",
	"email_click",
	"outbound_click",
	"engagement",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface CollectEvent {
	type: EventType;
	path: string;
	referrer: string;
	/** Raw `location.search`; only allowlisted campaign keys are ever read. */
	query: string;
	/** Destination URL of an outbound click; only its hostname is forwarded. */
	link: string;
	/** Visible seconds on the page; present only on `engagement` events. */
	seconds?: number;
}

// Fits the field caps below (path + referrer + query + link = 5632) plus JSON
// overhead, so a maximal outbound_click is never rejected as too large.
export const MAX_BODY_BYTES = 6144;
const MAX_PATH_LENGTH = 512;
const MAX_REFERRER_LENGTH = 2048;
export const MAX_QUERY_LENGTH = 1024;
const MAX_LINK_LENGTH = 2048;
export const MAX_ENGAGEMENT_SECONDS = 1800;

/** Parse and validate a beacon body. Returns null when it is not acceptable. */
export function parseEvent(raw: string): CollectEvent | null {
	if (raw.length > MAX_BODY_BYTES) return null;
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return null;
	}
	if (typeof data !== "object" || data === null || Array.isArray(data)) {
		return null;
	}
	const { type, path, referrer, query, link, seconds } = data as Record<
		string,
		unknown
	>;
	if (!EVENT_TYPES.includes(type as EventType)) return null;
	if (
		typeof path !== "string" ||
		!path.startsWith("/") ||
		path.length > MAX_PATH_LENGTH
	) {
		return null;
	}
	if (
		referrer !== undefined &&
		(typeof referrer !== "string" || referrer.length > MAX_REFERRER_LENGTH)
	) {
		return null;
	}
	if (
		query !== undefined &&
		(typeof query !== "string" || query.length > MAX_QUERY_LENGTH)
	) {
		return null;
	}
	if (
		link !== undefined &&
		(typeof link !== "string" || link.length > MAX_LINK_LENGTH)
	) {
		return null;
	}
	const event: CollectEvent = {
		type: type as EventType,
		path,
		referrer: referrer ?? "",
		query: query ?? "",
		link: type === "outbound_click" ? (link ?? "") : "",
	};
	if (type === "engagement") {
		const secs = parseSeconds(seconds);
		if (secs === null) return null;
		event.seconds = secs;
	}
	return event;
}

/**
 * Validate an engagement duration: a non-negative integer, clamped to
 * MAX_ENGAGEMENT_SECONDS. Returns null for anything else.
 */
export function parseSeconds(value: unknown): number | null {
	if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
		return null;
	}
	return Math.min(value, MAX_ENGAGEMENT_SECONDS);
}

/**
 * Whether a beacon came from this site's own pages. An Origin header must match
 * the origin of the request URL (so apex, www, Pages preview hosts and local
 * `wrangler pages dev` all work without a hardcoded list); without one, the
 * browser must vouch via `Sec-Fetch-Site: same-origin`. Anything else, including
 * `Origin: null`, is rejected. This only stops casual cross-site or scripted
 * submissions: a non-browser client can forge either header.
 */
export function isSameOrigin(request: Request): boolean {
	const origin = request.headers.get("origin");
	if (origin !== null) return origin === new URL(request.url).origin;
	return request.headers.get("sec-fetch-site") === "same-origin";
}

export const onRequestPost: PagesFunction<Env> = async context => {
	const { request, env } = context;
	if (!isSameOrigin(request)) return new Response(null, { status: 403 });

	const declared = Number(request.headers.get("content-length") ?? "0");
	if (declared > MAX_BODY_BYTES) {
		return new Response("payload too large", { status: 413 });
	}
	const raw = await request.text();
	if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
		return new Response("payload too large", { status: 413 });
	}
	const event = parseEvent(raw);
	if (!event) return new Response("bad request", { status: 400 });

	if (!ingestConfigured(env)) return new Response(null, { status: 204 });

	// Classification may fetch published crawler ranges, so it runs after the
	// response, alongside the forward.
	const nowMs = Date.now();
	const deps = runtimeDeps();
	context.waitUntil(
		deriveContext(request, request.cf, event, deps)
			.then(ctx =>
				sendOtlp(env, buildOtlpPayload(event, ctx, nowMs), deps.fetch)
			)
			.catch((err: unknown) => {
				console.error("collect failed", err);
			})
	);

	return new Response(null, { status: 204 });
};

export const onRequest: PagesFunction<Env> = async () =>
	new Response("method not allowed", {
		status: 405,
		headers: { Allow: "POST" },
	});
