"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createHmac } = require("node:crypto");
const express = require("express");
const session = require("express-session");
const { createApp } = require("./app");
const { hash } = require("./order-rules");
const { readSessionConfig, SESSION_DURATION } = require("./auth-session");
const { createEmployeeOrdersRouter, registerEmployeeOrderRoutes } = require("./src/routes/employee-orders.routes");
const { createAdminEmployeesRouter, registerAdminEmployeeRoutes } = require("./src/routes/admin-employees.routes");
const { createAdminMenusRouter, registerAdminMenuRoutes } = require("./src/routes/admin-menus.routes");
const { createReviewsRouter, registerReviewRoutes } = require("./src/routes/reviews.routes");

const now = Date.parse("2030-01-02T12:00:00Z");
const secret = "secret-fictif-parameter-callback-tests-123456";
const menu = { id: "1", title: "Fictif", description: "Fictif", themeId: "1", dietId: "1", minimumPeople: 6, basePriceCents: 18000, stock: 5, orderConditions: "Fictif", storageConditions: "Frais", noticeHours: 72, isDemo: true, archivedAt: null };
const { id, isDemo, archivedAt, ...editable } = menu;
const routes = [
  { method: "GET", url: "/api/employee/orders/1", role: "administrateur", expected: 200 },
  { method: "POST", url: "/api/employee/orders/1/decision", role: "administrateur", body: { status: "accepte" }, expected: 409 },
  { method: "POST", url: "/api/admin/employees/1/deactivate", role: "administrateur", body: {}, expected: 200, limit: 1024 },
  { method: "POST", url: "/api/admin/menus/1", role: "administrateur", body: { ...editable, version: hash(menu) }, expected: 200, limit: 48 * 1024 },
  { method: "POST", url: "/api/admin/reviews/1/moderate", role: "administrateur", body: { status: "valide" }, expected: 200, limit: 1024 },
  { method: "POST", url: "/api/orders/1/review", role: "utilisateur", body: { rating: 5, comment: "Avis fictif" }, expected: 201, limit: 16 * 1024 }
];

async function withApp(hook, work) {
  let role = "administrateur";
  const calls = [], events = [];
  const query = async (sql, values) => {
    calls.push([sql, values]); events.push("sql");
    if (sql.startsWith("SELECT role_code,is_active FROM")) return { rows: [{ role_code: "employe", is_active: true }] };
    if (sql.includes("FROM vg.users WHERE id=$1")) return { rows: [{ id: "7", role_code: role, is_active: true, deactivated_at: null }] };
    if (sql.startsWith("SELECT id FROM vg.orders")) return { rows: [{ id: "1" }] };
    if (sql.startsWith("SELECT status_code")) return { rows: [{ status_code: "terminee", is_demo: true }] };
    if (sql.startsWith("SELECT order_id")) return { rows: [{ order_id: "1", moderation_status: "en_attente" }] };
    if (sql.includes("FROM vg.menus WHERE id=$1") || sql.startsWith("UPDATE vg.menus")) return { rows: [menu] };
    if (sql.startsWith("SELECT id FROM vg.themes") || sql.startsWith("SELECT id FROM vg.diets") || sql.startsWith("INSERT INTO vg.reviews")) return { rows: [{ id: "1" }] };
    if (sql.startsWith("SELECT o.id")) return { rows: [{ id: "1", totalCents: "18000" }] };
    return { rows: [] };
  };
  class TestStore extends session.Store {
    get(_sid, cb) { events.push("session"); cb(null, { cookie: { expires: new Date(now + SESSION_DURATION), maxAge: SESSION_DURATION }, userId: "7", loggedAt: now }); }
  }
  const database = { query, transaction: async work => work({ query }) };
  const app = createApp({ database, now: () => now, sessionConfig: readSessionConfig({ SESSION_SECRET: secret }), sessionStore: new TestStore() });
  app.param("id", (req, res, next, value) => { events.push("param"); hook(req, res, next, value); });
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  const signature = createHmac("sha256", secret).update("session-fictive").digest("base64").replace(/=+$/, "");
  const cookie = `vg.sid=${encodeURIComponent(`s:session-fictive.${signature}`)}`;
  const call = (route, overrides = {}) => {
    role = route.role; calls.length = 0; events.length = 0;
    return fetch(`http://127.0.0.1:${server.address().port}${route.url}`, {
      method: route.method,
      headers: { Cookie: cookie, "Content-Type": "application/json", "X-Requested-With": "ViteGourmand", ...overrides.headers },
      ...(route.method === "POST" ? { body: overrides.rawBody ?? JSON.stringify(route.body) } : {})
    });
  };
  try { await work({ call, calls, events }); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test("app.param : callback ajouté après createApp appelé une seule fois sur les six chemins", async () => {
  const seen = [];
  await withApp((_req, _res, next, value) => { seen.push(value); next(); }, async ({ call, events }) => {
    for (const route of routes) {
      const before = seen.length, res = await call(route); await res.text();
      assert.equal(res.status, route.expected, route.url);
      assert.equal(seen.length - before, 1, route.url); assert.equal(seen.at(-1), "1");
      assert.equal(events[0], "param"); assert.ok(events.indexOf("session") < events.indexOf("sql"));
    }
  });
});

test("app.param : refus explicite interrompt session et SQL sur les six chemins", async () => {
  await withApp((_req, res) => res.status(422).json({ error: "Identifiant refusé pour le test." }), async ({ call, calls, events }) => {
    for (const route of routes) {
      const res = await call(route); assert.equal(res.status, 422);
      assert.deepEqual(await res.json(), { error: "Identifiant refusé pour le test." });
      assert.deepEqual(events, ["param"]); assert.equal(calls.length, 0);
    }
  });
});

test("app.param : erreurs levées ou transmises sont propagées et masquées par le gestionnaire global", async () => {
  for (const mode of ["throw", "next"]) {
    await withApp((_req, _res, next) => {
      const error = new Error("DETAIL_INTERNE_FICTIF_SQL");
      if (mode === "throw") throw error;
      next(error);
    }, async ({ call, calls, events }) => {
      for (const route of routes) {
        const res = await call(route); assert.equal(res.status, 503);
        assert.deepEqual(await res.json(), { error: "Service indisponible. Réessayez plus tard." });
        assert.deepEqual(events, ["param"]); assert.equal(calls.length, 0);
      }
    });
  }
});

test("app.param : HEAD du détail et next('route') conservent leurs effets historiques", async () => {
  await withApp((_req, _res, next) => next(), async ({ call, events }) => {
    const res = await call({ ...routes[0], method: "HEAD" });
    assert.equal(res.status, 200); assert.equal(await res.text(), "");
    assert.equal(events.filter(x => x === "param").length, 1);
  });
  await withApp((_req, _res, next) => next("route"), async ({ call, calls, events }) => {
    for (const route of routes) {
      const res = await call(route); assert.equal(res.status, 404); await res.text();
      assert.deepEqual(events, ["param"]); assert.equal(calls.length, 0);
    }
  });
});

test("app.param : poursuivre ne contourne ni authentification, ni rôles, ni validation d'identifiant", async () => {
  await withApp((_req, _res, next) => next(), async ({ call, calls }) => {
    for (const route of routes) {
      let res = await call(route, { headers: { Cookie: "" } }); assert.equal(res.status, 401); await res.text(); assert.equal(calls.length, 0);
      res = await call({ ...route, role: route.role === "utilisateur" ? "employe" : "utilisateur" });
      assert.equal(res.status, 403); await res.text();
      res = await call({ ...route, url: route.url.replace("/1", "/0") });
      assert.equal(res.status, 404); await res.text();
    }
  });
});

test("app.param : CSRF, parsing JSON et limites restent appliqués après le callback", async () => {
  await withApp((_req, _res, next) => next(), async ({ call, calls, events }) => {
    for (const route of routes.filter(r => r.method === "POST")) {
      for (const headers of [{ "X-Requested-With": "" }, { Origin: "https://autre.example.test" }, { "Sec-Fetch-Site": "cross-site" }]) {
        const res = await call(route, { headers, rawBody: "{" }); assert.equal(res.status, 403); await res.text();
        assert.deepEqual(events, ["param"]); assert.equal(calls.length, 0);
      }
      for (const [rawBody, expected] of [["{", 400], [JSON.stringify({ text: "a".repeat((route.limit ?? 4096) + 1) }), 413]]) {
        const res = await call(route, { rawBody }); assert.equal(res.status, expected); await res.text();
        assert.deepEqual(events, ["param"]); assert.equal(calls.length, 0);
      }
    }
  });
});

test("factories historiques : mêmes routes et middlewares que les fonctions d'enregistrement", async () => {
  const specs = [
    [createEmployeeOrdersRouter, registerEmployeeOrderRoutes, [["GET", "/api/employee/orders"], ["GET", "/api/employee/orders/1"], ["POST", "/api/employee/orders/1/decision"]]],
    [createAdminEmployeesRouter, registerAdminEmployeeRoutes, [["GET", "/api/admin/employees"], ["POST", "/api/admin/employees"], ["POST", "/api/admin/employees/1/deactivate"]]],
    [createAdminMenusRouter, registerAdminMenuRoutes, [["GET", "/api/admin/menus"], ["POST", "/api/admin/menus/1"]]],
    [createReviewsRouter, registerReviewRoutes, [["GET", "/api/admin/reviews"], ["POST", "/api/admin/reviews/1/moderate"], ["POST", "/api/orders/1/review"]]]
  ];
  for (const [factory, register, paths] of specs) {
    const results = [];
    for (const direct of [false, true]) {
      const app = express(), events = [];
      const handler = (req, res) => { events.push("handler"); res.json({ events, body: req.body ?? null }); };
      const controller = Object.fromEntries(["list", "detail", "decision", "create", "deactivate", "update", "moderate"].map(name => [name, handler]));
      const middlewares = { mutation: (_req, _res, next) => { events.push("mutation"); next(); }, sessionMiddleware: (req, _res, next) => { events.push(req.method === "POST" && req.body?.fictif ? "session-after-json" : "session"); next(); } };
      if (direct) register(app, controller, middlewares); else app.use(factory(controller, middlewares));
      app.use((_req, res) => res.status(404).end());
      const server = app.listen(0, "127.0.0.1"); await once(server, "listening"); const rows = [];
      try {
        for (const [method, url] of [...paths, ["OPTIONS", paths[0][1]], ["DELETE", paths[0][1]]]) {
          events.length = 0;
          const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "Content-Type": "application/json" }, ...(method === "POST" ? { body: JSON.stringify({ fictif: true }) } : {}) });
          const text = await res.text(); rows.push([res.status, text]);
          if (method === "POST") assert.deepEqual(events, ["mutation", "session-after-json", "handler"]);
        }
      } finally { await new Promise(resolve => server.close(resolve)); }
      results.push(rows);
    }
    assert.deepEqual(results[0], results[1]);
  }
});
