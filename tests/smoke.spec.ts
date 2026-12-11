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

	test("splash is unchanged above the fold", async ({ page }) => {
		await page.goto("/");
		await expect(page.getByText("Justin Edwards")).toBeInViewport();
		await expect(
			page.getByRole("link", { name: "Scroll to the contact form" })
		).toBeInViewport();
		// The contact section and footer live below the fold.
		await expect(
			page.getByRole("heading", { name: "Get in touch" })
		).not.toBeInViewport();
		await expect(page.locator("footer")).not.toBeInViewport();
	});

	test("scroll hint scrolls to the contact form", async ({ page }) => {
		await page.goto("/");
		await page
			.getByRole("link", { name: "Scroll to the contact form" })
			.click();
		await expect(
			page.getByRole("heading", { name: "Get in touch" })
		).toBeInViewport();
		await expect(page.locator("footer")).toHaveText(
			"No cookies. Approximate visit stats; honors GPC/DNT. Messages kept up to a year."
		);
	});

	for (const viewport of [
		{ width: 1280, height: 800 },
		{ width: 1440, height: 1000 },
		{ width: 375, height: 667 },
	]) {
		test(`contact section fills the viewport at ${viewport.width}x${viewport.height}`, async ({
			page,
		}) => {
			await page.setViewportSize(viewport);
			await page.goto("/");
			const contact = page.locator("#contact");
			const footer = page.locator("footer");

			// The contact section plus footer is at least one viewport tall.
			const top = await contact.evaluate(
				el => el.getBoundingClientRect().top + window.scrollY
			);
			const bottom = await footer.evaluate(
				el => el.getBoundingClientRect().bottom + window.scrollY
			);
			expect(bottom - top).toBeGreaterThanOrEqual(viewport.height);
			// The chevron lands on the section top: the form and footer fill
			// the screen and the chevron is scrolled away.
			await page
				.getByRole("link", { name: "Scroll to the contact form" })
				.click();
			await expect
				.poll(() =>
					contact.evaluate(el => el.getBoundingClientRect().top)
				)
				.toBeCloseTo(0, 0);
			await expect(footer).toBeInViewport({ ratio: 1 });
			await expect(
				page.getByRole("link", { name: "Scroll to the contact form" })
			).not.toBeInViewport();
			const footerBottom = await footer.evaluate(
				el => el.getBoundingClientRect().bottom
			);
			expect(footerBottom).toBeLessThanOrEqual(viewport.height + 1);
			expect(footerBottom).toBeGreaterThanOrEqual(viewport.height - 1);

			// The heading + form block is vertically centered in the space
			// between the viewport top and the footer.
			const title = await page
				.getByRole("heading", { name: "Get in touch" })
				.boundingBox();
			const form = await page.locator(".contact-form").boundingBox();
			const footerTop = (await footer.boundingBox())!.y;
			const above = title!.y;
			const below = footerTop - (form!.y + form!.height);
			expect(above).toBeGreaterThan(0);
			expect(Math.abs(above - below)).toBeLessThanOrEqual(2);
		});
	}

	test("contact form posts to /api/contact and shows success", async ({
		page,
	}) => {
		const posts: unknown[] = [];
		await page.route("**/api/contact", async route => {
			expect(route.request().method()).toBe("POST");
			posts.push(JSON.parse(route.request().postData() ?? "{}"));
			await route.fulfill({ status: 204 });
		});

		await page.goto("/");
		await page.getByLabel("Name").fill("Ada Lovelace");
		await page.getByLabel("Email").fill("ada@example.com");
		await page.getByLabel("Message").fill("Hello\nthere");
		await page.getByRole("button", { name: "Send" }).click();

		await expect(page.getByRole("status")).toHaveText(
			/your message was sent/
		);
		expect(posts).toEqual([
			{
				name: "Ada Lovelace",
				email: "ada@example.com",
				message: "Hello\nthere",
				website: "",
			},
		]);
		// The form resets after a successful send.
		await expect(page.getByLabel("Message")).toHaveValue("");
	});

	test("contact form shows an error when the send fails", async ({
		page,
	}) => {
		await page.route("**/api/contact", route =>
			route.fulfill({ status: 503 })
		);
		await page.goto("/");
		await page.getByLabel("Name").fill("Ada");
		await page.getByLabel("Email").fill("ada@example.com");
		await page.getByLabel("Message").fill("Hi");
		await page.getByRole("button", { name: "Send" }).click();
		await expect(page.getByRole("status")).toHaveText(/went wrong/);
		// What was typed is kept so it can be resent.
		await expect(page.getByLabel("Message")).toHaveValue("Hi");
	});

	test("contact honeypot is hidden from people and assistive tech", async ({
		page,
	}) => {
		await page.goto("/");
		const hp = page.locator('input[name="website"]');
		await expect(hp).toHaveAttribute("tabindex", "-1");
		await expect(hp).not.toBeInViewport();
		// aria-hidden keeps it out of the accessibility tree.
		await expect(
			page.getByRole("textbox", { name: "Website" })
		).toHaveCount(0);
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
		// Exactly one pageview per load, even once hydration has finished.
		await page.waitForFunction(() =>
			Object.keys(document.getElementById("root")!).some(k =>
				k.startsWith("__reactContainer")
			)
		);
		await page.waitForLoadState("networkidle");
		expect(events.map(e => e.type)).toEqual(["pageview"]);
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

test.describe("pre-rendered HTML", () => {
	test("served HTML carries the content without JavaScript", async ({
		request,
	}) => {
		const res = await request.get("/");
		expect(res.status()).toBe(200);
		const html = await res.text();
		const root = html.slice(html.indexOf('<div id="root">'));
		for (const text of [
			"Justin Edwards",
			"Platform Engineer",
			"justin@jedwards.cc",
			"Get in touch",
		]) {
			expect(root).toContain(text);
		}
		// The no-JS fallback for the (disabled until hydrated) contact form.
		// Chromium's javaScriptEnabled: false still parses <noscript> as raw
		// text, so this is checked in the HTML rather than on the page.
		expect(root).toMatch(
			/<noscript>[^]*Or email justin@jedwards\.cc[^]*<\/noscript>/
		);
	});

	test.describe("with JavaScript disabled", () => {
		test.use({ javaScriptEnabled: false });

		test("renders name, role, email and contact heading", async ({
			page,
		}) => {
			await page.goto("/");
			await expect(page.getByText("Justin Edwards")).toBeVisible();
			await expect(page.getByText("Platform Engineer")).toBeVisible();
			await expect(
				page.getByRole("link", { name: "justin@jedwards.cc" })
			).toHaveAttribute("href", "mailto:justin@jedwards.cc");
			await expect(
				page.getByRole("heading", { name: "Get in touch" })
			).toBeAttached();
		});

		test("contact form cannot be submitted before hydration", async ({
			page,
		}) => {
			// Any request that carries what was typed, in the URL or a body.
			const leaks: string[] = [];
			page.on("request", req => {
				const seen = `${req.url()} ${req.postData() ?? ""}`;
				if (seen.includes("Ada") || seen.includes("secret-message")) {
					leaks.push(`${req.method()} ${req.url()}`);
				}
			});

			await page.goto("/");
			for (const label of ["Name", "Email", "Message"]) {
				await expect(page.getByLabel(label)).toBeDisabled();
			}
			const send = page.getByRole("button", { name: "Send" });
			await expect(send).toBeDisabled();

			// Try anyway: force past the actionability checks, then submit.
			const fills: Array<[string, string]> = [
				["Name", "Ada"],
				["Email", "ada@example.com"],
				["Message", "secret-message"],
			];
			for (const [label, value] of fills) {
				await page
					.getByLabel(label)
					.fill(value, { force: true, timeout: 1000 })
					.catch(() => {});
			}
			await send.click({ force: true });
			await page.waitForLoadState("load");

			expect(new URL(page.url()).search).toBe("");
			expect(leaks).toEqual([]);
		});
	});

	test("hydrates without errors or warnings", async ({ page }) => {
		const messages: string[] = [];
		page.on("pageerror", e => messages.push(`pageerror: ${e.message}`));
		page.on("console", m => {
			if (m.type() === "error" || m.type() === "warning") {
				messages.push(`${m.type()}: ${m.text()}`);
			}
		});
		await page.route("**/api/collect", route =>
			route.fulfill({ status: 204 })
		);

		await page.goto("/");
		// React marks the container once hydrateRoot has attached to it.
		await page.waitForFunction(() =>
			Object.keys(document.getElementById("root")!).some(k =>
				k.startsWith("__reactContainer")
			)
		);
		// The hydrated form is live: React state drives the status text.
		await page.route("**/api/contact", route =>
			route.fulfill({ status: 204 })
		);
		await page.getByLabel("Name").fill("Ada");
		await page.getByLabel("Email").fill("ada@example.com");
		await page.getByLabel("Message").fill("Hi");
		await page.getByRole("button", { name: "Send" }).click();
		await expect(page.getByRole("status")).toHaveText(
			/your message was sent/
		);
		await page.waitForLoadState("networkidle");

		expect(messages).toEqual([]);
	});

	test("console greeting logs once and hire() stays hidden", async ({
		page,
	}) => {
		// m.text() joins every argument, %c style strings included, so keep
		// the full text for the "never mentions hire" check and read the
		// format string (first argument) for the exact-greeting check.
		const logs: string[] = [];
		const formats: Array<Promise<unknown>> = [];
		page.on("console", m => {
			if (m.type() !== "log") return;
			logs.push(m.text());
			formats.push(m.args()[0].jsonValue());
		});
		await page.route("**/api/collect", route =>
			route.fulfill({ status: 204 })
		);

		await page.goto("/");
		await page.waitForFunction(() =>
			Object.keys(document.getElementById("root")!).some(k =>
				k.startsWith("__reactContainer")
			)
		);
		await page.waitForLoadState("networkidle");

		const greeting = "You're not supposed to see this.";
		const lines = (await Promise.all(formats)).map(f =>
			String(f).replace(/%c/g, "")
		);
		expect(lines.filter(l => l === greeting)).toHaveLength(1);
		expect(
			lines.filter(l => l.includes("not supposed to see"))
		).toHaveLength(1);
		expect(logs.some(t => t.includes("hire"))).toBe(false);
		expect(await page.evaluate(() => typeof window.hire)).toBe("function");
		expect(await page.evaluate(() => window.hire!())).toContain(
			"justin@jedwards.cc"
		);
	});

	test("head metadata matches the page", async ({ page }) => {
		await page.goto("/");
		await expect(page).toHaveTitle("Justin Edwards — Platform Engineer");
		const name = await page.locator(".name").textContent();
		const role = await page.locator(".role").textContent();
		const email = await page.locator(".email").textContent();
		expect(await page.title()).toBe(`${name} — ${role}`);

		const meta = (sel: string) => page.locator(sel).getAttribute("content");
		expect(await meta('meta[property="og:title"]')).toBe(
			`${name} — ${role}`
		);
		expect(await meta('meta[name="twitter:title"]')).toBe(
			`${name} — ${role}`
		);
		expect(await meta('meta[property="og:type"]')).toBe("profile");
		expect(await meta('meta[property="og:url"]')).toBe(
			"https://jedwards.cc/"
		);
		expect(await meta('meta[name="description"]')).toBeTruthy();
		await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
			"href",
			"https://jedwards.cc/"
		);

		const ld = JSON.parse(
			(await page
				.locator('script[type="application/ld+json"]')
				.textContent()) ?? "{}"
		);
		expect(ld).toEqual({
			"@context": "https://schema.org",
			"@type": "Person",
			name,
			jobTitle: role,
			email,
			url: "https://jedwards.cc/",
			sameAs: ["https://github.com/jedwards1230"],
		});
	});
});
