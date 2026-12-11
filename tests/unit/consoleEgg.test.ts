import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { hire } from "../../src/consoleEgg";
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
