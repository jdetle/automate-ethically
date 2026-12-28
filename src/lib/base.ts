// Where the site is mounted. "" on its own domain, "/automate-ethically" on
// jdetle.com. Set at build time by SITE_BASE (see astro.config.mjs).
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/** The full address of the home page, with no trailing slash. */
export const HOME = `${import.meta.env.SITE.replace(/\/$/, "")}${BASE}`;
