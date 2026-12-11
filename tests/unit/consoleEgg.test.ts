import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { GREETING, initConsoleEgg } from "../../src/consoleEgg";

describe("initConsoleEgg", () => {
	let log: ReturnType<typeof spyOn>;
	beforeEach(() => {
		log = spyOn(console, "log").mockImplementation(() => {});
		// bun has no DOM; a bare object is enough for the browser-only guard.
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
});
