// Pageview beacon, plus a named-event hook for the guide — opt-in browser
// identifier, no DOM capture, no third-party origin. Envelopes go to our own
// /telemetry/ path, which nginx forwards to our own s10 tenant. See README's
// Analytics section and /privacy, which lists every field by name.
//
// This file carries no credential on purpose: anything handed to a browser is
// world-readable, so nginx attaches the ingest key server-side on the way out
// (nginx.conf.template). It lives in public/ as a plain same-origin file
// rather than an inline element so the CSP can refuse inline script outright
// — Astro inlines small bundled scripts, which would have forced
// 'unsafe-inline' back into script-src and undone the point of having a CSP.
//
// The envelope shape is s10's `SignalEnvelope` (schema `s10/2`), not a shape
// of our own invention. The first version of this file posted
// `{kind: "pageview", tenant, path, …}`, which s10 rejects outright — `page`
// is a kind, `pageview` is not, and `signal_id`/`occurred_at` are required.
// Every envelope this site ever sent was refused with a parse error, and
// because analytics is fire-and-forget nothing anywhere said so. Anything
// added here must be checked against services/s10/s10-schema/src/envelope.rs.
(() => {
	// "" on the site's own domain, "/automate-ethically" on jdetle.com.
	const script = document.currentScript?.src;
	const BASE = script ? new URL(".", script).pathname.slice(0, -1) : "";
	const ENDPOINT = `${BASE}/telemetry/v2/envelopes`;
	const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

	/**
	 * A ULID for `signal_id`, which s10 requires and uses as its idempotency
	 * key — a retried or duplicated envelope collapses to one row instead of
	 * being counted twice.
	 *
	 * It identifies the *message*, not the sender: a fresh one is minted per envelope.
	 */
	function signalId() {
		let ts = Date.now();
		let out = "";
		for (let i = 0; i < 10; i++) {
			out = CROCKFORD[ts % 32] + out;
			ts = Math.floor(ts / 32);
		}
		const rand = new Uint8Array(16);
		if (globalThis.crypto?.getRandomValues) {
			crypto.getRandomValues(rand);
		} else {
			for (let i = 0; i < 16; i++) rand[i] = Math.floor(Math.random() * 256);
		}
		for (let i = 0; i < 16; i++) out += CROCKFORD[rand[i] % 32];
		return out;
	}

	// The presence of a non-expired browser key represents explicit opt-in.
	// Storage is origin-local. There is no account, domain or device fingerprint.
	// The mount path keeps this choice separate from any other site on the origin.
	const visitKey = `s10.visit.v1${BASE}`;
	const lifetime = 180 * 86400000;
	const idle = 30 * 60000;
	function privacyBlocked() {
	  return navigator.doNotTrack === "1" || navigator.doNotTrack === "yes" ||
	    navigator.globalPrivacyControl === true;
	}

	function setVisits(allow) {
	  try {
	    if (!allow || privacyBlocked()) {
	      localStorage.removeItem(visitKey);
	      return true;
	    }
	    const now = Date.now();
	    localStorage.setItem(visitKey, JSON.stringify({
	      browser: crypto.randomUUID(), session: crypto.randomUUID(), last: now, until: now + lifetime,
	    }));
	    return true;
	  } catch { return false; }
	}

	function visitIdentity(touch = true) {
	  try {
	    if (privacyBlocked()) { setVisits(false); return; }
	    const value = localStorage.getItem(visitKey);
	    if (!value) return;
	    const record = JSON.parse(value);
	    const now = Date.now();
	    const valid = (id) => typeof id === "string" &&
	      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
	    if (!valid(record?.browser) || !valid(record.session) || !Number.isFinite(record.last) ||
	        !Number.isFinite(record.until) || record.until <= now || record.until > now + lifetime) {
	      setVisits(false);
	      return;
	    }
	    if (touch) {
	      if (now - record.last >= idle || record.last > now) record.session = crypto.randomUUID();
	      record.last = now;
	      localStorage.setItem(visitKey, JSON.stringify(record));
	    }
	    return { anonymous_id: record.browser, session_id: record.session };
	  } catch { return; }
	}

	const choice = document.getElementById("visit-choice");
	const status = document.getElementById("visit-status");
	if (choice && status) {
	    const refresh = () => {
	        const active = !!visitIdentity(false);
	        choice.hidden = privacyBlocked();
	        choice.textContent = active ? "Turn off visit counts" : "Allow visit counts";
	        status.textContent = privacyBlocked() ? "Blocked by your browser." :
	          active ? "On for this browser." : "Off for this browser.";
	    };
	    refresh();
	    addEventListener("storage", refresh);
	    choice.addEventListener("click", () => {
	        if (!setVisits(!visitIdentity(false))) {
	            status.textContent = "Could not save your choice in this browser.";
	            return;
	        }
	        refresh();
	    });
	}
	function referral() {
	    if (!document.referrer) return "$direct";
	    try {
	        const from = new URL(document.referrer);
	        if (from.origin === location.origin) return "/";
	        return ["https:", "http:"].includes(from.protocol) ? from.hostname : undefined;
	    } catch { return undefined; }
	}

	function send(fields) {
		if (privacyBlocked()) return;
		try {
			const envelope = {
				schema_version: "s10/2",
				signal_id: signalId(),
				occurred_at: new Date().toISOString(),
				...fields,
				identity: visitIdentity(),
			};
			fetch(ENDPOINT, {
				method: "POST",
				headers: { "Content-Type": "application/x-ndjson" },
				body: `${JSON.stringify(envelope)}\n`,
				keepalive: true,
				referrerPolicy: "no-referrer",
			}).catch(() => {});
		} catch {
			// analytics must never break the page
		}
	}

	const deviceType = () =>
		innerWidth < 480 ? "mobile" : innerWidth < 1024 ? "tablet" : "desktop";

	/**
	 * One named event, for behaviour the server cannot see.
	 *
	 * This exists because of a specific failure: the guide's spoken replies
	 * were reported broken, and the only evidence available was the nginx
	 * access log, which can say "no audio was ever requested" but not whether
	 * anyone asked for any. Four fixes were shipped on inference. The
	 * attributes here are deliberately a closed set of our own short strings —
	 * never a message, a reply, a URL, or anything typed.
	 */
	globalThis.aeSignal = (name, attributes) =>
		send({
			kind: "event",
			name,
			category: "guide",
			attributes: attributes || {},
			context: { pathname: location.pathname },
		});

	send({
		kind: "page",
		name: location.pathname,
		context: {
			pathname: location.pathname,
			referrer: referral(),
			device_type: deviceType(),
		},
	});
})();
