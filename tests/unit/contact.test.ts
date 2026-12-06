import { afterEach, describe, expect, mock, test } from "bun:test";
import {
	buildContactRow,
	cleanField,
	isEmailShape,
	MAX_CONTACT_BODY_BYTES,
	onRequestPost,
	parseContact,
} from "../../functions/api/contact";

const VALID = {
	name: "Ada Lovelace",
	email: "ada@example.com",
	message: "Hello there.",
};
const body = (over: Record<string, unknown> = {}) =>
	JSON.stringify({ ...VALID, ...over });

describe("cleanField", () => {
	test("trims and strips control characters", () => {
		expect(cleanField("  Ada\u0000 \u0007Love\u009flace\t ")).toBe(
			"Ada Lovelace"
		);
	});

	test("drops newlines unless allowed", () => {
		expect(cleanField("a\nb")).toBe("ab");
		expect(cleanField("line 1\r\nline 2\rline 3\n", true)).toBe(
			"line 1\nline 2\nline 3"
		);
		expect(cleanField("a\u0000\tb\u007f\nc", true)).toBe("ab\nc");
	});
});

describe("isEmailShape", () => {
	test.each([
		["ada@example.com", true],
		["first.last+tag@sub.example.co.uk", true],
		["", false],
		["ada", false],
		["ada@", false],
		["@example.com", false],
		["ada@example", false],
		["ada@@example.com", false],
		["ada @example.com", false],
		["ada@example..com", false],
		["ada@.example.com", false],
		[`${"a".repeat(243)}@example.com`, false],
	])("%p → %p", (email, expected) => {
		expect(isEmailShape(email)).toBe(expected);
	});

	test("accepts exactly 254 chars", () => {
		const email = `${"a".repeat(242)}@example.com`;
		expect(email).toHaveLength(254);
		expect(isEmailShape(email)).toBe(true);
	});
});

describe("parseContact", () => {
	test("accepts and cleans a valid message", () => {
		expect(
			parseContact(
				body({
					name: "  Ada ",
					email: " ada@example.com ",
					message: " Hi\r\n\r\nThanks!\u0000 ",
					website: "",
				})
			)
		).toEqual({
			name: "Ada",
			email: "ada@example.com",
			message: "Hi\n\nThanks!",
		});
	});

	test("accepts fields at their caps", () => {
		expect(
			parseContact(
				body({ name: "n".repeat(100), message: "m".repeat(5000) })
			)
		).not.toBeNull();
	});

	test("a filled honeypot is spam, whatever else is sent", () => {
		expect(parseContact(body({ website: "http://spam.example" }))).toBe(
			"spam"
		);
		expect(parseContact(JSON.stringify({ website: "x" }))).toBe("spam");
	});

	test("a whitespace-only honeypot is not spam", () => {
		expect(parseContact(body({ website: "  " }))).toEqual(VALID);
	});

	test.each([
		["not json"],
		["null"],
		["[]"],
		[JSON.stringify({ email: VALID.email, message: VALID.message })],
		[body({ name: "" })],
		[body({ name: "   \u0000 " })],
		[body({ name: "n".repeat(101) })],
		[body({ name: 5 })],
		[body({ email: "not-an-email" })],
		[body({ email: `${"a".repeat(243)}@example.com` })],
		[body({ email: null })],
		[body({ message: "" })],
		[body({ message: " \n\t " })],
		[body({ message: "m".repeat(5001) })],
		[body({ message: ["array"] })],
		[body({ website: 1 })],
		[body({ pad: "x".repeat(MAX_CONTACT_BODY_BYTES) })],
	])("rejects %#", raw => {
		expect(parseContact(raw)).toBeNull();
	});
});

describe("buildContactRow", () => {
	test("has exactly the PostgREST contract fields", () => {
		expect(buildContactRow(VALID, "GB", "en-GB")).toEqual({
			name: VALID.name,
			email: VALID.email,
			message: VALID.message,
			country: "GB",
			language: "en-GB",
		});
	});
});

describe("onRequestPost", () => {
	const URL_ = "https://contact-ingest.example/messages";
	const ENV = { CONTACT_INGEST_URL: URL_, CONTACT_INGEST_TOKEN: "t0ken" };
	const realFetch = globalThis.fetch;
	const realError = console.error;

	afterEach(() => {
		globalThis.fetch = realFetch;
		console.error = realError;
	});

	const request = (
		raw: string,
		headers: Record<string, string> = {},
		cf: Record<string, unknown> = { country: "GB" }
	) => {
		const req = new Request("https://jedwards.cc/api/contact", {
			method: "POST",
			body: raw,
			headers: {
				origin: "https://jedwards.cc",
				"content-type": "application/json",
				"accept-language": "en-GB,en;q=0.9",
				...headers,
			},
		});
		Object.defineProperty(req, "cf", { value: cf });
		return req;
	};

	const call = (req: Request, env: Record<string, string> = ENV) =>
		onRequestPost({ request: req, env } as never);

	const mockFetch = (impl: () => Promise<Response>) => {
		const fn = mock(impl);
		globalThis.fetch = fn as unknown as typeof fetch;
		return fn;
	};

	const quietErrors = () => {
		const fn = mock(() => {});
		console.error = fn;
		return fn;
	};

	test("forwards the row and returns 204 on upstream 2xx", async () => {
		const fetchMock = mockFetch(
			async () => new Response(null, { status: 201 })
		);
		const res = await call(
			request(body({ message: "Hi\r\nthere", website: "" }))
		);
		expect(res.status).toBe(204);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(url).toBe(URL_);
		expect(init.method).toBe("POST");
		expect(init.headers).toMatchObject({
			"Content-Type": "application/json",
			Authorization: "Bearer t0ken",
			Prefer: "return=minimal",
			// The lilbro.cloud WAF challenges curl/ and empty User-Agents.
			"User-Agent": "jedwards-site-contact/1.0",
		});
		expect(JSON.parse(init.body as string)).toEqual({
			name: VALID.name,
			email: VALID.email,
			message: "Hi\nthere",
			country: "GB",
			language: "en-GB",
		});
	});

	test("sends empty country/language when unknown", async () => {
		const fetchMock = mockFetch(
			async () => new Response(null, { status: 201 })
		);
		await call(request(body(), { "accept-language": "*" }, {}));
		const init = fetchMock.mock.calls[0][1 as never] as RequestInit;
		expect(JSON.parse(init.body as string)).toMatchObject({
			country: "",
			language: "",
		});
	});

	test("honeypot: 204 and nothing forwarded", async () => {
		const fetchMock = mockFetch(async () => new Response(null));
		const res = await call(request(body({ website: "spam.example" })));
		expect(res.status).toBe(204);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	test.each([
		["no URL", { CONTACT_INGEST_TOKEN: "t" }],
		["no token", { CONTACT_INGEST_URL: URL_ }],
		["neither", {}],
	])("503 when env is unset (%s)", async (_name, env) => {
		quietErrors();
		const fetchMock = mockFetch(async () => new Response(null));
		const res = await call(request(body()), env as Record<string, string>);
		expect(res.status).toBe(503);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	test("502 on an upstream non-2xx, without logging the message or email", async () => {
		const errors = quietErrors();
		mockFetch(async () => new Response("boom", { status: 500 }));
		const res = await call(request(body({ message: "secret words" })));
		expect(res.status).toBe(502);
		const logged = JSON.stringify(errors.mock.calls);
		expect(logged).toContain("500");
		expect(logged).not.toContain("secret words");
		expect(logged).not.toContain(VALID.email);
	});

	test("502 when the upstream fetch throws", async () => {
		const errors = quietErrors();
		mockFetch(async () => {
			throw new TypeError(`fetch failed for ${VALID.email}`);
		});
		const res = await call(request(body()));
		expect(res.status).toBe(502);
		expect(JSON.stringify(errors.mock.calls)).not.toContain(VALID.email);
	});

	test("400 on an invalid body", async () => {
		const fetchMock = mockFetch(async () => new Response(null));
		const res = await call(request(body({ email: "nope" })));
		expect(res.status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	test("403 cross-origin", async () => {
		const fetchMock = mockFetch(async () => new Response(null));
		const res = await call(
			request(body(), { origin: "https://evil.example" })
		);
		expect(res.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	test("413 when the body is over the cap", async () => {
		const res = await call(
			request(body({ pad: "x".repeat(MAX_CONTACT_BODY_BYTES) }))
		);
		expect(res.status).toBe(413);
	});
});
