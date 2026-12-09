/**
 * Contact form endpoint (Cloudflare Pages Function).
 *
 * Receives `{ name, email, message, website }` from the form in src/App.tsx,
 * validates it strictly and forwards one row to the homelab contact ingest
 * (a PostgREST insert into `messages`). `website` is a honeypot: when a bot
 * fills it, the submission is dropped silently with a 204.
 *
 * Unlike /api/collect, a real message is never dropped silently: with
 * CONTACT_INGEST_URL or CONTACT_INGEST_TOKEN unset the function answers 503,
 * and any upstream failure answers 502, so the form can show an error. The
 * message body and the email are never logged.
 */

import { primaryLanguage } from "../_lib/telemetry";
import { isSameOrigin } from "./collect";

export interface Env {
	CONTACT_INGEST_URL?: string;
	CONTACT_INGEST_TOKEN?: string;
}

export interface ContactMessage {
	name: string;
	email: string;
	message: string;
}

export type ParsedContact = ContactMessage | "spam";

/** Name + email + message at their caps, as UTF-8, plus JSON overhead. */
export const MAX_CONTACT_BODY_BYTES = 32 * 1024;
export const MAX_NAME_LENGTH = 100;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_MESSAGE_LENGTH = 5000;
const UPSTREAM_TIMEOUT_MS = 10_000;
const USER_AGENT = "jedwards-site-contact/1.0";

// C0 and C1 control characters, plus DEL.
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/g;
// The same set minus "\n", for the message body.
const CONTROL_EXCEPT_NEWLINE_RE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g;
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

/** Strip control characters and trim. Newlines survive only when allowed. */
export function cleanField(value: string, allowNewlines = false): string {
	if (!allowNewlines) return value.replace(CONTROL_RE, "").trim();
	return value
		.replace(/\r\n?/g, "\n")
		.replace(CONTROL_EXCEPT_NEWLINE_RE, "")
		.trim();
}

/** Basic `local@domain.tld` shape check; not an RFC 5322 validator. */
export function isEmailShape(email: string): boolean {
	return email.length <= MAX_EMAIL_LENGTH && EMAIL_RE.test(email);
}

/**
 * Parse and validate a contact form body. Returns "spam" when the honeypot is
 * filled (checked first, so bots get a 204 whatever else they send), the
 * cleaned message when valid, and null otherwise.
 */
export function parseContact(raw: string): ParsedContact | null {
	if (raw.length > MAX_CONTACT_BODY_BYTES) return null;
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return null;
	}
	if (typeof data !== "object" || data === null || Array.isArray(data)) {
		return null;
	}
	const { name, email, message, website } = data as Record<string, unknown>;
	if (typeof website === "string" && website.trim() !== "") return "spam";
	if (website !== undefined && typeof website !== "string") return null;
	if (
		typeof name !== "string" ||
		typeof email !== "string" ||
		typeof message !== "string"
	) {
		return null;
	}

	const clean = {
		name: cleanField(name),
		email: cleanField(email),
		message: cleanField(message, true),
	};
	if (clean.name.length < 1 || clean.name.length > MAX_NAME_LENGTH) {
		return null;
	}
	if (!isEmailShape(clean.email)) return null;
	if (clean.message.length < 1 || clean.message.length > MAX_MESSAGE_LENGTH) {
		return null;
	}
	return clean;
}

/** The row sent to the PostgREST `messages` table. Field names are a contract. */
export function buildContactRow(
	msg: ContactMessage,
	country: string,
	language: string
) {
	return {
		name: msg.name,
		email: msg.email,
		message: msg.message,
		country,
		language,
	};
}

export const onRequestPost: PagesFunction<Env> = async context => {
	const { request, env } = context;
	if (!isSameOrigin(request)) return new Response(null, { status: 403 });

	const declared = Number(request.headers.get("content-length") ?? "0");
	if (declared > MAX_CONTACT_BODY_BYTES) {
		return new Response("payload too large", { status: 413 });
	}
	const raw = await request.text();
	if (new TextEncoder().encode(raw).length > MAX_CONTACT_BODY_BYTES) {
		return new Response("payload too large", { status: 413 });
	}
	const parsed = parseContact(raw);
	if (parsed === null) return new Response("bad request", { status: 400 });
	if (parsed === "spam") return new Response(null, { status: 204 });

	if (!env.CONTACT_INGEST_URL || !env.CONTACT_INGEST_TOKEN) {
		console.error("contact ingest is not configured");
		return new Response("contact form unavailable", { status: 503 });
	}

	const country = request.cf?.country;
	const row = buildContactRow(
		parsed,
		typeof country === "string" ? country : "",
		primaryLanguage(request.headers.get("accept-language"))
	);

	try {
		const res = await fetch(env.CONTACT_INGEST_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${env.CONTACT_INGEST_TOKEN}`,
				Prefer: "return=minimal",
				"User-Agent": USER_AGENT,
			},
			body: JSON.stringify(row),
			signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
		});
		if (!res.ok) {
			// Status only: never log the message or the email.
			console.error(`contact ingest responded ${res.status}`);
			return new Response("upstream error", { status: 502 });
		}
	} catch (err: unknown) {
		console.error(
			"contact ingest failed",
			err instanceof Error ? err.name : "unknown"
		);
		return new Response("upstream error", { status: 502 });
	}
	return new Response(null, { status: 204 });
};

export const onRequest: PagesFunction<Env> = async () =>
	new Response("method not allowed", {
		status: 405,
		headers: { Allow: "POST" },
	});
