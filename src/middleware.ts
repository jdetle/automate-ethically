// Blanket server-side error coverage for every on-demand route (guide,
// speech, geo — the only three that ever run this Node process at request
// time; every other page is static and served directly by nginx, never
// touching this file). The three routes already have their own targeted
// try/catch around the specific calls likely to fail (Anthropic, OpenAI,
// Turnstile) — this middleware exists for everything else: a bug in request
// parsing, a bad assumption in shared code, an Astro-internal render error.
// Without it, that class of error would just become a generic 500 with zero
// Sentry visibility, since it never reaches any of the routes' own catch
// blocks.
import { defineMiddleware, sequence } from "astro:middleware";
import { BASE } from "./lib/base";
import { initSentry, Sentry } from "./lib/sentry";

initSentry();

const reportErrors = defineMiddleware(async (_context, next) => {
	try {
		return await next();
	} catch (err) {
		Sentry.captureException(err);
		throw err;
	}
});

// Pages and Markdown link to each other from the root ("/act"). When the site
// is mounted under a path, this adds that path to every such link, so authors
// never have to remember it. Astro already adds it to the assets it bundles.
// "/" and "/#section" lose their slash, because the home page is at the bare path.
const ROOT_LINK = new RegExp(`(\\s(?:href|src)=")/(?!/|${BASE.slice(1)}(?:[/"#?]))(?=(["#?])?)`, "g");

const mountLinks = defineMiddleware(async (_context, next) => {
	const response = await next();
	if (!BASE || !response.headers.get("content-type")?.includes("text/html")) return response;
	const html = (await response.text()).replace(ROOT_LINK, (_, attribute, home) =>
		home ? `${attribute}${BASE}` : `${attribute}${BASE}/`,
	);
	return new Response(html, response);
});

export const onRequest = sequence(reportErrors, mountLinks);
