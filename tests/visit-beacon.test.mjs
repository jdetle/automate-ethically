import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";

const code = readFileSync(new URL("../public/beacon.js", import.meta.url), "utf8");
test("views and actions share only opted-in IDs and omit private referrer details", () => {
  let toggle;
  const button = { addEventListener: (_, fn) => { toggle = fn; } };
  const store = new Map();
  const bodies = [];
  const env = {
    localStorage: { getItem: key => store.get(key), setItem: (key,v) => store.set(key,v), removeItem: key => store.delete(key) },
    URL, crypto: globalThis.crypto, innerWidth: 850, navigator: {}, addEventListener() {},
    location: { pathname: "/test", origin: "https://site.test" },
    document: { getElementById: id => id === "visit-choice" ? button : {}, referrer: "https://search.test/private?q=hidden" },
    fetch: async (_, opts) => bodies.push(JSON.parse(opts.body)),
  };
  const view = () => runInNewContext(code, env);
  view();
  assert.equal(store.size, 0);
  assert.equal(bodies[0].identity, undefined);
  assert.equal(bodies[0].context.referrer, "search.test");
  toggle();
  view();
  env.aeSignal("guide.voice_ready");
  assert.ok(bodies[1].identity.session_id);
  assert.deepEqual(bodies[1].identity, bodies[2].identity);
  toggle();
  view();
  assert.equal(bodies[3].identity, undefined);
  assert.equal(store.size, 0);
  env.navigator.globalPrivacyControl = true;
  view();
  assert.equal(bodies.length, 4);
});
