import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { GREETING, hire, initConsoleEgg } from "../../src/consoleEgg";
import { profile } from "../../src/profile";

describe("hire", () => {
	let log: ReturnType<typeof spyOn>;
	beforeEach(() => {
		log = spyOn(console, "log").mockImplementation(() => {});
	});
	afterEach(() => log.mockRestore());

	test("returns a string with the profile email", () => {
		const result = hire();
		expect(typeof result).toBe("string");
		expect(result).toContain(profile.email);
	});

	test("prints one card with the profile fields", () => {
		hire();
		expect(log).toHaveBeenCalledTimes(1);
		const card = String(log.mock.calls[0][0]);
		for (const value of [
			profile.name,
			profile.role,
			profile.email,
			profile.github,
			profile.site,
		]) {
			expect(card).toContain(value);
		}
	});

	test("includes summary and links once they are filled in", () => {
		hire({
			...profile,
			summary: "Builds platforms.",
			links: [{ label: "Blog", href: "https://example.com/blog" }],
		});
		const card = String(log.mock.calls[0][0]);
		expect(card).toContain("Builds platforms.");
		expect(card).toContain("https://example.com/blog");
	});
});

describe("initConsoleEgg", () => {
	let log: ReturnType<typeof spyOn>;
	beforeEach(() => {
		log = spyOn(console, "log").mockImplementation(() => {});
		// bun has no DOM; a bare object is enough for the window guard.
		(globalThis as { window?: unknown }).window = {};
	});
	afterEach(() => {
		log.mockRestore();
		delete (globalThis as { window?: unknown }).window;
	});

	test("logs the greeting exactly once, with that exact text", () => {
		initConsoleEgg();
		initConsoleEgg();
		expect(log).toHaveBeenCalledTimes(1);
		const [format, style] = log.mock.calls[0];
		expect(String(format).replace(/%c/g, "")).toBe(
			"You're not supposed to see this."
		);
		expect(GREETING).toBe("You're not supposed to see this.");
		expect(String(style)).toContain("monospace");
	});

	test("installs hire() without mentioning it", () => {
		initConsoleEgg();
		expect(typeof window.hire).toBe("function");
		const logged = log.mock.calls.flat().map(String).join("\n");
		expect(logged).not.toContain("hire");
	});
});
