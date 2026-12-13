/**
 * Bot and AI-agent classification shared by the beacon collector
 * (functions/api/collect.ts) and the server-side hit logger
 * (functions/_middleware.ts).
 *
 * - The User-Agent is matched against a table of known crawler, fetcher and
 *   tool tokens and reduced to a canonical name, operator and category. Only
 *   those derived values leave this module; the full User-Agent never does.
 * - A claimed bot is verified by checking the client IP against the
 *   operator's officially published crawler IP ranges, fetched lazily and
 *   cached with the Cache API for about a day. The IP is used for nothing
 *   else and is never returned.
 * - Traffic with no bot User-Agent from a hosting/cloud ASN is classified as
 *   `datacenter`.
 * - For server-side `hit` events only, a client with no bot User-Agent that
 *   requests a known probe path or gets a 404 is reclassified as `scanner`
 *   (`path-probe`) by `classifyHit`.
 */

export type BotCategory =
	| ""
	| "ai_training"
	| "ai_search"
	| "ai_assistant"
	| "search"
	| "social"
	| "seo"
	| "monitor"
	| "scanner"
	| "headless"
	| "other"
	| "datacenter";

/** "true"/"false" when checked against published ranges, "" when not. */
export type BotVerified = "" | "true" | "false";

export interface BotInfo {
	/** Canonical bot name; "" for humans and datacenter traffic. */
	name: string;
	/** Company operating the bot; "" when unknown. */
	operator: string;
	/** "" for humans. */
	category: BotCategory;
	verified: BotVerified;
	/** Whether the client's ASN is a known hosting/cloud network. */
	datacenter: boolean;
}

export const HUMAN: BotInfo = {
	name: "",
	operator: "",
	category: "",
	verified: "",
	datacenter: false,
};

// ---------------------------------------------------------------------------
// Published crawler IP ranges
// ---------------------------------------------------------------------------

const GOOGLE_RANGES =
	"https://developers.google.com/static/search/apis/ipranges/";

/**
 * Official IP range lists, keyed by range set. Every file uses the
 * `{ prefixes: [{ ipv4Prefix | ipv6Prefix }] }` shape popularised by Google.
 */
export const RANGE_SOURCES = {
	"openai-gptbot": ["https://openai.com/gptbot.json"],
	"openai-chatgpt-user": ["https://openai.com/chatgpt-user.json"],
	"openai-searchbot": ["https://openai.com/searchbot.json"],
	// One list covers ClaudeBot, Claude-User and Claude-SearchBot.
	anthropic: ["https://claude.com/crawling/bots.json"],
	"perplexity-bot": ["https://www.perplexity.ai/perplexitybot.json"],
	"perplexity-user": ["https://www.perplexity.ai/perplexity-user.json"],
	"google-common": [`${GOOGLE_RANGES}googlebot.json`],
	"google-special": [`${GOOGLE_RANGES}special-crawlers.json`],
	"google-user": [
		`${GOOGLE_RANGES}user-triggered-fetchers.json`,
		`${GOOGLE_RANGES}user-triggered-fetchers-google.json`,
		`${GOOGLE_RANGES}user-triggered-agents.json`,
	],
	bing: ["https://www.bing.com/toolbox/bingbot.json"],
	apple: ["https://search.developer.apple.com/applebot.json"],
	duckduckbot: ["https://duckduckgo.com/duckduckbot.json"],
	duckassistbot: ["https://duckduckgo.com/duckassistbot.json"],
	commoncrawl: ["https://index.commoncrawl.org/ccbot.json"],
	mistral: ["https://mistral.ai/mistralai-user-ips.json"],
} as const satisfies Record<string, readonly string[]>;

export type RangeSet = keyof typeof RANGE_SOURCES;

// ---------------------------------------------------------------------------
// User-Agent table
// ---------------------------------------------------------------------------

interface BotRule {
	name: string;
	operator: string;
	category: Exclude<BotCategory, "" | "datacenter">;
	pattern: RegExp;
	ranges?: RangeSet;
}

const rule = (
	name: string,
	operator: string,
	category: BotRule["category"],
	pattern: RegExp,
	ranges?: RangeSet
): BotRule => ({ name, operator, category, pattern, ranges });

/**
 * First match wins, so more specific tokens come before ones they contain
 * (e.g. Google's special fetchers before "Googlebot", "Claude-SearchBot"
 * before the generic fallback).
 */
export const BOT_RULES: readonly BotRule[] = [
	// AI: OpenAI
	rule(
		"ChatGPT-User",
		"OpenAI",
		"ai_assistant",
		/ChatGPT-User/i,
		"openai-chatgpt-user"
	),
	rule(
		"OAI-SearchBot",
		"OpenAI",
		"ai_search",
		/OAI-SearchBot/i,
		"openai-searchbot"
	),
	rule("GPTBot", "OpenAI", "ai_training", /GPTBot/i, "openai-gptbot"),
	// AI: Anthropic
	rule(
		"Claude-User",
		"Anthropic",
		"ai_assistant",
		/Claude-User/i,
		"anthropic"
	),
	rule(
		"Claude-SearchBot",
		"Anthropic",
		"ai_search",
		/Claude-SearchBot/i,
		"anthropic"
	),
	rule("ClaudeBot", "Anthropic", "ai_training", /ClaudeBot/i, "anthropic"),
	rule("Claude-Web", "Anthropic", "ai_assistant", /Claude-Web/i, "anthropic"),
	rule(
		"anthropic-ai",
		"Anthropic",
		"ai_training",
		/anthropic-ai/i,
		"anthropic"
	),
	// AI: Perplexity
	rule(
		"Perplexity-User",
		"Perplexity",
		"ai_assistant",
		/Perplexity-User/i,
		"perplexity-user"
	),
	rule(
		"PerplexityBot",
		"Perplexity",
		"ai_search",
		/PerplexityBot/i,
		"perplexity-bot"
	),
	// AI: Google (before Googlebot)
	rule(
		"Google-Agent",
		"Google",
		"ai_assistant",
		/Google-Agent/i,
		"google-user"
	),
	rule(
		"Google-GeminiNotebook",
		"Google",
		"ai_assistant",
		/Google-(GeminiNotebook|NotebookLM)/i,
		"google-user"
	),
	rule(
		"Google-CloudVertexBot",
		"Google",
		"ai_search",
		/Google-CloudVertexBot/i,
		"google-common"
	),
	// AI: Amazon
	rule("Amzn-SearchBot", "Amazon", "ai_search", /Amzn-SearchBot/i),
	rule("Amzn-User", "Amazon", "ai_assistant", /Amzn-User/i),
	rule("Amazonbot", "Amazon", "ai_training", /Amazonbot/i),
	// AI: Meta
	rule("meta-externalagent", "Meta", "ai_training", /meta-externalagent/i),
	rule(
		"meta-externalfetcher",
		"Meta",
		"ai_assistant",
		/meta-externalfetcher/i
	),
	rule("meta-webindexer", "Meta", "ai_search", /meta-webindexer/i),
	// AI: others
	rule("Bytespider", "ByteDance", "ai_training", /Bytespider/i),
	rule("CCBot", "Common Crawl", "ai_training", /CCBot/i, "commoncrawl"),
	rule(
		"DuckAssistBot",
		"DuckDuckGo",
		"ai_search",
		/DuckAssistBot/i,
		"duckassistbot"
	),
	rule(
		"MistralAI-User",
		"Mistral",
		"ai_assistant",
		/MistralAI-User/i,
		"mistral"
	),
	rule(
		"cohere-training-data-crawler",
		"Cohere",
		"ai_training",
		/cohere-training-data-crawler/i
	),
	rule("cohere-ai", "Cohere", "ai_assistant", /cohere-ai/i),
	rule("YouBot", "You.com", "ai_search", /YouBot/i),
	rule("Diffbot", "Diffbot", "ai_training", /Diffbot/i),
	rule("AI2Bot", "Ai2", "ai_training", /AI2Bot/i),
	rule("Timpibot", "Timpi", "ai_training", /Timpibot/i),
	rule("PanguBot", "Huawei", "ai_training", /PanguBot/i),
	rule("ImagesiftBot", "Hive", "ai_training", /ImagesiftBot/i),
	rule("omgili", "Webz.io", "ai_training", /omgili/i),

	// Google crawlers and fetchers (before the generic Googlebot token)
	rule(
		"AdsBot-Google",
		"Google",
		"other",
		/AdsBot-Google/i,
		"google-special"
	),
	rule(
		"Mediapartners-Google",
		"Google",
		"other",
		/Mediapartners-Google/i,
		"google-special"
	),
	rule(
		"Google-Safety",
		"Google",
		"other",
		/Google-Safety/i,
		"google-special"
	),
	rule(
		"Google-InspectionTool",
		"Google",
		"other",
		/Google-InspectionTool/i,
		"google-common"
	),
	rule(
		"Storebot-Google",
		"Google",
		"search",
		/Storebot-Google/i,
		"google-common"
	),
	rule("GoogleOther", "Google", "other", /GoogleOther/i, "google-common"),
	rule(
		"Google-Read-Aloud",
		"Google",
		"other",
		/Google-Read-Aloud/i,
		"google-user"
	),
	rule(
		"Google-Site-Verification",
		"Google",
		"other",
		/Google-Site-Verification/i,
		"google-user"
	),
	rule(
		"FeedFetcher-Google",
		"Google",
		"other",
		/FeedFetcher-Google/i,
		"google-user"
	),
	rule("APIs-Google", "Google", "other", /APIs-Google/i, "google-user"),
	rule("GoogleImageProxy", "Google", "other", /GoogleImageProxy/i),
	// Lighthouse also runs locally, so its IP is not checked.
	rule(
		"Chrome-Lighthouse",
		"Google",
		"monitor",
		/Chrome-Lighthouse|Lighthouse/i
	),
	rule("Googlebot", "Google", "search", /Googlebot/i, "google-common"),

	// Search engines
	rule("Bingbot", "Microsoft", "search", /bingbot|msnbot|adidxbot/i, "bing"),
	rule("BingPreview", "Microsoft", "social", /BingPreview/i),
	rule("Applebot", "Apple", "search", /Applebot/i, "apple"),
	rule("DuckDuckBot", "DuckDuckGo", "search", /DuckDuckBot/i, "duckduckbot"),
	rule(
		"YandexBot",
		"Yandex",
		"search",
		/Yandex\w*Bot|YandexImages|YandexRender/i
	),
	rule("Baiduspider", "Baidu", "search", /Baiduspider/i),
	rule("PetalBot", "Huawei", "search", /PetalBot/i),
	rule("Slurp", "Yahoo", "search", /Slurp/i),
	rule("SeznamBot", "Seznam", "search", /SeznamBot/i),
	rule("Yeti", "Naver", "search", /\bYeti\//),
	rule("Sogou", "Sogou", "search", /Sogou[\w ]*spider/i),
	rule("Qwantbot", "Qwant", "search", /Qwant(bot|ify)/i),
	rule("MojeekBot", "Mojeek", "search", /MojeekBot/i),
	rule("coccocbot", "Coc Coc", "search", /coccocbot/i),

	// Social link previews
	rule(
		"facebookexternalhit",
		"Meta",
		"social",
		/facebookexternalhit|Facebot/i
	),
	rule("WhatsApp", "Meta", "social", /WhatsApp/i),
	rule("Twitterbot", "X", "social", /Twitterbot/i),
	rule("LinkedInBot", "LinkedIn", "social", /LinkedInBot/i),
	rule("Slackbot", "Slack", "social", /Slackbot|Slack-ImgProxy/i),
	rule("Discordbot", "Discord", "social", /Discordbot/i),
	rule("TelegramBot", "Telegram", "social", /TelegramBot/i),
	rule("redditbot", "Reddit", "social", /redditbot/i),
	rule("Pinterestbot", "Pinterest", "social", /Pinterestbot/i),
	rule("SkypeUriPreview", "Microsoft", "social", /SkypeUriPreview/i),
	rule("Bluesky", "Bluesky", "social", /Bluesky|Cardyb/i),
	rule("Mastodon", "", "social", /Mastodon/i),
	rule("Iframely", "Iframely", "social", /Iframely/i),
	rule("Embedly", "Embedly", "social", /Embedly/i),
	rule("vkShare", "VK", "social", /vkShare/i),

	// SEO tools
	rule("AhrefsBot", "Ahrefs", "seo", /Ahrefs(Bot|SiteAudit)/i),
	rule("SemrushBot", "Semrush", "seo", /SemrushBot|SiteAuditBot/i),
	rule("MJ12bot", "Majestic", "seo", /MJ12bot/i),
	rule("DotBot", "Moz", "seo", /DotBot|rogerbot/i),
	rule("Screaming Frog", "Screaming Frog", "seo", /Screaming Frog/i),
	rule("BLEXBot", "WebMeUp", "seo", /BLEXBot/i),
	rule("DataForSeoBot", "DataForSEO", "seo", /DataForSeoBot/i),
	rule("serpstatbot", "Serpstat", "seo", /serpstatbot/i),
	rule("Barkrowler", "Babbar", "seo", /Barkrowler/i),
	rule("SeekportBot", "Seekport", "seo", /SeekportBot/i),
	rule("SEOkicks", "SEOkicks", "seo", /SEOkicks/i),
	rule("Sitebulb", "Sitebulb", "seo", /Sitebulb/i),

	// Uptime / performance monitors
	rule("UptimeRobot", "UptimeRobot", "monitor", /UptimeRobot/i),
	rule("Pingdom", "SolarWinds", "monitor", /Pingdom/i),
	rule("StatusCake", "StatusCake", "monitor", /StatusCake/i),
	rule("Site24x7", "Zoho", "monitor", /Site24x7/i),
	rule("Better Stack", "Better Stack", "monitor", /Better ?(Uptime|Stack)/i),
	rule("Datadog Synthetics", "Datadog", "monitor", /Datadog/i),
	rule("Checkly", "Checkly", "monitor", /Checkly/i),
	rule("Uptime-Kuma", "", "monitor", /Uptime-Kuma/i),
	rule("Gatus", "", "monitor", /Gatus/i),
	rule("Blackbox Exporter", "", "monitor", /Blackbox Exporter/i),
	rule("Freshping", "Freshworks", "monitor", /Freshping/i),
	rule("NewRelicPinger", "New Relic", "monitor", /NewRelicPinger/i),
	rule("HetrixTools", "HetrixTools", "monitor", /Hetrix/i),
	rule("GTmetrix", "GTmetrix", "monitor", /GTmetrix/i),

	// Internet-wide scanners and attack tools
	rule("CensysInspect", "Censys", "scanner", /CensysInspect/i),
	rule(
		"Expanse",
		"Palo Alto Networks",
		"scanner",
		/Expanse|Palo Alto Networks/i
	),
	rule("InternetMeasurement", "Driftnet", "scanner", /InternetMeasurement/i),
	rule("NetcraftSurveyAgent", "Netcraft", "scanner", /Netcraft/i),
	rule("LeakIX", "LeakIX", "scanner", /l9explore|l9tcpid|LeakIX/i),
	rule("ModatScanner", "Modat", "scanner", /ModatScanner/i),
	rule("zgrab", "", "scanner", /zgrab/i),
	rule("masscan", "", "scanner", /masscan/i),
	rule("Nmap", "", "scanner", /Nmap/i),
	rule("Nuclei", "ProjectDiscovery", "scanner", /Nuclei/i),
	rule("sqlmap", "", "scanner", /sqlmap/i),
	rule("Nikto", "", "scanner", /Nikto/i),
	rule("WPScan", "", "scanner", /WPScan/i),

	// Headless browsers
	rule("HeadlessChrome", "", "headless", /HeadlessChrome/i),
	rule("PhantomJS", "", "headless", /PhantomJS/i),

	// Generic HTTP clients and libraries
	rule("curl", "", "other", /\bcurl\//i),
	rule("Wget", "", "other", /\bWget\//i),
	rule("python-requests", "", "other", /python-requests/i),
	rule("python-httpx", "", "other", /python-httpx/i),
	rule("aiohttp", "", "other", /aiohttp/i),
	rule("Python-urllib", "", "other", /Python-urllib/i),
	rule("Go-http-client", "", "other", /Go-http-client/i),
	rule("okhttp", "", "other", /okhttp/i),
	rule("Apache-HttpClient", "", "other", /Apache-HttpClient/i),
	rule("Java", "", "other", /\bJava\//i),
	rule("axios", "", "other", /axios/i),
	rule("node-fetch", "", "other", /node-fetch|undici/i),
	rule("libwww-perl", "", "other", /libwww-perl/i),
	rule("Scrapy", "", "other", /Scrapy/i),
	rule("PostmanRuntime", "", "other", /PostmanRuntime/i),
];

// Anything else that announces itself as automated. "Cubot" is a phone brand,
// so it is stripped before the generic `bot` token is tested.
const GENERIC_BOT_RE =
	/bot|crawl|spider|scrap|preview|monitor|headless|http-?client|fetcher/i;

/** Classify a User-Agent by token. Pure: no IP, no network. */
export function classifyUserAgentBot(ua: string | null | undefined): {
	name: string;
	operator: string;
	category: BotCategory;
	ranges?: RangeSet;
} {
	const s = (ua ?? "").trim();
	if (s === "") return { name: "empty-ua", operator: "", category: "other" };
	for (const r of BOT_RULES) {
		if (r.pattern.test(s)) {
			return {
				name: r.name,
				operator: r.operator,
				category: r.category,
				ranges: r.ranges,
			};
		}
	}
	if (GENERIC_BOT_RE.test(s.replace(/cubot/gi, ""))) {
		return { name: "unknown-bot", operator: "", category: "other" };
	}
	return { name: "", operator: "", category: "" };
}

// ---------------------------------------------------------------------------
// Datacenter ASNs
// ---------------------------------------------------------------------------

/**
 * Hosting/cloud networks where a real person browsing is rare, plus
 * internet-wide research scanners. Hand-maintained: add a network only after
 * confirming its holder is a hosting provider or scanner, not an eyeball ISP.
 * Consumer ISPs, Cloudflare (WARP), VPN-heavy carriers (M247, Datacamp,
 * code200) and transit networks (Hurricane Electric, Cogent) are deliberately
 * left out so privacy-conscious humans are not counted as bots.
 */
export const DATACENTER_ASNS: ReadonlyMap<number, string> = new Map([
	[16509, "Amazon AWS"],
	[14618, "Amazon AWS"],
	[8987, "Amazon AWS"],
	[8075, "Microsoft Azure"],
	[15169, "Google"],
	[396982, "Google Cloud"],
	[19527, "Google"],
	[31898, "Oracle Cloud"],
	[14061, "DigitalOcean"],
	[24940, "Hetzner"],
	[213230, "Hetzner Cloud"],
	[16276, "OVH"],
	[63949, "Akamai Linode"],
	[20473, "Vultr"],
	[45102, "Alibaba Cloud"],
	[37963, "Alibaba Cloud"],
	[132203, "Tencent Cloud"],
	[45090, "Tencent Cloud"],
	[32934, "Meta"],
	[51167, "Contabo"],
	[12876, "Scaleway"],
	[60781, "Leaseweb"],
	[16265, "Leaseweb"],
	[28753, "Leaseweb"],
	[30633, "Leaseweb"],
	[136907, "Huawei Cloud"],
	[36351, "IBM Cloud"],
	[27357, "Rackspace"],
	[54825, "Equinix Metal"],
	[40509, "Fly.io"],
	[36352, "ColoCrossing"],
	[8100, "QuadraNet"],
	[40676, "Psychz"],
	[53667, "FranTech"],
	[54290, "Hostwinds"],
	[47583, "Hostinger"],
	[197540, "netcup"],
	[49505, "Selectel"],
	[9123, "Timeweb"],
	[210644, "Aeza"],
	[36007, "Kamatera"],
	[199524, "G-Core Labs"],
	[8560, "IONOS"],
	[214996, "netcup"],
	[59253, "Leaseweb Asia Pacific"],
	[48090, "Techoff SRV"],
	[214783, "DedicatedNodes"],
	[209413, "Dedik Services"],
	[18779, "EGIHosting"],
	[218785, "TC Datacenter"],
	[62874, "Web2Objects"],
	[138915, "Kaopu Cloud HK"],
	[64286, "LogicWeb"],
	[201814, "MEVSPACE"],
	[154896, "Griya Cloud Server"],
	[49581, "Tube-Hosting"],
	[212286, "LonConnect"],
	[53107, "EVEO"],
	[210558, "1337 Services"],
	[20278, "Nexeon"],
	[30860, "Virtual Systems"],
	[403005, "Blatant (Ghosty Networks)"],
	// Internet-wide research scanners
	[22168, "Shadowserver"],
	[213412, "ONYPHE"],
]);

export function isDatacenterAsn(asn: string): boolean {
	if (!/^\d+$/.test(asn)) return false;
	return DATACENTER_ASNS.has(Number(asn));
}

// ---------------------------------------------------------------------------
// Path probes (hit events only)
// ---------------------------------------------------------------------------

/**
 * Paths that only vulnerability scanners and secret harvesters request:
 * VCS metadata, dotfiles holding credentials, Vite dev-server file reads,
 * WordPress/PHP endpoints and framework debug consoles. Matched anywhere in
 * the lower-cased path, because scanners prefix them freely (`/console/`,
 * `/vite/`, `/admin/`, …). The site serves nothing under `/.well-known/`, so
 * the whole prefix is listed; add an exception here if it ever does.
 */
export const PROBE_PATH_PATTERNS: readonly RegExp[] = [
	/\/\.(?:git|svn|hg|aws|ssh)(?:\/|$)/,
	/\/\.env/,
	/\/\.ds_store(?:\/|$)/,
	/\/@fs\//,
	/\/wp-/,
	/\/xmlrpc/,
	/\.php(?:\/|$)/,
	/\/cgi-bin(?:\/|$)/,
	/\/phpmyadmin/,
	/\/actuator(?:\/|$)/,
	/\/server-status(?:\/|$)/,
	/\/debug\//,
	/\/telescope(?:\/|$)/,
	/\/__proxy/,
	/\/vendor\/phpunit/,
	/\/\.well-known\//,
];

export function isProbePath(path: string): boolean {
	const p = path.toLowerCase();
	return PROBE_PATH_PATTERNS.some(re => re.test(p));
}

/**
 * Refine a `hit` classification with the request path and response status.
 * A client the User-Agent table did not match (human or `datacenter`) that
 * requests a probe path or gets a 404 is a `scanner` named `path-probe`:
 * real visitors reach the site's pages, not missing ones. `datacenter` is
 * kept as is, and clients matched by User-Agent are returned unchanged.
 * Beacon events never go through this; they run JS and keep `classifyClient`.
 */
export function classifyHit(
	bot: BotInfo,
	path: string,
	status: number
): BotInfo {
	if (bot.category !== "" && bot.category !== "datacenter") return bot;
	if (status !== 404 && !isProbePath(path)) return bot;
	return {
		name: "path-probe",
		operator: "",
		category: "scanner",
		verified: "",
		datacenter: bot.datacenter,
	};
}

// ---------------------------------------------------------------------------
// IP / CIDR matching
// ---------------------------------------------------------------------------

export interface ParsedIp {
	version: 4 | 6;
	value: bigint;
}

export interface Cidr extends ParsedIp {
	bits: number;
}

function parseIpv4(s: string): bigint | null {
	const parts = s.split(".");
	if (parts.length !== 4) return null;
	let value = 0n;
	for (const p of parts) {
		if (!/^\d{1,3}$/.test(p)) return null;
		const n = Number(p);
		if (n > 255) return null;
		value = (value << 8n) | BigInt(n);
	}
	return value;
}

function parseIpv6(s: string): bigint | null {
	if (!/^[0-9a-fA-F:.]+$/.test(s)) return null;
	const halves = s.split("::");
	if (halves.length > 2) return null;
	const groups = (part: string): number[] | null => {
		if (part === "") return [];
		const out: number[] = [];
		const items = part.split(":");
		for (let i = 0; i < items.length; i++) {
			const item = items[i];
			if (i === items.length - 1 && item.includes(".")) {
				const v4 = parseIpv4(item);
				if (v4 === null) return null;
				out.push(Number(v4 >> 16n), Number(v4 & 0xffffn));
			} else if (/^[0-9a-fA-F]{1,4}$/.test(item)) {
				out.push(parseInt(item, 16));
			} else {
				return null;
			}
		}
		return out;
	};
	const head = groups(halves[0]);
	const tail = halves.length === 2 ? groups(halves[1]) : [];
	if (head === null || tail === null) return null;
	let all: number[];
	if (halves.length === 2) {
		const fill = 8 - head.length - tail.length;
		if (fill < 1) return null;
		all = [...head, ...new Array<number>(fill).fill(0), ...tail];
	} else {
		all = head;
	}
	if (all.length !== 8) return null;
	return all.reduce((acc, g) => (acc << 16n) | BigInt(g), 0n);
}

const V4_MAPPED_PREFIX = 0xffffn << 32n;

/** Parse an IPv4 or IPv6 address. IPv4-mapped IPv6 is returned as IPv4. */
export function parseIp(input: string | null | undefined): ParsedIp | null {
	const s = (input ?? "").trim().replace(/%.*$/, "");
	if (s === "") return null;
	if (!s.includes(":")) {
		const v4 = parseIpv4(s);
		return v4 === null ? null : { version: 4, value: v4 };
	}
	const v6 = parseIpv6(s);
	if (v6 === null) return null;
	if (v6 >> 32n === V4_MAPPED_PREFIX >> 32n) {
		return { version: 4, value: v6 & 0xffffffffn };
	}
	return { version: 6, value: v6 };
}

/** Parse "a.b.c.d/n" or "x::/n"; a bare address is a host route. */
export function parseCidr(input: string): Cidr | null {
	const [addr, len, extra] = input.trim().split("/");
	if (extra !== undefined) return null;
	const ip = parseIp(addr);
	if (!ip) return null;
	const max = ip.version === 4 ? 32 : 128;
	// A mapped IPv4 written in IPv6 notation keeps its IPv6 prefix length.
	const v6Mapped = ip.version === 4 && addr.includes(":");
	let bits = max;
	if (len !== undefined) {
		if (!/^\d{1,3}$/.test(len)) return null;
		bits = Number(len) - (v6Mapped ? 96 : 0);
		if (bits < 0 || bits > max) return null;
	}
	return { ...ip, bits };
}

export function cidrContains(cidr: Cidr, ip: ParsedIp): boolean {
	if (cidr.version !== ip.version) return false;
	const shift = BigInt((cidr.version === 4 ? 32 : 128) - cidr.bits);
	return cidr.value >> shift === ip.value >> shift;
}

/**
 * Extract the CIDRs from a published `{ prefixes: [...] }` range file.
 * All-or-nothing: one unparseable entry rejects the whole file (returns []),
 * so a partially read list can never mark a genuine crawler as outside it.
 */
export function parseRangeFile(text: string): Cidr[] {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return [];
	}
	const prefixes = (data as { prefixes?: unknown } | null)?.prefixes;
	if (!Array.isArray(prefixes)) return [];
	const out: Cidr[] = [];
	for (const p of prefixes) {
		if (typeof p !== "object" || p === null) return [];
		const { ipv4Prefix, ipv6Prefix } = p as Record<string, unknown>;
		const raw = typeof ipv4Prefix === "string" ? ipv4Prefix : ipv6Prefix;
		if (typeof raw !== "string") return [];
		const cidr = parseCidr(raw);
		if (!cidr) return [];
		out.push(cidr);
	}
	return out;
}

// ---------------------------------------------------------------------------
// Range loading (Cache API + per-isolate memo)
// ---------------------------------------------------------------------------

/** The subset of the Workers Cache API used here. */
export interface RangeCache {
	match(key: string): Promise<Response | undefined>;
	put(key: string, response: Response): Promise<void>;
}

export interface BotDeps {
	fetch: typeof fetch;
	cache?: RangeCache;
	now?: () => number;
}

export const RANGE_TTL_SECONDS = 86_400;
const FAILURE_RETRY_MS = 5 * 60_000;
const RANGE_FETCH_TIMEOUT_MS = 5_000;
const RANGE_FETCH_UA = "jedwards-site-collector/1.0 (crawler range check)";

const memo = new Map<string, { expires: number; cidrs: Cidr[] | null }>();

/** Test hook: forget everything memoised in this isolate. */
export function resetRangeMemo(): void {
	memo.clear();
}

async function loadSource(url: string, deps: BotDeps): Promise<Cidr[] | null> {
	const now = (deps.now ?? Date.now)();
	const hit = memo.get(url);
	if (hit && hit.expires > now) return hit.cidrs;

	let cidrs: Cidr[] | null = null;
	try {
		const cached = await deps.cache?.match(url);
		if (cached) {
			const parsed = parseRangeFile(await cached.text());
			if (parsed.length > 0) cidrs = parsed;
		}
		if (cidrs === null) {
			const res = await deps.fetch(url, {
				headers: { "User-Agent": RANGE_FETCH_UA },
				signal: AbortSignal.timeout(RANGE_FETCH_TIMEOUT_MS),
			});
			if (res.ok) {
				const text = await res.text();
				const parsed = parseRangeFile(text);
				if (parsed.length > 0) {
					cidrs = parsed;
					await deps.cache
						?.put(
							url,
							new Response(text, {
								headers: {
									"Content-Type": "application/json",
									"Cache-Control": `max-age=${RANGE_TTL_SECONDS}`,
								},
							})
						)
						.catch(() => {});
				}
			}
		}
	} catch {
		cidrs = null;
	}
	memo.set(url, {
		expires: now + (cidrs ? RANGE_TTL_SECONDS * 1000 : FAILURE_RETRY_MS),
		cidrs,
	});
	return cidrs;
}

/**
 * Check an IP against a published range set: "true" inside any loaded list,
 * "false" outside all of them (only when every list in the set loaded), ""
 * when the IP is missing/unparseable or the answer depends on a missing list.
 */
export async function verifyIp(
	ip: string | null | undefined,
	set: RangeSet,
	deps: BotDeps
): Promise<BotVerified> {
	const parsed = parseIp(ip);
	if (!parsed) return "";
	const lists = await Promise.all(
		RANGE_SOURCES[set].map(url => loadSource(url, deps))
	);
	const loaded = lists.filter((l): l is Cidr[] => l !== null);
	if (loaded.length === 0) return "";
	if (loaded.some(l => l.some(c => cidrContains(c, parsed)))) return "true";
	// The IP may sit in a list that failed to load, so only a complete set
	// can prove it is outside the published ranges.
	return loaded.length === lists.length ? "false" : "";
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Classify a request. `ip` (from CF-Connecting-IP) is only compared against
 * published ranges; it is never part of the result.
 */
export async function classifyClient(
	input: { userAgent: string | null; asn: string; ip: string | null },
	deps: BotDeps
): Promise<BotInfo> {
	const datacenter = isDatacenterAsn(input.asn);
	const ua = classifyUserAgentBot(input.userAgent);
	if (ua.category === "") {
		return {
			...HUMAN,
			category: datacenter ? "datacenter" : "",
			datacenter,
		};
	}
	const verified = ua.ranges ? await verifyIp(input.ip, ua.ranges, deps) : "";
	return {
		name: ua.name,
		operator: ua.operator,
		category: ua.category,
		verified,
		datacenter,
	};
}
