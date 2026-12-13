"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const { createApp } = require("./app.js");
const { MenuController } = require("./src/controllers/MenuController.js");

async function withServer(app, work) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try { await work(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test("catalogue : variantes d'URL et méthodes conservent le routage Express initial", async () => {
  // Référence indépendante : déclaration exacte de la route avant refactorisation.
  const initial = express();
  initial.get("/api/menus", (_req, res) => res.json([]));
  initial.use("/api", (_req, res) => res.status(404).json({ error: "Ressource introuvable." }));
  let queries = 0;
  const current = createApp({ database: { async query() { queries++; return { rows: [] }; } } });
  await withServer(initial, async reference => withServer(current, async base => {
    for (const url of ["/api/menus", "/api/menus/", "/api/menus//", "/api/menus///",
      "/api/menus/other", "/api/menus.json", "/API/MENUS", "/api/menus?theme=Nature"]) {
      for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
        const before = queries;
        const expected = await fetch(reference + url, { method });
        const actual = await fetch(base + url, { method });
        assert.equal(actual.status, expected.status, `${method} ${url}`);
        assert.equal(await actual.text(), await expected.text(), `${method} ${url}`);
        assert.equal(actual.headers.get("allow"), expected.headers.get("allow"));
        assert.equal(actual.headers.get("cache-control"), "no-store");
        assert.equal(actual.headers.get("x-powered-by"), null);
        assert.equal(queries - before, expected.status === 200 && ["GET", "HEAD"].includes(method) ? 1 : 0);
      }
    }
  }));
});

test("gestionnaire global : JSON invalide, taille excessive et erreur interne restent génériques", async () => {
  const app = createApp();
  app.param("id", () => { throw new Error("SENTINEL_SECRET SQL interne"); });
  await withServer(app, async base => {
    for (const [body, status, message] of [
      ["{", 400, "JSON invalide."],
      [JSON.stringify({ text: "x".repeat(17000) }), 413, "Formulaire trop volumineux."]
    ]) {
      const res = await fetch(base + "/api/auth/register", {
        method: "POST", headers: { "Content-Type": "application/json" }, body
      });
      assert.equal(res.status, status);
      assert.deepEqual(await res.json(), { error: message });
      assert.equal(res.headers.get("cache-control"), "no-store");
    }
    const res = await fetch(base + "/api/orders/1");
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: "Service indisponible. Réessayez plus tard." });
  });
});

test("gestionnaire global : couvre aussi une erreur transmise par la route catalogue", async t => {
  // Simule une future erreur de routage qui ne passe pas par le catch du service.
  const mocked = t.mock.method(MenuController.prototype, "list", (_req, _res, next) => {
    next(new Error("SENTINEL_SECRET SQL interne"));
  });
  const app = createApp();
  mocked.mock.restore();
  await withServer(app, async base => {
    const res = await fetch(base + "/api/menus");
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: "Service indisponible. Réessayez plus tard." });
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-powered-by"), null);
    const missing = await fetch(base + "/api/inconnue");
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "Ressource introuvable." });
  });
});
