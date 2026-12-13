import { beforeEach, describe, expect, test } from "bun:test";
import {
	BOT_RULES,
	type BotDeps,
	cidrContains,
	classifyClient,
	classifyHit,
	HUMAN,
	classifyUserAgentBot,
	isDatacenterAsn,
	isProbePath,
	parseCidr,
	parseIp,
	parseRangeFile,
	RANGE_SOURCES,
	RANGE_TTL_SECONDS,
	type RangeCache,
	resetRangeMemo,
	verifyIp,
} from "../../functions/_lib/bots";

const compat = (token: string) =>
	`Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ${token}; +https://example.com/bot)`;

describe("classifyUserAgentBot", () => {
	test.each([
		// AI crawlers, search indexers and user-triggered fetchers
		[compat("GPTBot/1.3"), "GPTBot", "OpenAI", "ai_training"],
		[compat("ChatGPT-User/1.0"), "ChatGPT-User", "OpenAI", "ai_assistant"],
		[compat("OAI-SearchBot/1.3"), "OAI-SearchBot", "OpenAI", "ai_search"],
		[compat("ClaudeBot/1.0"), "ClaudeBot", "Anthropic", "ai_training"],
		[compat("Claude-User/1.0"), "Claude-User", "Anthropic", "ai_assistant"],
		[
			compat("Claude-SearchBot/1.0"),
			"Claude-SearchBot",
			"Anthropic",
			"ai_search",
		],
		[
			compat("PerplexityBot/1.0"),
			"PerplexityBot",
			"Perplexity",
			"ai_search",
		],
		[
			compat("Perplexity-User/1.0"),
			"Perplexity-User",
			"Perplexity",
			"ai_assistant",
		],
		[compat("Amazonbot/0.1"), "Amazonbot", "Amazon", "ai_training"],
		[
			"Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)",
			"Bytespider",
			"ByteDance",
			"ai_training",
		],
		[
			"CCBot/2.0 (https://commoncrawl.org/faq/)",
			"CCBot",
			"Common Crawl",
			"ai_training",
		],
		[
			"meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
			"meta-externalagent",
			"Meta",
			"ai_training",
		],
		[
			"meta-externalfetcher/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
			"meta-externalfetcher",
			"Meta",
			"ai_assistant",
		],
		[
			"DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)",
			"DuckAssistBot",
			"DuckDuckGo",
			"ai_search",
		],
		[
			compat("MistralAI-User/1.0"),
			"MistralAI-User",
			"Mistral",
			"ai_assistant",
		],
		["cohere-ai", "cohere-ai", "Cohere", "ai_assistant"],
		// Search engines
		[
			"Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.204 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
			"Googlebot",
			"Google",
			"search",
		],
		[
			"Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)",
			"Google-InspectionTool",
			"Google",
			"other",
		],
		[
			compat("bingbot/2.0") + " Chrome/116.0.1938.76 Safari/537.36",
			"Bingbot",
			"Microsoft",
			"search",
		],
		[
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
			"Applebot",
			"Apple",
			"search",
		],
		[
			"Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)",
			"YandexBot",
			"Yandex",
			"search",
		],
		// Social, SEO, monitor, scanner
		[
			"facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
			"facebookexternalhit",
			"Meta",
			"social",
		],
		["Twitterbot/1.0", "Twitterbot", "X", "social"],
		[
			"Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
			"AhrefsBot",
			"Ahrefs",
			"seo",
		],
		[
			"Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)",
			"SemrushBot",
			"Semrush",
			"seo",
		],
		[
			"Mozilla/5.0+(compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)",
			"UptimeRobot",
			"UptimeRobot",
			"monitor",
		],
		["Blackbox Exporter/0.25.0", "Blackbox Exporter", "", "monitor"],
		[
			"Mozilla/5.0 (compatible; CensysInspect/1.1; +https://about.censys.io/)",
			"CensysInspect",
			"Censys",
			"scanner",
		],
		["Mozilla/5.0 zgrab/0.x", "zgrab", "", "scanner"],
		// Headless and generic clients
		[
			"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
			"HeadlessChrome",
			"",
			"headless",
		],
		["curl/8.5.0", "curl", "", "other"],
		["python-requests/2.32.3", "python-requests", "", "other"],
		["Go-http-client/2.0", "Go-http-client", "", "other"],
		["SomeNewCrawler/1.0", "unknown-bot", "", "other"],
		["", "empty-ua", "", "other"],
	])("%s → %s", (ua, name, operator, category) => {
		const got = classifyUserAgentBot(ua);
		expect({
			name: got.name,
			operator: got.operator,
			category: got.category,
		}).toEqual({ name, operator, category } as never);
	});

	test.each([
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
		"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
		"Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
		// A phone brand containing "bot"
		"Mozilla/5.0 (Linux; Android 13; Cubot KingKong 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
		// In-app browsers of apps whose link-preview bots are classified
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) discord/1.0.9175 Chrome/128.0.6613.186 Electron/32.2.7 Safari/537.36",
		"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 [FBAN/FBIOS;FBAV/490.0.0.37.107]",
		"Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [Pinterest/iOS]",
	])("human: %s", ua => {
		expect(classifyUserAgentBot(ua).category).toBe("");
		expect(classifyUserAgentBot(ua).name).toBe("");
	});

	test("verifiable AI and search bots point at a published range set", () => {
		for (const name of [
			"GPTBot",
			"ChatGPT-User",
			"OAI-SearchBot",
			"ClaudeBot",
			"Claude-User",
			"Claude-SearchBot",
			"PerplexityBot",
			"Perplexity-User",
			"Googlebot",
			"Bingbot",
			"Applebot",
			"CCBot",
			"DuckAssistBot",
			"MistralAI-User",
		]) {
			const r = BOT_RULES.find(b => b.name === name);
			expect(r?.ranges).toBeDefined();
			expect(RANGE_SOURCES[r!.ranges!].length).toBeGreaterThan(0);
		}
	});
});

describe("parseIp / parseCidr / cidrContains", () => {
	const inCidr = (cidr: string, ip: string) =>
		cidrContains(parseCidr(cidr)!, parseIp(ip)!);

	test.each([
		["20.171.206.0/24", "20.171.206.7", true],
		["20.171.206.0/24", "20.171.207.7", false],
		["52.230.152.0/24", "52.230.152.255", true],
		["18.97.9.100/32", "18.97.9.100", true],
		["18.97.9.100/32", "18.97.9.101", false],
		["18.97.9.100", "18.97.9.100", true],
		["0.0.0.0/0", "203.0.113.9", true],
		["10.0.0.0/8", "11.0.0.1", false],
		["2001:4860:4801:10::/64", "2001:4860:4801:10::1", true],
		[
			"2001:4860:4801:10::/64",
			"2001:4860:4801:10:ffff:ffff:ffff:ffff",
			true,
		],
		["2001:4860:4801:10::/64", "2001:4860:4801:11::1", false],
		["2600:1f28:365:80b0::/60", "2600:1f28:365:80bf:1:2:3:4", true],
		["2600:1f28:365:80b0::/60", "2600:1f28:365:80c0::", false],
		["::/0", "2001:db8::1", true],
		["2001:db8::/32", "2001:DB8:0:0:0:0:0:1", true],
		// Families never match each other
		["0.0.0.0/0", "2001:db8::1", false],
		["::/0", "203.0.113.9", false],
		// IPv4-mapped IPv6 is treated as IPv4
		["203.0.113.0/24", "::ffff:203.0.113.9", true],
		["::ffff:203.0.113.0/120", "203.0.113.9", true],
	])("%s contains %s → %p", (cidr, ip, expected) => {
		expect(inCidr(cidr, ip)).toBe(expected);
	});

	test.each([
		"",
		"1.2.3",
		"1.2.3.4.5",
		"256.1.1.1",
		"1.2.3.-1",
		"a.b.c.d",
		"1:2:3:4:5:6:7:8:9",
		"1::2::3",
		"2001:db8::g",
		"not an ip",
	])("rejects IP %p", ip => {
		expect(parseIp(ip)).toBeNull();
	});

	test.each(["1.2.3.4/33", "2001:db8::/129", "1.2.3.4/x", "1.2.3.4/8/8"])(
		"rejects CIDR %p",
		cidr => {
			expect(parseCidr(cidr)).toBeNull();
		}
	);

	test("parses fully expanded and zone-scoped IPv6", () => {
		expect(parseIp("2001:0db8:0000:0000:0000:0000:0000:0001")).toEqual(
			parseIp("2001:db8::1")
		);
		expect(parseIp("fe80::1%eth0")).toEqual(parseIp("fe80::1"));
		expect(parseIp("::")?.value).toBe(0n);
	});
});

describe("parseRangeFile", () => {
	test("reads ipv4Prefix and ipv6Prefix entries", () => {
		const cidrs = parseRangeFile(
			JSON.stringify({
				creationTime: "2026-12-01T00:00:00Z",
				prefixes: [
					{ ipv4Prefix: "20.171.206.0/24" },
					{ ipv6Prefix: "2001:4860:4801:10::/64", scope: "x" },
				],
			})
		);
		expect(cidrs.map(c => [c.version, c.bits])).toEqual([
			[4, 24],
			[6, 64],
		]);
	});

	test.each([
		[{ ipv4Prefix: "40.77.167.0/24/" }],
		[{ ipv4Prefix: "garbage" }],
		[{ other: "x" }],
		[null],
	])("one bad entry (%p) rejects the whole file", bad => {
		expect(
			parseRangeFile(
				JSON.stringify({
					prefixes: [{ ipv4Prefix: "157.55.39.0/24" }, bad],
				})
			)
		).toEqual([]);
	});

	test('a list with a bad entry verifies as "" rather than "false"', async () => {
		resetRangeMemo();
		const url = RANGE_SOURCES.bing[0];
		const deps: BotDeps = {
			fetch: (async () =>
				new Response(
					JSON.stringify({
						prefixes: [
							{ ipv4Prefix: "157.55.39.0/24" },
							{ ipv4Prefix: "40.77.167.0/24/" },
						],
					})
				)) as unknown as typeof fetch,
		};
		expect(url).toContain("bingbot.json");
		expect(await verifyIp("40.77.167.5", "bing", deps)).toBe("");
	});

	test.each(["", "not json", "[]", "{}", '{"prefixes":"x"}'])(
		"%p → []",
		text => {
			expect(parseRangeFile(text)).toEqual([]);
		}
	);
});

// --- verification -----------------------------------------------------------

const rangeFile = (...prefixes: string[]) =>
	JSON.stringify({
		prefixes: prefixes.map(p =>
			p.includes(":") ? { ipv6Prefix: p } : { ipv4Prefix: p }
		),
	});

function fakeDeps(files: Record<string, string | number>) {
	const calls: string[] = [];
	const store = new Map<string, Response>();
	const puts: { key: string; cacheControl: string | null }[] = [];
	const cache: RangeCache = {
		async match(key) {
			return store.get(key)?.clone();
		},
		async put(key, res) {
			puts.push({ key, cacheControl: res.headers.get("cache-control") });
			store.set(key, res);
		},
	};
	const deps: BotDeps = {
		fetch: (async (input: RequestInfo | URL) => {
			const url = String(input);
			calls.push(url);
			const body = files[url];
			if (body === undefined) throw new Error(`unexpected ${url}`);
			if (typeof body === "number") {
				return new Response("err", { status: body });
			}
			return new Response(body, { status: 200 });
		}) as typeof fetch,
		cache,
	};
	return { deps, calls, store, puts };
}

const GPTBOT_URL = RANGE_SOURCES["openai-gptbot"][0];
const ANTHROPIC_URL = RANGE_SOURCES.anthropic[0];

describe("verifyIp", () => {
	beforeEach(() => resetRangeMemo());

	test("true inside, false outside the published ranges", async () => {
		const { deps } = fakeDeps({
			[GPTBOT_URL]: rangeFile("20.171.206.0/24", "2603:1030::/32"),
		});
		expect(await verifyIp("20.171.206.10", "openai-gptbot", deps)).toBe(
			"true"
		);
		expect(await verifyIp("2603:1030:7::1", "openai-gptbot", deps)).toBe(
			"true"
		);
		expect(await verifyIp("198.51.100.1", "openai-gptbot", deps)).toBe(
			"false"
		);
	});

	test('"" when there is no usable IP', async () => {
		const { deps, calls } = fakeDeps({});
		expect(await verifyIp(null, "openai-gptbot", deps)).toBe("");
		expect(await verifyIp("garbage", "openai-gptbot", deps)).toBe("");
		expect(calls).toEqual([]);
	});

	test('"" when the list cannot be loaded', async () => {
		const { deps } = fakeDeps({ [GPTBOT_URL]: 503 });
		expect(await verifyIp("20.171.206.10", "openai-gptbot", deps)).toBe("");
	});

	test('"" when the list is empty or malformed', async () => {
		const { deps } = fakeDeps({ [GPTBOT_URL]: "<html>" });
		expect(await verifyIp("20.171.206.10", "openai-gptbot", deps)).toBe("");
	});

	test("checks every file of a multi-file set", async () => {
		const [a, b, c] = RANGE_SOURCES["google-user"];
		const { deps } = fakeDeps({
			[a]: rangeFile("192.0.2.0/24"),
			[b]: rangeFile("2001:db8::/32"),
			[c]: rangeFile("198.51.100.0/24"),
		});
		expect(await verifyIp("198.51.100.5", "google-user", deps)).toBe(
			"true"
		);
		expect(await verifyIp("2001:db8::5", "google-user", deps)).toBe("true");
		expect(await verifyIp("203.0.113.5", "google-user", deps)).toBe(
			"false"
		);
	});

	test('a partially loaded set can say "true" but never "false"', async () => {
		const [a, b, c] = RANGE_SOURCES["google-user"];
		const { deps } = fakeDeps({
			[a]: rangeFile("192.0.2.0/24"),
			[b]: 500,
			[c]: rangeFile("198.51.100.0/24"),
		});
		expect(await verifyIp("198.51.100.5", "google-user", deps)).toBe(
			"true"
		);
		expect(await verifyIp("203.0.113.5", "google-user", deps)).toBe("");
	});

	test("caches lists for a day via the Cache API and memoises per isolate", async () => {
		const { deps, calls, puts } = fakeDeps({
			[GPTBOT_URL]: rangeFile("20.171.206.0/24"),
		});
		await verifyIp("20.171.206.10", "openai-gptbot", deps);
		await verifyIp("20.171.206.11", "openai-gptbot", deps);
		expect(calls).toEqual([GPTBOT_URL]);
		expect(puts).toEqual([
			{ key: GPTBOT_URL, cacheControl: `max-age=${RANGE_TTL_SECONDS}` },
		]);

		// A fresh isolate reads the cached copy instead of refetching.
		resetRangeMemo();
		expect(await verifyIp("20.171.206.12", "openai-gptbot", deps)).toBe(
			"true"
		);
		expect(calls).toEqual([GPTBOT_URL]);
	});

	test("refetches after the memo expires", async () => {
		let now = 0;
		const { deps, calls, store } = fakeDeps({
			[GPTBOT_URL]: rangeFile("20.171.206.0/24"),
		});
		deps.now = () => now;
		await verifyIp("20.171.206.10", "openai-gptbot", deps);
		store.clear(); // the Cache API entry has expired too
		now += RANGE_TTL_SECONDS * 1000 + 1;
		await verifyIp("20.171.206.10", "openai-gptbot", deps);
		expect(calls).toEqual([GPTBOT_URL, GPTBOT_URL]);
	});

	test("works without a cache", async () => {
		const { deps } = fakeDeps({
			[ANTHROPIC_URL]: rangeFile("216.73.216.0/22"),
		});
		delete deps.cache;
		expect(await verifyIp("216.73.219.1", "anthropic", deps)).toBe("true");
	});
});

describe("isDatacenterAsn", () => {
	test.each([
		["16509", true],
		["14618", true],
		["8075", true],
		["15169", true],
		["396982", true],
		["31898", true],
		["14061", true],
		["24940", true],
		["16276", true],
		["63949", true],
		["20473", true],
		["45102", true],
		["132203", true],
		["32934", true],
		["51167", true],
		["12876", true],
		["60781", true],
		// Hosting and scanner networks seen probing the site
		...[
			48090, 22168, 213412, 8560, 214783, 209413, 18779, 218785, 62874,
			138915, 64286, 214996, 59253, 201814, 154896, 49581, 212286, 53107,
			210558, 20278, 30860, 403005,
		].map(asn => [String(asn), true] as [string, boolean]),
		// Transit (Hurricane Electric, Cogent) and VPN/proxy infrastructure
		// (M247, code200) stay out on purpose
		["6939", false],
		["174", false],
		["9009", false],
		["393886", false],
		["395954", false],
		["47007", false],
		// Consumer ISPs, Cloudflare WARP, empty and junk
		["7922", false],
		["7018", false],
		["13335", false],
		["", false],
		["AS16509", false],
	])("%p → %p", (asn, expected) => {
		expect(isDatacenterAsn(asn)).toBe(expected);
	});
});

describe("classifyClient", () => {
	beforeEach(() => resetRangeMemo());
	const CHROME =
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

	test("a browser UA on a residential ASN is human", async () => {
		const { deps, calls } = fakeDeps({});
		expect(
			await classifyClient(
				{ userAgent: CHROME, asn: "7922", ip: "198.51.100.1" },
				deps
			)
		).toEqual({
			name: "",
			operator: "",
			category: "",
			verified: "",
			datacenter: false,
		});
		expect(calls).toEqual([]);
	});

	test("a browser UA on a hosting ASN is datacenter traffic", async () => {
		const { deps } = fakeDeps({});
		expect(
			await classifyClient(
				{ userAgent: CHROME, asn: "16509", ip: "3.5.140.2" },
				deps
			)
		).toEqual({
			name: "",
			operator: "",
			category: "datacenter",
			verified: "",
			datacenter: true,
		});
	});

	test("a verified ClaudeBot", async () => {
		const { deps } = fakeDeps({
			[ANTHROPIC_URL]: rangeFile("216.73.216.0/22"),
		});
		expect(
			await classifyClient(
				{
					userAgent: compat("ClaudeBot/1.0"),
					asn: "396982",
					ip: "216.73.216.40",
				},
				deps
			)
		).toEqual({
			name: "ClaudeBot",
			operator: "Anthropic",
			category: "ai_training",
			verified: "true",
			datacenter: true,
		});
	});

	test("a spoofed GPTBot from outside OpenAI's ranges", async () => {
		const { deps } = fakeDeps({
			[GPTBOT_URL]: rangeFile("20.171.206.0/24"),
		});
		const got = await classifyClient(
			{
				userAgent: compat("GPTBot/1.3"),
				asn: "7922",
				ip: "198.51.100.1",
			},
			deps
		);
		expect(got.name).toBe("GPTBot");
		expect(got.verified).toBe("false");
	});

	test('bots without published ranges stay ""', async () => {
		const { deps, calls } = fakeDeps({});
		const got = await classifyClient(
			{
				userAgent: "meta-externalagent/1.1",
				asn: "32934",
				ip: "57.141.0.1",
			},
			deps
		);
		expect(got.verified).toBe("");
		expect(got.datacenter).toBe(true);
		expect(calls).toEqual([]);
	});

	test("the IP never appears in the result", async () => {
		const { deps } = fakeDeps({
			[GPTBOT_URL]: rangeFile("20.171.206.0/24"),
		});
		const got = await classifyClient(
			{
				userAgent: compat("GPTBot/1.3"),
				asn: "8075",
				ip: "20.171.206.99",
			},
			deps
		);
		expect(JSON.stringify(got)).not.toContain("20.171.206.99");
	});
});

describe("isProbePath", () => {
	test.each([
		"/.git/config",
		"/.git/HEAD",
		"/console/.git/config",
		"/.svn/entries",
		"/.hg/store",
		"/.env",
		"/.env.production",
		"/api/.env.local",
		"/.aws/credentials",
		"/.ssh/id_rsa",
		"/.DS_Store",
		"/@fs/proc/self/environ",
		"/vite/@fs/proc/self/environ",
		"/admin/@fs/etc/passwd",
		"/wp-login.php",
		"/wp-admin/",
		"/wp-json/wp/v2/users",
		"/wp-json/gravitysmtp/v1/tests/mock-data",
		"/blog/wp-includes/wlwmanifest.xml",
		"/xmlrpc.php",
		"/index.php",
		"/index.php/foo",
		"/cgi-bin/luci",
		"/phpMyAdmin/",
		"/actuator/env",
		"/server-status",
		"/debug/default/view",
		"/telescope/requests",
		"/__proxy/x",
		"/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php",
		"/.well-known/stripe/",
		"/.well-known/security.txt",
	])("%s is a probe", path => {
		expect(isProbePath(path)).toBe(true);
	});

	test.each([
		"/",
		"/index.html",
		"/about",
		"/projects/env-loader",
		"/gitops",
		"/debugging-notes",
		"/telescopes",
		"/wp",
	])("%s is not a probe", path => {
		expect(isProbePath(path)).toBe(false);
	});
});

describe("classifyHit", () => {
	const DATACENTER = {
		...HUMAN,
		category: "datacenter" as const,
		datacenter: true,
	};
	const GOOGLEBOT = {
		name: "Googlebot",
		operator: "Google",
		category: "search" as const,
		verified: "true" as const,
		datacenter: true,
	};
	const PROBE = {
		name: "path-probe",
		operator: "",
		category: "scanner",
		verified: "",
	};

	test("a human on a probe path is a scanner", () => {
		expect(classifyHit(HUMAN, "/.git/config", 200)).toEqual({
			...PROBE,
			datacenter: false,
		});
	});

	test("a human on / with 200 stays human", () => {
		expect(classifyHit(HUMAN, "/", 200)).toEqual(HUMAN);
	});

	test("a 404 on an ordinary-looking path is a scanner", () => {
		expect(classifyHit(HUMAN, "/workspaces/foo", 404)).toEqual({
			...PROBE,
			datacenter: false,
		});
	});

	test("datacenter traffic on a probe path keeps net.datacenter", () => {
		expect(classifyHit(DATACENTER, "/@fs/proc/self/environ", 404)).toEqual({
			...PROBE,
			datacenter: true,
		});
	});

	test("datacenter traffic on a real page stays datacenter", () => {
		expect(classifyHit(DATACENTER, "/", 200)).toEqual(DATACENTER);
	});

	test("a User-Agent bot keeps its classification on a probe path or 404", () => {
		expect(classifyHit(GOOGLEBOT, "/.git/config", 404)).toEqual(GOOGLEBOT);
		expect(classifyHit(GOOGLEBOT, "/missing", 404)).toEqual(GOOGLEBOT);
	});
});
