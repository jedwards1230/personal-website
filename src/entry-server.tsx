import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import App from "./App";

/**
 * Build-time render of the page (scripts/prerender.ts injects it into
 * dist/index.html). Must match the tree main.tsx hydrates.
 */
export function render(): string {
	return renderToString(
		<StrictMode>
			<App />
		</StrictMode>
	);
}
