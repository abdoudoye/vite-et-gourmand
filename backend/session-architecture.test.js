"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { LocalSessionStore } = require("./src/sessions/LocalSessionStore.js");
const { PostgresSessionStore } = require("./src/sessions/PostgresSessionStore.js");
const { readSessionConfig, createSession } = require("./src/sessions/session-config.js");
const { sameOriginMutation } = require("./src/middlewares/sameOriginMutation.js");
const { SESSION_DURATION } = require("./src/sessions/constants.js");
const invoke = (store, action, ...args) => new Promise((resolve, reject) => store[action](...args, (error, value) => error ? reject(error) : resolve(value)));

test("sessions : façade historique conserve les classes, fonctions et durée", () => {
  const legacy = require("./auth-session.js");
  assert.deepEqual(Object.keys(legacy).sort(), ["LocalSessionStore", "PostgresSessionStore", "SESSION_DURATION", "createSession", "readSessionConfig", "sameOriginMutation"]);
  assert.equal(legacy.LocalSessionStore, LocalSessionStore);
  assert.equal(legacy.PostgresSessionStore, PostgresSessionStore);
  assert.equal(legacy.readSessionConfig, readSessionConfig);
  assert.equal(legacy.createSession, createSession);
  assert.equal(legacy.sameOriginMutation, sameOriginMutation);
  assert.equal(legacy.SESSION_DURATION, 2 * 60 * 60 * 1000);
});

test("store mémoire : SID haché, copie des données, expiration minimale et destruction", async () => {
  let time = 1800000000000;
  const store = new LocalSessionStore({ now: () => time, maximum: 1 });
  const sid = "identifiant-fictif-non-journalise";
  const data = { userId: "1", loggedAt: time, cookie: { expires: new Date(time + 2 * SESSION_DURATION) } };
  await invoke(store, "set", sid, data);
  assert.ok(!store.entries.has(sid));
  assert.equal(store.entries.size, 1);
  const retrieved = await invoke(store, "get", sid);
  retrieved.userId = "2";
  assert.equal((await invoke(store, "get", sid)).userId, "1");
  await assert.rejects(invoke(store, "set", "autre-sid", data), { message: "Sessions indisponibles." });
  time += SESSION_DURATION;
  assert.equal(await invoke(store, "get", sid), null);
  assert.equal(store.entries.size, 0);
  const short = { userId: "1", loggedAt: time, cookie: { expires: new Date(time + 1000) } };
  await invoke(store, "set", sid, short);
  time += 1000;
  assert.equal(await invoke(store, "get", sid), null);
  short.loggedAt = time;
  short.cookie.expires = new Date(time + 1000);
  await invoke(store, "set", sid, short);
  await invoke(store, "destroy", sid);
  assert.equal(await invoke(store, "get", sid), null);
});

test("store PostgreSQL : paramètres séparés, SID haché, expiration minimale et suppression", async () => {
  const calls = [];
  const sid = "sid-fictif'; SELECT secret; --";
  const key = createHash("sha256").update(sid).digest("hex");
  const time = 1800000000000;
  const data = { userId: "1", loggedAt: time, cookie: { expires: new Date(time + 2 * SESSION_DURATION) } };
  const store = new PostgresSessionStore({ async query(...args) { calls.push(args); return { rows: [{ session_data: data }] }; } });
  assert.equal(await invoke(store, "get", sid), data);
  assert.deepEqual(calls[0], ["SELECT session_data FROM vg.web_sessions WHERE sid_digest=$1 AND expires_at>now()", [key]]);
  await invoke(store, "set", sid, data);
  assert.match(calls[1][0], /VALUES \(\$1,\$2::jsonb,\$3\)/);
  assert.deepEqual(calls[1][1], [key, JSON.stringify(data), new Date(time + SESSION_DURATION)]);
  await invoke(store, "destroy", sid);
  assert.deepEqual(calls[2], ["DELETE FROM vg.web_sessions WHERE sid_digest=$1", [key]]);
  assert.ok(!JSON.stringify(calls).includes(sid));
  data.cookie.expires = new Date(time + 1000);
  await invoke(store, "set", sid, data);
  assert.equal(calls[3][1][2].getTime(), time + 1000);
});

test("store PostgreSQL : session absente et erreurs génériques pour get/set/destroy", async () => {
  assert.equal(await invoke(new PostgresSessionStore({ query: async () => ({ rows: [] }) }), "get", "sid"), null);
  const store = new PostgresSessionStore({ query: async () => { throw new Error("SELECT SENTINEL_SECRET"); } });
  for (const [action, args] of [["get", ["sid"]], ["destroy", ["sid"]],
    ["set", ["sid", { loggedAt: Date.now(), cookie: { expires: new Date() } }]]]) {
    await assert.rejects(invoke(store, action, ...args), { message: "Sessions indisponibles." });
  }
});

test("configuration de session : cookies cohérents lors de l'effacement et PostgreSQL obligatoire en production", () => {
  const config = readSessionConfig({ NODE_ENV: "production", SESSION_SECRET: "secret-fictif-session-tests-123456789", APP_ORIGIN: "https://site.example.test" });
  assert.equal(config.mode, "postgres");
  assert.throws(() => createSession({ config, database: null }), /PostgreSQL requis/);
  const sessions = createSession({ config, store: new LocalSessionStore() });
  let cleared;
  sessions.clear({ clearCookie(name, options) { cleared = { name, options }; } });
  assert.deepEqual(cleared, { name: "__Host-vg.sid", options: { httpOnly: true, sameSite: "lax", secure: true, path: "/" } });
  const local = createSession({ config: readSessionConfig({}) });
  local.clear({ clearCookie(name, options) { assert.equal(name, "vg.sid"); assert.equal(options.secure, false); } });
});

test("middleware CSRF : origine, Fetch Metadata, en-tête dédié et HTTPS conservés", () => {
  const config = { production: true, origin: "https://site.example.test" };
  for (const [headers, secure, expected] of [
    [{ "X-Requested-With": "ViteGourmand", Origin: config.origin }, true, 200],
    [{ "X-Requested-With": "ViteGourmand" }, true, 200],
    [{}, true, 403],
    [{ "X-Requested-With": "ViteGourmand", Origin: "https://evil.example.test" }, true, 403],
    [{ "X-Requested-With": "ViteGourmand", "Sec-Fetch-Site": "cross-site" }, true, 403],
    [{ "X-Requested-With": "ViteGourmand" }, false, 503]
  ]) {
    let status = 200, next = 0;
    const res = { status(value) { status = value; return this; }, json(body) { assert.ok(!JSON.stringify(body).includes("SECRET")); } };
    sameOriginMutation(config)({ secure, get: name => headers[name] }, res, () => { next++; });
    assert.equal(status, expected);
    assert.equal(next, expected === 200 ? 1 : 0);
  }
});
