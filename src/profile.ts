/**
 * Who the page is about. App.tsx renders it; index.html's <title>, OpenGraph
 * tags and JSON-LD repeat the same name, role, email and GitHub URL (the
 * "head metadata" e2e test fails if they drift apart).
 */

export interface ProfileLink {
	label: string;
	href: string;
}

export interface Profile {
	name: string;
	role: string;
	email: string;
	/** GitHub profile URL (index.html's JSON-LD `sameAs`). */
	github: string;
	/** Canonical site URL (index.html's canonical link and og:url). */
	site: string;
	/** Short bio shown under the role. Omitted until written. */
	summary?: string;
	/** Profile links listed under the summary. Empty until added. */
	links: ProfileLink[];
}

export const profile: Profile = {
	name: "Justin Edwards",
	role: "Platform Engineer",
	email: "justin@jedwards.cc",
	github: "https://github.com/jedwards1230",
	site: "https://jedwards.cc/",
	links: [],
};
