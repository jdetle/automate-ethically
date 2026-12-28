import node from "@astrojs/node";
import sitemap from "@astrojs/sitemap";
import pagefindDev from "./integrations/pagefind-dev.mjs";
import { defineConfig } from "astro/config";

// The site can live on its own domain or under a path on jdetle.com.
// scripts/export-to-jdetle.sh sets both of these.
export default defineConfig({
	site: process.env.SITE_ORIGIN ?? "https://automate-ethically.com",
	base: process.env.SITE_BASE ?? "/",
	trailingSlash: "never",
	build: {
		inlineStylesheets: "auto",
	},
	integrations: [sitemap(), pagefindDev()],
	// Every page still prerenders to static HTML by default (output: "static"'s
	// behavior is unchanged) — the adapter only exists so the one route that
	// opts out via `export const prerender = false` (src/pages/api/guide.ts)
	// can run on demand. Nothing else about the zero-JS-by-default site
	// changes: this is additive, not a switch to SSR.
	adapter: node({ mode: "standalone" }),
});
