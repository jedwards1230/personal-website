// Self-hosted, cookieless analytics: beacons go to the /api/collect Pages
// Function (functions/api/collect.ts). No cookies, storage, or identifiers.
// Skipped entirely when the visitor sends Global Privacy Control or DNT.
//
// The server derives everything else (geo, device, language, campaign params,
// link host) and forwards only coarse values; nothing is read from the device.

type EventType = "pageview" | "email_click" | "outbound_click" | "engagement";

interface Extra {
	link?: string;
	seconds?: number;
}

function send(type: EventType, extra: Extra = {}): void {
	const body = JSON.stringify({
		type,
		path: location.pathname,
		referrer: document.referrer,
		query: location.search,
		...extra,
	});
	const blob = new Blob([body], { type: "application/json" });
	if (navigator.sendBeacon?.("/api/collect", blob)) return;
	fetch("/api/collect", {
		method: "POST",
		body,
		headers: { "Content-Type": "application/json" },
		keepalive: true,
	}).catch(() => {});
}

function onClick(e: MouseEvent): void {
	const link = (e.target as Element | null)?.closest?.("a[href]");
	if (!(link instanceof HTMLAnchorElement)) return;
	if (link.protocol === "mailto:") {
		send("email_click");
		return;
	}
	if (
		(link.protocol === "http:" || link.protocol === "https:") &&
		link.hostname !== location.hostname
	) {
		send("outbound_click", { link: link.href });
	}
}

/**
 * Accumulate time while the page is visible and send it once, on the first
 * `visibilitychange` to hidden or `pagehide`, whichever comes first.
 */
function trackEngagement(): void {
	let visibleMs = 0;
	let visibleSince: number | null =
		document.visibilityState === "visible" ? performance.now() : null;
	let sent = false;

	const pause = () => {
		if (visibleSince !== null) {
			visibleMs += performance.now() - visibleSince;
			visibleSince = null;
		}
	};
	const flush = () => {
		pause();
		if (sent) return;
		sent = true;
		const seconds = Math.floor(visibleMs / 1000);
		if (seconds >= 1) send("engagement", { seconds });
	};

	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden") flush();
		else if (visibleSince === null) visibleSince = performance.now();
	});
	window.addEventListener("pagehide", flush);
}

export function initAnalytics(): void {
	const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
	if (nav.globalPrivacyControl === true || nav.doNotTrack === "1") return;

	send("pageview");
	document.addEventListener("click", onClick);
	trackEngagement();
}
