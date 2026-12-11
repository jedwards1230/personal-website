// A one-line hello for anyone who opens devtools. Browser-only: main.tsx calls
// initConsoleEgg() once after hydrating, so none of this runs during the
// build-time pre-render or touches the page. No events, no network calls.

/** The only line logged on page load. */
export const GREETING = "You're not supposed to see this.";

// Plain on purpose: monospace and dim, no badge or background.
const GREETING_STYLE = "font-family: monospace; color: #888;";

let logged = false;

/** Logs the greeting. Runs once per page load. */
export function initConsoleEgg(): void {
	if (typeof window === "undefined" || logged) return;
	logged = true;
	console.log(`%c${GREETING}`, GREETING_STYLE);
}
