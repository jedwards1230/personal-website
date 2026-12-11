// A one-line hello for anyone who opens devtools. Browser-only: main.tsx calls
// initConsoleEgg() once after hydrating, so none of this runs during the
// build-time pre-render or touches the page. No events, no network calls.

import { type Profile, profile } from "./profile";

declare global {
	interface Window {
		/** Prints a contact card to the console. */
		hire?: () => string;
	}
}

/** The only line logged on page load. */
export const GREETING = "You're not supposed to see this.";

// Plain on purpose: monospace and dim, no badge or background.
const GREETING_STYLE = "font-family: monospace; color: #888;";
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

/**
 * Logs the greeting and installs window.hire(). Runs once per page load.
 * hire() is a hidden command: nothing in the console mentions it.
 */
export function initConsoleEgg(): void {
	if (typeof window === "undefined" || window.hire) return;
	window.hire = () => hire();

	console.log(`%c${GREETING}`, GREETING_STYLE);
}
