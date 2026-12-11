// A small hello for anyone who opens devtools. Browser-only: main.tsx calls
// initConsoleEgg() once after hydrating, so none of this runs during the
// build-time pre-render or touches the page. No events, no network calls.

import { type Profile, profile } from "./profile";

declare global {
	interface Window {
		/** Prints a contact card to the console. */
		hire?: () => string;
	}
}

const REPO = "https://github.com/jedwards1230/personal-website";

// Badges carry their own background, so they read the same on light and
// dark devtools themes; plain lines keep the console's own text color.
const GREETING_STYLE =
	"font-size: 18px; font-weight: 700; padding: 4px 10px; border-radius: 6px; background: #2563eb; color: #fff;";
const LABEL_STYLE = "font-weight: 700;";

/** Prints a compact contact card and returns a one-line summary. */
export function hire(p: Profile = profile): string {
	const rows: Array<[string, string]> = [
		["Name", p.name],
		["Role", p.role],
		["Email", p.email],
		["GitHub", p.github],
		["Site", p.site],
	];
	if (p.summary) rows.push(["About", p.summary]);
	for (const link of p.links) rows.push([link.label, link.href]);

	const width = Math.max(...rows.map(([label]) => label.length));
	const text = rows
		.map(([label, value]) => `%c${label.padEnd(width)}%c  ${value}`)
		.join("\n");
	const styles = rows.flatMap(() => [LABEL_STYLE, ""]);
	console.log(text, ...styles);
	return `Say hi: ${p.email}`;
}

/** Logs the greeting and installs window.hire(). Runs once per page load. */
export function initConsoleEgg(): void {
	if (typeof window === "undefined" || window.hire) return;
	window.hire = () => hire();

	console.log("%c👋 Hey, you opened devtools.", GREETING_STYLE);
	console.log(
		`The contact form is just below the fold, or email ${profile.email}.`
	);
	console.log(
		`This site is open source → ${REPO}\n` +
			"Built as pre-rendered React on Cloudflare Pages, with self-hosted, cookie-free analytics (Pages Function → OTLP → homelab Loki → Grafana).\n" +
			"Run hire() for a contact card."
	);
}
