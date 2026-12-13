import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type BotDeps, resetRangeMemo } from "../../functions/_lib/bots";
import {
	isDocumentRequest,
	logHit,
	onRequest,
	prefersNoTracking,
} from "../../functions/_middleware";

const ENV = {
	OTLP_INGEST_URL: "https://otlp.example/v1/logs",
	OTLP_INGEST_TOKEN: "t0ken",
};
const CHROME =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BROWSER_ACCEPT =
	"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const GPTBOT =
	"Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.3; +https://openai.com/gptbot)";

const req = (
	path: string,
	headers: Record<string, string> = {},
	method = "GET"
) => new Request(`https://jedwards.cc${path}`, { method, headers });

describe("isDocumentRequest", () => {
	test.each([
		["/", {}, true],
		["/", { accept: BROWSER_ACCEPT, "sec-fetch-dest": "document" }, true],
		["/about", { accept: "*/*" }, true],
		["/index.html", {}, true],
		["/page.HTML", {}, true],
		["/no-such-page", { accept: "text/html" }, true],
		["/", { "sec-fetch-dest": "iframe" }, true],
		// Assets
		["/assets/index-abc123.js", {}, false],
		["/favicon.ico", {}, false],
		["/robots.txt", {}, false],
		["/.env", {}, false],
		["/wp-login.php", {}, false],
		["/", { accept: "image/avif,image/webp,*/*" }, true],
		["/", { accept: "image/avif,image/webp" }, false],
		["/", { accept: "text/css" }, false],
		["/", { accept: "application/json" }, false],
		["/", { "sec-fetch-dest": "image" }, false],
		["/", { "sec-fetch-dest": "empty" }, false],
		// API
		["/api/collect", {}, false],
		["/api", {}, false],
		["/api/contact", { accept: "text/html" }, false],
	])("GET %s %p → %p", (path, headers, expected) => {
		expect(isDocumentRequest(req(path, headers))).toBe(expected);
	});

	test.each(["HEAD", "POST", "OPTIONS"])("skips %s", method => {
		expect(isDocumentRequest(req("/", {}, method))).toBe(false);
	});
});

describe("prefersNoTracking", () => {
	test.each([
		[{ "sec-gpc": "1" }, true],
		[{ dnt: "1" }, true],
		[{ dnt: "0" }, false],
		[{}, false],
	])("%p → %p", (headers, expected) => {
		expect(prefersNoTracking(new Headers(headers))).toBe(expected);
	});
});

interface Sent {
	url: string;
	auth: string | null;
	body: string;
}

function captureDeps(opts: { failOtlp?: boolean } = {}) {
	const sent: Sent[] = [];
	const deps: BotDeps = {
		fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url === ENV.OTLP_INGEST_URL) {
				if (opts.failOtlp) throw new Error("network down");
				sent.push({
					url,
					auth: new Headers(init?.headers).get("authorization"),
					body: String(init?.body),
				});
				return new Response(null, { status: 200 });
			}
			if (url === "https://openai.com/gptbot.json") {
				return new Response(
					JSON.stringify({
						prefixes: [{ ipv4Prefix: "20.171.206.0/24" }],
					})
				);
			}
			throw new Error(`unexpected fetch ${url}`);
		}) as typeof fetch,
	};
	return { deps, sent };
}

const attrsOf = (body: string): Record<string, unknown> => {
	const record = JSON.parse(body).resourceLogs[0].scopeLogs[0].logRecords[0];
	return Object.fromEntries(
		record.attributes.map(
			(a: { key: string; value: Record<string, unknown> }) => [
				a.key,
				Object.values(a.value)[0],
			]
		)
	);
};

const CF = { country: "US", asn: 7922, asOrganization: "Comcast" };

describe("logHit", () => {
	beforeEach(() => resetRangeMemo());

	test("forwards one hit with http.status and the shared attributes", async () => {
		const { deps, sent } = captureDeps();
		const ok = await logHit(
			req("/?utm_source=hn&secret=1", {
				"user-agent": CHROME,
				referer: "https://news.ycombinator.com/item?id=1",
				"accept-language": "en-US,en;q=0.9",
				"cf-connecting-ip": "198.51.100.7",
			}),
			CF,
			200,
			ENV,
			1_700_000_000_000,
			deps
		);
		expect(ok).toBe(true);
		expect(sent).toHaveLength(1);
		expect(sent[0].auth).toBe("Bearer t0ken");
		const attrs = attrsOf(sent[0].body);
		expect(attrs["event.name"]).toBe("hit");
		expect(attrs["url.path"]).toBe("/");
		expect(attrs["http.status"]).toBe("200");
		expect(attrs["referrer.host"]).toBe("news.ycombinator.com");
		expect(attrs["utm.source"]).toBe("hn");
		expect(attrs["client.language"]).toBe("en-US");
		expect(attrs["net.asn"]).toBe("7922");
		expect(attrs["net.datacenter"]).toBe("false");
		expect(attrs["bot"]).toBe(false);
		expect(attrs["bot.category"]).toBe("");
		expect(sent[0].body).not.toContain("198.51.100.7");
		expect(sent[0].body).not.toContain("Macintosh");
		expect(sent[0].body).not.toContain("secret");
	});

	test("classifies and verifies bots", async () => {
		const { deps, sent } = captureDeps();
		await logHit(
			req("/", {
				"user-agent": GPTBOT,
				"cf-connecting-ip": "20.171.206.3",
			}),
			{ asn: 8075 },
			404,
			ENV,
			0,
			deps
		);
		const attrs = attrsOf(sent[0].body);
		expect(attrs["bot"]).toBe(true);
		expect(attrs["bot.name"]).toBe("GPTBot");
		expect(attrs["bot.operator"]).toBe("OpenAI");
		expect(attrs["bot.category"]).toBe("ai_training");
		expect(attrs["bot.verified"]).toBe("true");
		expect(attrs["net.datacenter"]).toBe("true");
		expect(attrs["http.status"]).toBe("404");
		expect(sent[0].body).not.toContain("20.171.206.3");
	});

	test.each([{ "sec-gpc": "1" }, { dnt: "1" }])(
		"skips humans that send %p",
		async headers => {
			const { deps, sent } = captureDeps();
			const ok = await logHit(
				req("/", { "user-agent": CHROME, ...headers }),
				CF,
				200,
				ENV,
				0,
				deps
			);
			expect(ok).toBe(false);
			expect(sent).toHaveLength(0);
		}
	);

	test("still logs bots and datacenter clients that send GPC/DNT", async () => {
		const { deps, sent } = captureDeps();
		await logHit(
			req("/", { "user-agent": "curl/8.5.0", "sec-gpc": "1" }),
			CF,
			200,
			ENV,
			0,
			deps
		);
		await logHit(
			req("/", { "user-agent": CHROME, dnt: "1" }),
			{ asn: 16509 },
			200,
			ENV,
			0,
			deps
		);
		expect(sent).toHaveLength(2);
		expect(attrsOf(sent[0].body)["bot.name"]).toBe("curl");
		expect(attrsOf(sent[1].body)["bot.category"]).toBe("datacenter");
	});

	test("logs a browser UA on a probe path as a scanner", async () => {
		const { deps, sent } = captureDeps();
		const ok = await logHit(
			req("/console/.git/config", { "user-agent": CHROME }),
			CF,
			200,
			ENV,
			0,
			deps
		);
		expect(ok).toBe(true);
		const attrs = attrsOf(sent[0].body);
		expect(attrs["bot"]).toBe(true);
		expect(attrs["bot.category"]).toBe("scanner");
		expect(attrs["bot.name"]).toBe("path-probe");
		expect(attrs["net.datacenter"]).toBe("false");
		expect(attrs["url.path"]).toBe("/console/.git/config");
	});

	test.each([
		["/console/.git/config", 200, { "sec-gpc": "1" }],
		["/no-such-page", 404, { "sec-gpc": "1" }],
		["/.git/HEAD", 404, { dnt: "1" }],
	])(
		"skips a GPC/DNT browser on %s (%p) instead of logging a scanner",
		async (path, status, headers) => {
			const { deps, sent } = captureDeps();
			const ok = await logHit(
				req(path, { "user-agent": CHROME, ...headers }),
				CF,
				status,
				ENV,
				0,
				deps
			);
			expect(ok).toBe(false);
			expect(sent).toHaveLength(0);
		}
	);

	test("still logs a GPC datacenter client on a probe path as a scanner", async () => {
		const { deps, sent } = captureDeps();
		await logHit(
			req("/.git/config", { "user-agent": CHROME, "sec-gpc": "1" }),
			{ asn: 16509 },
			404,
			ENV,
			0,
			deps
		);
		const attrs = attrsOf(sent[0].body);
		expect(attrs["bot.category"]).toBe("scanner");
		expect(attrs["net.datacenter"]).toBe("true");
	});

	test("logs a 404 from a browser UA as a scanner", async () => {
		const { deps, sent } = captureDeps();
		await logHit(
			req("/workspaces/demo", { "user-agent": CHROME }),
			{ asn: 16509 },
			404,
			ENV,
			0,
			deps
		);
		const attrs = attrsOf(sent[0].body);
		expect(attrs["bot.category"]).toBe("scanner");
		expect(attrs["bot.name"]).toBe("path-probe");
		expect(attrs["net.datacenter"]).toBe("true");
		expect(attrs["http.status"]).toBe("404");
	});

	test("keeps a browser UA on / with 200 human", async () => {
		const { deps, sent } = captureDeps();
		await logHit(req("/", { "user-agent": CHROME }), CF, 200, ENV, 0, deps);
		expect(attrsOf(sent[0].body)["bot.category"]).toBe("");
	});

	test("keeps the User-Agent classification of a known bot on a probe path", async () => {
		const { deps, sent } = captureDeps();
		await logHit(
			req("/.git/config", {
				"user-agent": GPTBOT,
				"cf-connecting-ip": "20.171.206.3",
			}),
			{ asn: 8075 },
			404,
			ENV,
			0,
			deps
		);
		const attrs = attrsOf(sent[0].body);
		expect(attrs["bot.name"]).toBe("GPTBot");
		expect(attrs["bot.category"]).toBe("ai_training");
	});

	test("never rejects when the ingest is down", async () => {
		const { deps } = captureDeps({ failOtlp: true });
		expect(
			await logHit(
				req("/", { "user-agent": CHROME }),
				CF,
				200,
				ENV,
				0,
				deps
			)
		).toBe(true);
	});

	test("never rejects when classification throws", async () => {
		const deps: BotDeps = {
			fetch: (() => {
				throw new Error("boom");
			}) as unknown as typeof fetch,
		};
		const result = logHit(
			req("/", {
				"user-agent": GPTBOT,
				"cf-connecting-ip": "20.171.206.3",
			}),
			null,
			200,
			ENV,
			0,
			deps
		);
		expect(await result).toBe(true);
	});
});

describe("onRequest", () => {
	const realFetch = globalThis.fetch;
	let forwarded: string[] = [];
	beforeEach(() => {
		forwarded = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			forwarded.push(String(input));
			return new Response(null, { status: 200 });
		}) as typeof fetch;
	});
	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	const page = () =>
		new Response("<html></html>", {
			status: 200,
			headers: { "Content-Type": "text/html" },
		});

	function context(
		request: Request,
		over: {
			env?: Record<string, string>;
			next?: () => Promise<Response>;
			waitUntil?: (p: Promise<unknown>) => void;
		} = {}
	) {
		const pending: Promise<unknown>[] = [];
		const ctx = {
			request,
			env: over.env ?? {},
			next: over.next ?? (async () => page()),
			waitUntil:
				over.waitUntil ?? ((p: Promise<unknown>) => pending.push(p)),
		};
		return { ctx: ctx as never, pending };
	}

	test("returns the page response untouched and schedules nothing when unconfigured", async () => {
		const { ctx, pending } = context(req("/"));
		const res = await onRequest(ctx);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("<html></html>");
		expect(pending).toHaveLength(0);
	});

	test("forwards exactly one hit for a document", async () => {
		const { ctx, pending } = context(
			req("/", { accept: BROWSER_ACCEPT, "user-agent": CHROME }),
			{ env: ENV }
		);
		await onRequest(ctx);
		expect(pending).toHaveLength(1);
		await Promise.all(pending);
		expect(forwarded).toEqual([ENV.OTLP_INGEST_URL]);
	});

	test.each([
		["/assets/app.js", "GET"],
		["/api/collect", "GET"],
		["/", "HEAD"],
	])("schedules nothing for %s %s", async (path, method) => {
		const { ctx, pending } = context(req(path, {}, method), { env: ENV });
		const res = await onRequest(ctx);
		expect(res.status).toBe(200);
		expect(pending).toHaveLength(0);
	});

	test("never throws, even when waitUntil does", async () => {
		const { ctx } = context(req("/"), {
			env: ENV,
			waitUntil: () => {
				throw new Error("no waitUntil here");
			},
		});
		const res = await onRequest(ctx);
		expect(res.status).toBe(200);
	});

	test("passes non-200 responses through with their status", async () => {
		const { ctx, pending } = context(req("/missing"), {
			env: ENV,
			next: async () => new Response("nope", { status: 404 }),
		});
		const res = await onRequest(ctx);
		expect(res.status).toBe(404);
		expect(pending).toHaveLength(1);
	});
});
