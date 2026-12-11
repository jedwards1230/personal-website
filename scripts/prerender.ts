/**
 * Post-build step: render App to HTML and inject it into dist/index.html so
 * clients that never run JavaScript (crawlers, link previews, AI agents) get
 * the page content. main.tsx then hydrates it.
 *
 * Expects `vite build` (client, dist/) and `vite build --ssr` (dist-ssr/) to
 * have run first; see the `build` script in package.json.
 */

import { readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
const htmlPath = resolve(root, "dist/index.html");
const ssrDir = resolve(root, "dist-ssr");
const placeholder = '<div id="root"></div>';

const { render } = (await import(
	pathToFileURL(resolve(ssrDir, "entry-server.js")).href
)) as { render: () => string };

const html = await readFile(htmlPath, "utf8");
if (html.split(placeholder).length !== 2) {
	throw new Error(`expected exactly one ${placeholder} in ${htmlPath}`);
}
const body = render();
await writeFile(
	htmlPath,
	html.replace(placeholder, () => `<div id="root">${body}</div>`)
);
await rm(ssrDir, { recursive: true, force: true });
console.log(`prerendered ${body.length} bytes into ${htmlPath}`);
