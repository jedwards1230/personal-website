/**
 * Self-hosted analytics collector (Cloudflare Pages Function).
 *
 * Receives `{ type, path, referrer, query, link?, seconds? }` beacons from
 * src/analytics.ts, derives coarse dimensions (geo and network from
 * `request.cf`, device class and bot flag from the User-Agent, language from
 * Accept-Language, referrer host, allowlisted campaign params, outbound link
 * host) and forwards one OTLP/HTTP JSON log record to the homelab ingest
 * endpoint. The visitor's IP, full User-Agent, full query string and full
 * outbound URL are never forwarded or stored.
 *
 * With OTLP_INGEST_URL or OTLP_INGEST_TOKEN unset (e.g. preview deployments)
 * the function accepts the beacon and does nothing.
 */

export interface Env {
	OTLP_INGEST_URL?: string;
	OTLP_INGEST_TOKEN?: string;
}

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

export type DeviceClass = "mobile" | "tablet" | "desktop";

/** Coarse geo/network dimensions from `request.cf`; "" when absent. */
export interface GeoContext {
	city: string;
	region: string;
	timezone: string;
	continent: string;
	asOrg: string;
	asn: string;
}

/** Allowlisted campaign params; "" when absent. */
export interface Campaign {
	ref: string;
	source: string;
	medium: string;
	campaign: string;
	content: string;
	term: string;
}

export interface EventContext {
	referrerHost: string;
	country: string;
	device: DeviceClass;
	bot: boolean;
	geo: GeoContext;
	language: string;
	campaign: Campaign;
	linkHost: string;
}

// Fits the field caps below (path + referrer + query + link = 5632) plus JSON
// overhead, so a maximal outbound_click is never rejected as too large.
export const MAX_BODY_BYTES = 6144;
const MAX_PATH_LENGTH = 512;
const MAX_REFERRER_LENGTH = 2048;
export const MAX_QUERY_LENGTH = 1024;
const MAX_LINK_LENGTH = 2048;
export const MAX_ENGAGEMENT_SECONDS = 1800;
export const MAX_CAMPAIGN_VALUE_LENGTH = 100;
const MAX_LANGUAGE_LENGTH = 16;
const SITE_HOST = "jedwards.cc";
const USER_AGENT = "jedwards-site-collector/1.0";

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

const LANGUAGE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

/**
 * The first language tag of an Accept-Language header (e.g. "en-US" from
 * "en-US,en;q=0.9"), or "" when missing or not a plain language[-region] tag.
 */
export function primaryLanguage(header: string | null | undefined): string {
	const tag = (header ?? "").split(",")[0].split(";")[0].trim();
	if (tag.length > MAX_LANGUAGE_LENGTH || !LANGUAGE_RE.test(tag)) return "";
	return tag;
}

// C0 and C1 control characters, plus DEL.
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/g;

/** Lowercase, strip control characters, and cap a campaign param value. */
export function cleanCampaignValue(value: string | null): string {
	if (value === null) return "";
	return value
		.replace(CONTROL_RE, "")
		.trim()
		.toLowerCase()
		.slice(0, MAX_CAMPAIGN_VALUE_LENGTH);
}

/**
 * Extract the allowlisted campaign params (`ref` and the five `utm_*` keys)
 * from a query string. Every other param is ignored.
 */
export function parseCampaign(query: string): Campaign {
	// URLSearchParams never throws on a string and tolerates malformed escapes.
	const params = new URLSearchParams(query);
	return {
		ref: cleanCampaignValue(params.get("ref")),
		source: cleanCampaignValue(params.get("utm_source")),
		medium: cleanCampaignValue(params.get("utm_medium")),
		campaign: cleanCampaignValue(params.get("utm_campaign")),
		content: cleanCampaignValue(params.get("utm_content")),
		term: cleanCampaignValue(params.get("utm_term")),
	};
}

/**
 * Hostname of an outbound link, or "" when it is not a parseable http(s) URL.
 * The path, query and fragment are never kept.
 */
export function linkHost(link: string): string {
	if (!link) return "";
	let url: URL;
	try {
		url = new URL(link);
	} catch {
		return "";
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return "";
	return url.hostname.toLowerCase();
}

const cfString = (value: unknown): string =>
	typeof value === "string" ? value : "";

/** Coarse geo/network dimensions from Cloudflare's `request.cf`. */
export function geoFromCf(cf: unknown): GeoContext {
	const c = (typeof cf === "object" && cf !== null ? cf : {}) as Record<
		string,
		unknown
	>;
	return {
		city: cfString(c.city),
		region: cfString(c.region),
		timezone: cfString(c.timezone),
		continent: cfString(c.continent),
		asOrg: cfString(c.asOrganization),
		asn:
			typeof c.asn === "number" && Number.isInteger(c.asn)
				? String(c.asn)
				: "",
	};
}

const BOT_RE =
	/bot|crawl|spider|slurp|preview|headless|lighthouse|pingdom|monitor|curl|wget|python|go-http|java\/|axios|node-fetch|scrapy|httpclient|facebookexternalhit|embedly|quora link|whatsapp|discord|telegram/i;
const TABLET_RE = /ipad|tablet|kindle|silk|playbook|(android(?!.*mobile))/i;
const MOBILE_RE = /mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i;

/** Classify a User-Agent into a coarse device class and bot flag. */
export function classifyUserAgent(ua: string | null | undefined): {
	device: DeviceClass;
	bot: boolean;
} {
	const s = ua ?? "";
	const bot = s.trim() === "" || BOT_RE.test(s);
	let device: DeviceClass = "desktop";
	if (TABLET_RE.test(s)) device = "tablet";
	else if (MOBILE_RE.test(s)) device = "mobile";
	return { device, bot };
}

/**
 * Hostname of the referrer, or "" when missing, unparseable, not http(s), or
 * the site itself (internal navigation is not a referral).
 */
export function referrerHost(referrer: string, siteHost = SITE_HOST): string {
	if (!referrer) return "";
	let url: URL;
	try {
		url = new URL(referrer);
	} catch {
		return "";
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return "";
	const host = url.hostname.toLowerCase();
	if (host === siteHost || host === `www.${siteHost}`) return "";
	return host;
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

const str = (key: string, value: string) => ({
	key,
	value: { stringValue: value },
});

/** Build the OTLP/HTTP JSON logs payload for one event. Pure; unit tested. */
export function buildOtlpPayload(
	event: CollectEvent,
	ctx: EventContext,
	nowMs: number
) {
	return {
		resourceLogs: [
			{
				resource: {
					attributes: [
						str("service.name", "jedwards-site"),
						str("service.namespace", "web"),
					],
				},
				scopeLogs: [
					{
						scope: {
							name: "jedwards-site-collector",
							version: "1.1",
						},
						logRecords: [
							{
								timeUnixNano: (
									BigInt(Math.trunc(nowMs)) * 1_000_000n
								).toString(),
								severityText: "INFO",
								body: { stringValue: event.type },
								attributes: [
									str("event.name", event.type),
									str("url.path", event.path),
									str("referrer.host", ctx.referrerHost),
									str("geo.country", ctx.country),
									str("device.class", ctx.device),
									{
										key: "bot",
										value: { boolValue: ctx.bot },
									},
									str("geo.city", ctx.geo.city),
									str("geo.region", ctx.geo.region),
									str("geo.timezone", ctx.geo.timezone),
									str("geo.continent", ctx.geo.continent),
									str("net.as_org", ctx.geo.asOrg),
									str("net.asn", ctx.geo.asn),
									str("client.language", ctx.language),
									str("campaign.ref", ctx.campaign.ref),
									str("utm.source", ctx.campaign.source),
									str("utm.medium", ctx.campaign.medium),
									str("utm.campaign", ctx.campaign.campaign),
									str("utm.content", ctx.campaign.content),
									str("utm.term", ctx.campaign.term),
									str("link.host", ctx.linkHost),
									...(event.seconds === undefined
										? []
										: [
												{
													key: "engagement.seconds",
													// OTLP/JSON encodes int64 as a decimal string.
													value: {
														intValue: String(
															event.seconds
														),
													},
												},
											]),
								],
							},
						],
					},
				],
			},
		],
	};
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

	if (!env.OTLP_INGEST_URL || !env.OTLP_INGEST_TOKEN) {
		return new Response(null, { status: 204 });
	}

	const { device, bot } = classifyUserAgent(
		request.headers.get("user-agent")
	);
	const country = request.cf?.country;
	const payload = buildOtlpPayload(
		event,
		{
			referrerHost: referrerHost(event.referrer),
			country: typeof country === "string" ? country : "",
			device,
			bot,
			geo: geoFromCf(request.cf),
			language: primaryLanguage(request.headers.get("accept-language")),
			campaign: parseCampaign(event.query),
			linkHost: linkHost(event.link),
		},
		Date.now()
	);

	context.waitUntil(
		fetch(env.OTLP_INGEST_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${env.OTLP_INGEST_TOKEN}`,
				"User-Agent": USER_AGENT,
			},
			body: JSON.stringify(payload),
		})
			.then(res => {
				if (!res.ok)
					console.error(`otlp ingest responded ${res.status}`);
			})
			.catch((err: unknown) => {
				console.error("otlp ingest failed", err);
			})
	);

	return new Response(null, { status: 204 });
};

export const onRequest: PagesFunction<Env> = async () =>
	new Response("method not allowed", {
		status: 405,
		headers: { Allow: "POST" },
	});
