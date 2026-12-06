import { expect, test } from "@playwright/test";

test.describe("homepage", () => {
	test("renders name, title, and email", async ({ page }) => {
		const consoleErrors: string[] = [];
		page.on("pageerror", e => consoleErrors.push(e.message));
		page.on("console", m => {
			if (m.type() === "error") consoleErrors.push(m.text());
		});

		await page.goto("/");

		await expect(page.getByText("Justin Edwards")).toBeVisible();
		await expect(page.getByText("Platform Engineer")).toBeVisible();

		const email = page.getByRole("link", { name: "justin@jedwards.cc" });
		await expect(email).toBeVisible();
		await expect(email).toHaveAttribute(
			"href",
			"mailto:justin@jedwards.cc"
		);

		expect(consoleErrors).toEqual([]);
	});

	test("404 page renders for unknown route", async ({ page }) => {
		// `wrangler pages dev` (see playwright.config.ts webServer) serves
		// 404.html with HTTP 404 on unmatched routes — matching production
		// Cloudflare Pages behavior. `vite preview` would return 200 + the
		// SPA shell here, which is why we don't use it for the smoke test.
		const resp = await page.goto("/does-not-exist", {
			waitUntil: "domcontentloaded",
		});
		await expect(page.locator("h1")).toHaveText("404");
		await expect(page.locator("h2")).toHaveText(
			"This page could not be found."
		);
		expect(resp?.status()).toBe(404);
	});

	test("shows the privacy note", async ({ page }) => {
		await page.goto("/");
		await expect(page.getByText(/^No cookies\./)).toBeVisible();
	});

	test("sends pageview, email_click, outbound_click and engagement beacons", async ({
		page,
	}) => {
		const events: Array<Record<string, unknown>> = [];
		await page.route("**/api/collect", async route => {
			const req = route.request();
			expect(req.method()).toBe("POST");
			// The collector rejects beacons without a same-origin Origin header.
			expect(await req.headerValue("origin")).toBe(
				new URL(req.url()).origin
			);
			events.push(JSON.parse(req.postData() ?? "{}"));
			await route.fulfill({ status: 204 });
		});

		await page.goto("/?utm_source=Smoke&ref=test");
		await expect.poll(() => events.map(e => e.type)).toEqual(["pageview"]);
		expect(events[0]).toEqual({
			type: "pageview",
			path: "/",
			referrer: "",
			query: "?utm_source=Smoke&ref=test",
		});

		// Keep the mailto: link from navigating away (or opening a mail app);
		// preventDefault does not stop the beacon's click listener.
		await page.evaluate(() => {
			window.addEventListener("click", e => e.preventDefault(), {
				capture: true,
			});
		});
		await page.getByRole("link", { name: "justin@jedwards.cc" }).click();
		await expect
			.poll(() => events.map(e => e.type))
			.toEqual(["pageview", "email_click"]);

		// The page has no outbound links of its own, so inject one (plus a
		// same-host link, which must not count as outbound).
		await page.evaluate(() => {
			for (const [id, href] of [
				["out", "https://github.com/jedwards1230?tab=repos"],
				["in", "/somewhere"],
			]) {
				const a = document.createElement("a");
				a.id = id;
				a.href = href;
				a.textContent = id;
				document.body.append(a);
			}
		});
		await page.locator("#in").click();
		await page.locator("#out").click();
		await expect
			.poll(() => events.map(e => e.type))
			.toEqual(["pageview", "email_click", "outbound_click"]);
		expect(events[2].link).toBe(
			"https://github.com/jedwards1230?tab=repos"
		);

		// Engagement is sent once, on the first pagehide, after >= 1s visible.
		await page.waitForTimeout(1200);
		await page.evaluate(() => {
			window.dispatchEvent(new Event("pagehide"));
			window.dispatchEvent(new Event("pagehide"));
		});
		await expect
			.poll(() => events.map(e => e.type))
			.toEqual([
				"pageview",
				"email_click",
				"outbound_click",
				"engagement",
			]);
		expect(events[3].seconds).toBeGreaterThanOrEqual(1);
		expect(Number.isInteger(events[3].seconds)).toBe(true);
	});
});
