import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import App from "./App";
import { initAnalytics } from "./analytics";
import { initConsoleEgg } from "./consoleEgg";
import "./index.css";

const root = document.getElementById("root")!;
const app = (
	<StrictMode>
		<App />
	</StrictMode>
);

// The production build pre-renders App into #root (scripts/prerender.ts), so
// hydrate it. The Vite dev server serves an empty #root, so render instead.
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);

initAnalytics();
initConsoleEgg();
