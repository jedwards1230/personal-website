/**
 * Shared event derivation and OTLP forwarding for the beacon collector
 * (functions/api/collect.ts) and the server-side hit logger
 * (functions/_middleware.ts).
 *
 * Every event gets the same coarse dimensions: geo and network from
 * `request.cf`, device class and bot classification from the User-Agent (plus
 * the ASN and, for bot verification only, the client IP), language from
 * Accept-Language, referrer host, allowlisted campaign params and outbound
 * link host. The visitor's IP, full User-Agent, full query string, full
 * referrer and full outbound URL are never forwarded or stored.
 */

import { type BotDeps, type BotInfo, classifyClient } from "./bots";

export interface Env {
	OTLP_INGEST_URL?: string;
	OTLP_INGEST_TOKEN?: string;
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
	bot: BotInfo;
	geo: GeoContext;
	language: string;
	campaign: Campaign;
	linkHost: string;
}

/** The per-event fields of a log record; everything else is in the context. */
export interface LogEvent {
	type: string;
	path: string;
	/** Visible seconds on the page; `engagement` events only. */
	seconds?: number;
	/** Response status; server-side `hit` events only. */
	status?: number;
}

export const MAX_CAMPAIGN_VALUE_LENGTH = 100;
const MAX_LANGUAGE_LENGTH = 16;
const SITE_HOST = "jedwards.cc";
const USER_AGENT = "jedwards-site-collector/1.0";
export const SCOPE_VERSION = "1.2";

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

const TABLET_RE = /ipad|tablet|kindle|silk|playbook|(android(?!.*mobile))/i;
const MOBILE_RE = /mobi|iphone|ipod|android|blackberry|opera mini|iemobile/i;

/** Coarse device class from the User-Agent. */
export function deviceClass(ua: string | null | undefined): DeviceClass {
	const s = ua ?? "";
	if (TABLET_RE.test(s)) return "tablet";
	if (MOBILE_RE.test(s)) return "mobile";
	return "desktop";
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
 * Derive the full event context for a request. `cf` is `request.cf` (passed
 * separately so tests can supply it); the referrer, query and link come from
 * the beacon body or, for hits, the request itself.
 */
export async function deriveContext(
	request: Request,
	cf: unknown,
	fields: { referrer: string; query: string; link: string },
	deps: BotDeps
): Promise<EventContext> {
	const ua = request.headers.get("user-agent");
	const geo = geoFromCf(cf);
	const country = (cf as { country?: unknown } | null | undefined)?.country;
	const bot = await classifyClient(
		{
			userAgent: ua,
			asn: geo.asn,
			ip: request.headers.get("cf-connecting-ip"),
		},
		deps
	);
	return {
		referrerHost: referrerHost(fields.referrer),
		country: typeof country === "string" ? country : "",
		device: deviceClass(ua),
		bot,
		geo,
		language: primaryLanguage(request.headers.get("accept-language")),
		campaign: parseCampaign(fields.query),
		linkHost: linkHost(fields.link),
	};
}

const str = (key: string, value: string) => ({
	key,
	value: { stringValue: value },
});

// OTLP/JSON encodes int64 as a decimal string.
const int = (key: string, value: number) => ({
	key,
	value: { intValue: String(value) },
});

/** Build the OTLP/HTTP JSON logs payload for one event. Pure; unit tested. */
export function buildOtlpPayload(
	event: LogEvent,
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
							version: SCOPE_VERSION,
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
										value: {
											boolValue: ctx.bot.category !== "",
										},
									},
									str("bot.name", ctx.bot.name),
									str("bot.operator", ctx.bot.operator),
									str("bot.category", ctx.bot.category),
									str("bot.verified", ctx.bot.verified),
									str("geo.city", ctx.geo.city),
									str("geo.region", ctx.geo.region),
									str("geo.timezone", ctx.geo.timezone),
									str("geo.continent", ctx.geo.continent),
									str("net.as_org", ctx.geo.asOrg),
									str("net.asn", ctx.geo.asn),
									str(
										"net.datacenter",
										String(ctx.bot.datacenter)
									),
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
												int(
													"engagement.seconds",
													event.seconds
												),
											]),
									...(event.status === undefined
										? []
										: [int("http.status", event.status)]),
								],
							},
						],
					},
				],
			},
		],
	};
}

/** POST a payload to the homelab ingest. Never rejects. */
export async function sendOtlp(
	env: Required<Env>,
	payload: unknown,
	fetchImpl: typeof fetch
): Promise<void> {
	try {
		const res = await fetchImpl(env.OTLP_INGEST_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${env.OTLP_INGEST_TOKEN}`,
				"User-Agent": USER_AGENT,
			},
			body: JSON.stringify(payload),
		});
		if (!res.ok) console.error(`otlp ingest responded ${res.status}`);
	} catch (err) {
		console.error("otlp ingest failed", err);
	}
}

/** Whether OTLP forwarding is configured (unset on preview deployments). */
export function ingestConfigured(env: Env): env is Required<Env> {
	return Boolean(env.OTLP_INGEST_URL && env.OTLP_INGEST_TOKEN);
}

/** Runtime dependencies: global fetch plus the Workers default cache. */
export function runtimeDeps(): BotDeps {
	const storage = (globalThis as { caches?: { default?: unknown } }).caches;
	return {
		fetch: (input, init) => fetch(input, init),
		cache: storage?.default as BotDeps["cache"],
	};
}
