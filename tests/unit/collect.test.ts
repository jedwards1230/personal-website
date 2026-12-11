import { describe, expect, test } from "bun:test";
import { HUMAN } from "../../functions/_lib/bots";
import {
	buildOtlpPayload,
	type Campaign,
	cleanCampaignValue,
	deviceClass,
	type EventContext,
	geoFromCf,
	type GeoContext,
	linkHost,
	parseCampaign,
	primaryLanguage,
	referrerHost,
} from "../../functions/_lib/telemetry";
import {
	isSameOrigin,
	MAX_BODY_BYTES,
	parseEvent,
	parseSeconds,
} from "../../functions/api/collect";

const EMPTY_GEO: GeoContext = {
	city: "",
	region: "",
	timezone: "",
	continent: "",
	asOrg: "",
	asn: "",
};
const EMPTY_CAMPAIGN: Campaign = {
	ref: "",
	source: "",
	medium: "",
	campaign: "",
	content: "",
	term: "",
};
const ctx = (over: Partial<EventContext> = {}): EventContext => ({
	referrerHost: "",
	country: "",
	device: "desktop",
	bot: HUMAN,
	geo: EMPTY_GEO,
	language: "",
	campaign: EMPTY_CAMPAIGN,
	linkHost: "",
	...over,
});

const CHROME_DESKTOP =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IPHONE =
	"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID_PHONE =
	"Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET =
	"Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IPAD =
	"Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const GOOGLEBOT =
	"Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

describe("deviceClass", () => {
	test.each([
		[CHROME_DESKTOP, "desktop"],
		[IPHONE, "mobile"],
		[ANDROID_PHONE, "mobile"],
		[ANDROID_TABLET, "tablet"],
		[IPAD, "tablet"],
		[GOOGLEBOT, "desktop"],
		["", "desktop"],
		[null, "desktop"],
	])("%p → %s", (ua, device) => {
		expect(deviceClass(ua)).toBe(device as never);
	});
});

describe("referrerHost", () => {
	test.each([
		["", ""],
		["not a url", ""],
		["javascript:alert(1)", ""],
		["https://jedwards.cc/", ""],
		["https://www.jedwards.cc/x", ""],
		["https://JEDWARDS.CC/", ""],
		["https://www.google.com/search?q=x", "www.google.com"],
		["http://news.ycombinator.com/item?id=1", "news.ycombinator.com"],
		["https://sub.jedwards.cc/", "sub.jedwards.cc"],
	])("%p → %p", (input, expected) => {
		expect(referrerHost(input)).toBe(expected);
	});
});

describe("parseEvent", () => {
	test("accepts a valid pageview", () => {
		expect(
			parseEvent(
				JSON.stringify({
					type: "pageview",
					path: "/",
					referrer: "",
					query: "?utm_source=x",
				})
			)
		).toEqual({
			type: "pageview",
			path: "/",
			referrer: "",
			query: "?utm_source=x",
			link: "",
		});
	});

	test("defaults missing referrer and query to empty", () => {
		expect(
			parseEvent(JSON.stringify({ type: "email_click", path: "/" }))
		).toEqual({
			type: "email_click",
			path: "/",
			referrer: "",
			query: "",
			link: "",
		});
	});

	test("accepts a body with every field at its cap", () => {
		const raw = JSON.stringify({
			type: "outbound_click",
			path: "/" + "p".repeat(511),
			referrer: "https://r.example/" + "r".repeat(2048 - 18),
			query: "?" + "q".repeat(1023),
			link: "https://l.example/" + "l".repeat(2048 - 18),
		});
		expect(raw.length).toBeLessThanOrEqual(MAX_BODY_BYTES);
		expect(parseEvent(raw)).not.toBeNull();
	});

	test("accepts a query at the length cap", () => {
		const query = "?" + "a".repeat(1023);
		expect(
			parseEvent(JSON.stringify({ type: "pageview", path: "/", query }))
				?.query
		).toBe(query);
	});

	test("keeps the link only on outbound_click", () => {
		const link = "https://github.com/jedwards1230";
		expect(
			parseEvent(
				JSON.stringify({ type: "outbound_click", path: "/", link })
			)?.link
		).toBe(link);
		expect(
			parseEvent(JSON.stringify({ type: "pageview", path: "/", link }))
				?.link
		).toBe("");
	});

	test("accepts engagement with integer seconds, clamped to 1800", () => {
		const parse = (seconds: number) =>
			parseEvent(
				JSON.stringify({ type: "engagement", path: "/", seconds })
			)?.seconds;
		expect(parse(0)).toBe(0);
		expect(parse(42)).toBe(42);
		expect(parse(1800)).toBe(1800);
		expect(parse(99999)).toBe(1800);
	});

	test("ignores seconds on non-engagement events", () => {
		expect(
			parseEvent(
				JSON.stringify({ type: "pageview", path: "/", seconds: 5 })
			)?.seconds
		).toBeUndefined();
	});

	test.each([
		["not json"],
		["null"],
		["[]"],
		[JSON.stringify({ type: "purchase", path: "/" })],
		[JSON.stringify({ type: "pageview", path: "relative" })],
		[JSON.stringify({ type: "pageview", path: 1 })],
		[JSON.stringify({ type: "pageview", path: "/" + "a".repeat(600) })],
		[JSON.stringify({ type: "pageview", path: "/", referrer: 5 })],
		[JSON.stringify({ type: "pageview", path: "/", query: 5 })],
		[
			JSON.stringify({
				type: "pageview",
				path: "/",
				query: "?" + "a".repeat(1024),
			}),
		],
		[JSON.stringify({ type: "outbound_click", path: "/", link: 5 })],
		[
			JSON.stringify({
				type: "outbound_click",
				path: "/",
				link: "https://x.com/" + "a".repeat(2100),
			}),
		],
		[JSON.stringify({ type: "engagement", path: "/" })],
		[JSON.stringify({ type: "engagement", path: "/", seconds: -1 })],
		[JSON.stringify({ type: "engagement", path: "/", seconds: 1.5 })],
		[JSON.stringify({ type: "engagement", path: "/", seconds: "10" })],
		[
			JSON.stringify({
				type: "pageview",
				path: "/",
				pad: "x".repeat(7000),
			}),
		],
	])("rejects %#", raw => {
		expect(parseEvent(raw)).toBeNull();
	});
});

describe("buildOtlpPayload", () => {
	test("matches the receiver contract", () => {
		const payload = buildOtlpPayload(
			{
				type: "email_click",
				path: "/",
				referrer: "https://x.com/",
				query: "?utm_source=hn",
				link: "",
			},
			ctx({
				referrerHost: "x.com",
				country: "US",
				device: "mobile",
				geo: {
					city: "Austin",
					region: "Texas",
					timezone: "America/Chicago",
					continent: "NA",
					asOrg: "Example ISP",
					asn: "64500",
				},
				language: "en-US",
				campaign: { ...EMPTY_CAMPAIGN, source: "hn" },
			}),
			1_732_400_000_123
		);

		expect(payload.resourceLogs).toHaveLength(1);
		const [rl] = payload.resourceLogs;
		expect(rl.resource.attributes).toEqual([
			{ key: "service.name", value: { stringValue: "jedwards-site" } },
			{ key: "service.namespace", value: { stringValue: "web" } },
		]);

		const records = rl.scopeLogs[0].logRecords;
		expect(records).toHaveLength(1);
		expect(records[0]).toEqual({
			timeUnixNano: "1732400000123000000",
			severityText: "INFO",
			body: { stringValue: "email_click" },
			attributes: [
				{ key: "event.name", value: { stringValue: "email_click" } },
				{ key: "url.path", value: { stringValue: "/" } },
				{ key: "referrer.host", value: { stringValue: "x.com" } },
				{ key: "geo.country", value: { stringValue: "US" } },
				{ key: "device.class", value: { stringValue: "mobile" } },
				{ key: "bot", value: { boolValue: false } },
				{ key: "bot.name", value: { stringValue: "" } },
				{ key: "bot.operator", value: { stringValue: "" } },
				{ key: "bot.category", value: { stringValue: "" } },
				{ key: "bot.verified", value: { stringValue: "" } },
				{ key: "geo.city", value: { stringValue: "Austin" } },
				{ key: "geo.region", value: { stringValue: "Texas" } },
				{
					key: "geo.timezone",
					value: { stringValue: "America/Chicago" },
				},
				{ key: "geo.continent", value: { stringValue: "NA" } },
				{ key: "net.as_org", value: { stringValue: "Example ISP" } },
				{ key: "net.asn", value: { stringValue: "64500" } },
				{ key: "net.datacenter", value: { stringValue: "false" } },
				{ key: "client.language", value: { stringValue: "en-US" } },
				{ key: "campaign.ref", value: { stringValue: "" } },
				{ key: "utm.source", value: { stringValue: "hn" } },
				{ key: "utm.medium", value: { stringValue: "" } },
				{ key: "utm.campaign", value: { stringValue: "" } },
				{ key: "utm.content", value: { stringValue: "" } },
				{ key: "utm.term", value: { stringValue: "" } },
				{ key: "link.host", value: { stringValue: "" } },
			],
		});
		expect(rl.scopeLogs[0].scope).toEqual({
			name: "jedwards-site-collector",
			version: "1.2",
		});
	});

	test("adds engagement.seconds as an int only on engagement events", () => {
		const attrs = (seconds?: number) =>
			buildOtlpPayload(
				{
					type: seconds === undefined ? "pageview" : "engagement",
					path: "/",
					referrer: "",
					query: "",
					link: "",
					seconds,
				},
				ctx(),
				0
			).resourceLogs[0].scopeLogs[0].logRecords[0].attributes;
		expect(attrs(37)).toContainEqual({
			key: "engagement.seconds",
			value: { intValue: "37" },
		});
		expect(attrs().some(a => a.key === "engagement.seconds")).toBeFalse();
	});

	test("carries the bot classification; bot is true for any category", () => {
		const attrs = (bot: EventContext["bot"]) =>
			buildOtlpPayload({ type: "hit", path: "/" }, ctx({ bot }), 0)
				.resourceLogs[0].scopeLogs[0].logRecords[0].attributes;
		const gpt = attrs({
			name: "GPTBot",
			operator: "OpenAI",
			category: "ai_training",
			verified: "true",
			datacenter: true,
		});
		expect(gpt).toContainEqual({ key: "bot", value: { boolValue: true } });
		expect(gpt).toContainEqual({
			key: "bot.name",
			value: { stringValue: "GPTBot" },
		});
		expect(gpt).toContainEqual({
			key: "bot.operator",
			value: { stringValue: "OpenAI" },
		});
		expect(gpt).toContainEqual({
			key: "bot.category",
			value: { stringValue: "ai_training" },
		});
		expect(gpt).toContainEqual({
			key: "bot.verified",
			value: { stringValue: "true" },
		});
		expect(gpt).toContainEqual({
			key: "net.datacenter",
			value: { stringValue: "true" },
		});
		const dc = attrs({
			...HUMAN,
			category: "datacenter",
			datacenter: true,
		});
		expect(dc).toContainEqual({ key: "bot", value: { boolValue: true } });
		expect(attrs(HUMAN)).toContainEqual({
			key: "bot",
			value: { boolValue: false },
		});
	});

	test("adds http.status as an int only when a status is given", () => {
		const attrs = (status?: number) =>
			buildOtlpPayload({ type: "hit", path: "/", status }, ctx(), 0)
				.resourceLogs[0].scopeLogs[0].logRecords[0].attributes;
		expect(attrs(404)).toContainEqual({
			key: "http.status",
			value: { intValue: "404" },
		});
		expect(attrs().some(a => a.key === "http.status")).toBeFalse();
	});

	test("never carries the full query string or outbound URL", () => {
		const json = JSON.stringify(
			buildOtlpPayload(
				{
					type: "outbound_click",
					path: "/",
					referrer: "",
					query: "?utm_source=hn&email=me@example.com",
					link: "https://github.com/private/path?token=abc",
				},
				ctx({
					campaign: parseCampaign(
						"?utm_source=hn&email=me@example.com"
					),
					linkHost: linkHost(
						"https://github.com/private/path?token=abc"
					),
				}),
				0
			)
		);
		expect(json).toContain('"github.com"');
		expect(json).not.toContain("example.com");
		expect(json).not.toContain("private");
		expect(json).not.toContain("token");
	});

	test("never carries the full referrer URL", () => {
		const json = JSON.stringify(
			buildOtlpPayload(
				{
					type: "pageview",
					path: "/",
					referrer: "https://x.com/secret?token=abc",
					query: "",
					link: "",
				},
				ctx({ referrerHost: "x.com" }),
				0
			)
		);
		expect(json).not.toContain("secret");
	});
});

describe("isSameOrigin", () => {
	const req = (
		headers: Record<string, string>,
		url = "https://jedwards.cc/api/collect"
	) => new Request(url, { method: "POST", headers });

	test.each([
		["matching Origin", { origin: "https://jedwards.cc" }, true],
		[
			"www Origin on apex request",
			{ origin: "https://www.jedwards.cc" },
			false,
		],
		["foreign Origin", { origin: "https://evil.example" }, false],
		["Origin: null", { origin: "null" }, false],
		[
			"no Origin, same-origin fetch",
			{ "sec-fetch-site": "same-origin" },
			true,
		],
		[
			"no Origin, cross-site fetch",
			{ "sec-fetch-site": "cross-site" },
			false,
		],
		["neither header", {}, false],
	] as const)("%s → %p", (_name, headers, expected) => {
		expect(isSameOrigin(req(headers))).toBe(expected);
	});

	test("foreign Origin wins over a same-origin Sec-Fetch-Site", () => {
		expect(
			isSameOrigin(
				req({
					origin: "https://evil.example",
					"sec-fetch-site": "same-origin",
				})
			)
		).toBe(false);
	});

	test("matches the request's own host, port included", () => {
		expect(
			isSameOrigin(
				req(
					{ origin: "http://127.0.0.1:8788" },
					"http://127.0.0.1:8788/api/collect"
				)
			)
		).toBe(true);
		expect(
			isSameOrigin(
				req(
					{ origin: "http://127.0.0.1:9999" },
					"http://127.0.0.1:8788/api/collect"
				)
			)
		).toBe(false);
	});
});

describe("parseSeconds", () => {
	test.each([
		[0, 0],
		[1, 1],
		[1800, 1800],
		[1801, 1800],
		[1e9, 1800],
		[-1, null],
		[2.5, null],
		[Number.NaN, null],
		[Number.POSITIVE_INFINITY, null],
		["10", null],
		[null, null],
		[undefined, null],
	])("%p → %p", (input, expected) => {
		expect(parseSeconds(input)).toBe(expected);
	});
});

describe("primaryLanguage", () => {
	test.each([
		["en-US,en;q=0.9", "en-US"],
		["fr", "fr"],
		["  de-DE ; q=1.0 , en", "de-DE"],
		["zh-Hant", "zh-Hant"],
		["es-419,es;q=0.9", "es-419"],
		["fil-PH", "fil-PH"],
		[null, ""],
		[undefined, ""],
		["", ""],
		["*", ""],
		["e", ""],
		["english", ""],
		["en_US", ""],
		["zh-Hant-TW", ""],
		["en-<script>", ""],
		["en-abcdefghi", ""],
	])("%p → %p", (input, expected) => {
		expect(primaryLanguage(input)).toBe(expected);
	});
});

describe("cleanCampaignValue", () => {
	test("missing → empty", () => {
		expect(cleanCampaignValue(null)).toBe("");
	});

	test("lowercases and trims", () => {
		expect(cleanCampaignValue("  Newsletter ")).toBe("newsletter");
	});

	test("drops control characters", () => {
		expect(cleanCampaignValue("hn\u0000\n\t\u007f\u009fpost")).toBe(
			"hnpost"
		);
	});

	test("caps at 100 chars", () => {
		expect(cleanCampaignValue("A".repeat(150))).toBe("a".repeat(100));
	});
});

describe("parseCampaign", () => {
	test("extracts the allowlisted keys", () => {
		expect(
			parseCampaign(
				"?ref=HN&utm_source=Twitter&utm_medium=social&utm_campaign=launch&utm_content=Hero&utm_term=Platform+Eng"
			)
		).toEqual({
			ref: "hn",
			source: "twitter",
			medium: "social",
			campaign: "launch",
			content: "hero",
			term: "platform eng",
		});
	});

	test("drops every other param", () => {
		const campaign = parseCampaign(
			"?utm_source=x&email=me@example.com&gclid=abc&fbclid=def&utm_id=1"
		);
		expect(campaign).toEqual({ ...EMPTY_CAMPAIGN, source: "x" });
		expect(JSON.stringify(campaign)).not.toContain("example.com");
	});

	test("works without a leading ? and with an empty query", () => {
		expect(parseCampaign("ref=a").ref).toBe("a");
		expect(parseCampaign("")).toEqual(EMPTY_CAMPAIGN);
	});

	test("caps values and tolerates malformed escapes", () => {
		expect(parseCampaign("?ref=" + "b".repeat(300)).ref).toBe(
			"b".repeat(100)
		);
		expect(parseCampaign("?ref=%E0%A4%A&utm_source=ok").source).toBe("ok");
	});

	test("decodes then strips encoded control characters", () => {
		expect(parseCampaign("?ref=a%00b%0Ac").ref).toBe("abc");
	});
});

describe("linkHost", () => {
	test.each([
		["https://github.com/jedwards1230?tab=repos#x", "github.com"],
		["http://Example.COM/path", "example.com"],
		["https://user:pw@sub.example.org:8443/", "sub.example.org"],
		["", ""],
		["not a url", ""],
		["/relative", ""],
		["mailto:justin@jedwards.cc", ""],
		["javascript:alert(1)", ""],
		["ftp://files.example.com/", ""],
	])("%p → %p", (input, expected) => {
		expect(linkHost(input)).toBe(expected);
	});
});

describe("geoFromCf", () => {
	test("maps the cf fields to strings", () => {
		expect(
			geoFromCf({
				city: "London",
				region: "England",
				timezone: "Europe/London",
				continent: "EU",
				asOrganization: "Example Telecom",
				asn: 64501,
				country: "GB",
			})
		).toEqual({
			city: "London",
			region: "England",
			timezone: "Europe/London",
			continent: "EU",
			asOrg: "Example Telecom",
			asn: "64501",
		});
	});

	test.each([[undefined], [null], [{}], ["cf"]])("%p → all empty", cf => {
		expect(geoFromCf(cf)).toEqual(EMPTY_GEO);
	});

	test("drops wrongly-typed fields", () => {
		expect(
			geoFromCf({ city: 5, asn: "64501", asOrganization: null })
		).toEqual(EMPTY_GEO);
		expect(geoFromCf({ asn: 1.5 }).asn).toBe("");
	});
});
