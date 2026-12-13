"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createHmac } = require("node:crypto");
const session = require("express-session");
const { PGlite } = require("@electric-sql/pglite");
const { createApp } = require("./app.js");
const { adminHandlers } = require("./admin.js");
const { reviewHandlers } = require("./reviews.js");
const { readSessionConfig, SESSION_DURATION } = require("./auth-session.js");
const { ReferenceRepository } = require("./src/repositories/ReferenceRepository.js");
const { ReferenceService } = require("./src/services/ReferenceService.js");
const { ReferenceController } = require("./src/controllers/ReferenceController.js");
const { PublicReviewRepository, PUBLIC_REVIEWS_SQL } = require("./src/repositories/PublicReviewRepository.js");
const { PublicReviewService } = require("./src/services/PublicReviewService.js");
const { PublicReviewController } = require("./src/controllers/PublicReviewController.js");

const themes = [{ id: "1", name: "Nature" }];
const diets = [{ id: "2", name: "Végétalien" }];
const reviews = [{ id: "9007199254740993", rating: 5, comment: "Avis fictif", isDemo: true, createdAt: "2026-01-01" }];
const now = 1800000000000;
function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; } };
}
function fakeDatabase(role = "administrateur", extra = {}) {
  return { async query(sql) {
    if (sql.includes("FROM vg.users")) return { rows: [{ id: "1", role_code: role, is_active: true, deactivated_at: null, ...extra }] };
    if (sql.includes("FROM vg.themes")) return { rows: themes };
    if (sql.includes("FROM vg.diets")) return { rows: diets };
    if (sql === PUBLIC_REVIEWS_SQL) return { rows: reviews };
    throw new Error("SQL inattendu");
  } };
}

test("référentiels : deux requêtes fixes, ordre conservé et dépendances injectées", async () => {
  const calls = [];
  const database = { async query(...args) {
    calls.push(args);
    return { rows: calls.length === 1 ? themes : diets };
  } };
  const service = new ReferenceService(new ReferenceRepository(database));
  const res = response();
  const controller = new ReferenceController(service, handler => handler);
  const list = controller.list;
  await list({}, res);
  assert.deepEqual(res.body, { themes, diets });
  assert.deepEqual(calls, [["SELECT id::text,name FROM vg.themes ORDER BY name"], ["SELECT id::text,name FROM vg.diets ORDER BY name"]]);
});

test("référentiels : panne propagée sans lancer la deuxième lecture", async () => {
  let calls = 0;
  const error = new Error("SQL secret");
  const service = new ReferenceService(new ReferenceRepository({ query: async () => { calls++; throw error; } }));
  await assert.rejects(service.findAll(), caught => caught === error);
  assert.equal(calls, 1);
  assert.deepEqual(await new ReferenceService({ findThemes: async () => [], findDiets: async () => [] }).findAll(), { themes: [], diets: [] });
});

test("avis publics : une seule requête, identifiants texte et handler détaché", async () => {
  const calls = [];
  const repository = new PublicReviewRepository({ query: async (...args) => { calls.push(args); return { rows: reviews }; } });
  const controller = new PublicReviewController(new PublicReviewService(repository));
  const list = controller.list;
  const res = response();
  await list({}, res);
  assert.equal(res.body, reviews);
  assert.equal(res.body[0].id, "9007199254740993");
  assert.deepEqual(calls, [[PUBLIC_REVIEWS_SQL]]);
});

test("avis publics : erreurs masquées, résultats vides et adaptateur historique équivalent", async () => {
  for (const database of [fakeDatabase(), { query: async () => ({ rows: [] }) }, null,
    { query: async () => { throw new Error("SELECT SENTINEL_SECRET"); } }]) {
    const direct = new PublicReviewController(new PublicReviewService(new PublicReviewRepository(database)));
    const a = response(), b = response();
    await direct.list({}, a);
    await reviewHandlers({ database }).publicList({}, b);
    assert.equal(a.statusCode, b.statusCode);
    assert.deepEqual(a.body, b.body);
    if (!database || a.statusCode === 503) assert.deepEqual(a.body, { error: "Avis indisponibles." });
  }
});

test("adaptateur administratif : autorisation et erreurs historiques préservées", async () => {
  for (const [database, loggedAt, expected, message] of [
    [fakeDatabase(), now, 200],
    [fakeDatabase("employe"), now, 403, "Accès réservé aux administrateurs actifs."],
    [fakeDatabase("utilisateur"), now, 403, "Accès réservé aux administrateurs actifs."],
    [fakeDatabase("administrateur", { is_active: false }), now, 401, "Authentification requise."],
    [fakeDatabase(), now - SESSION_DURATION, 401, "Authentification requise."],
    [null, now, 503, "Administration indisponible."],
    [{ query: async () => { throw new Error("SQL secret"); } }, now, 503, "Administration indisponible. Réessayez plus tard."]
  ]) {
    const res = response();
    await adminHandlers({ database, now: () => now }).references({ session: { userId: "1", loggedAt } }, res);
    assert.equal(res.statusCode, expected);
    assert.deepEqual(res.body, expected === 200 ? { themes, diets } : { error: message });
  }
});

async function withServer(database, role, work) {
  const secret = "secret-fictif-reference-tests-123456789";
  class TestStore extends session.Store {
    get(_sid, callback) { callback(null, { cookie: { expires: new Date(now + SESSION_DURATION), maxAge: SESSION_DURATION }, userId: "1", loggedAt: now }); }
  }
  const app = createApp({ database, now: () => now, sessionConfig: readSessionConfig({ SESSION_SECRET: secret }), sessionStore: new TestStore() });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const signature = createHmac("sha256", secret).update("session-fictive").digest("base64").replace(/=+$/, "");
  const headers = role ? { Cookie: `vg.sid=${encodeURIComponent(`s:session-fictive.${signature}`)}` } : {};
  try { await work(`http://127.0.0.1:${server.address().port}`, headers); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

test("HTTP référentiels : anonyme 401, client/employé 403 et administrateur 200", async () => {
  for (const role of [null, "utilisateur", "employe", "administrateur"]) {
    await withServer(fakeDatabase(role), role, async (base, headers) => {
      const res = await fetch(base + "/api/admin/references", { headers });
      assert.equal(res.status, role === null ? 401 : role === "administrateur" ? 200 : 403);
      assert.equal(res.headers.get("cache-control"), "no-store");
      if (res.status === 200) assert.deepEqual(await res.json(), { themes, diets });
    });
  }
});

test("HTTP : variantes des deux routes, méthodes non déclarées et absence d'accès SQL", async () => {
  let queries = 0;
  const original = fakeDatabase();
  const database = { query: (...args) => { queries++; return original.query(...args); } };
  await withServer(database, "administrateur", async (base, headers) => {
    for (const route of ["/api/admin/references", "/api/reviews"]) {
      for (const suffix of ["", "/", "//", "/other", "?ignored=1"]) {
        for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
          const before = queries;
          const res = await fetch(base + route + suffix, { method, headers });
          const ok = ["GET", "HEAD"].includes(method) && ["", "/", "?ignored=1"].includes(suffix);
          assert.equal(res.status, ok ? 200 : 404, `${method} ${route}${suffix}`);
          assert.equal(res.headers.get("cache-control"), "no-store");
          assert.equal(res.headers.get("x-powered-by"), null);
          assert.equal(queries - before, ok ? (route === "/api/admin/references" ? 3 : 1) : 0);
        }
      }
    }
  });
});

test("HTTP avis publics : aucune session requise, pannes sans fuite SQL", async () => {
  for (const [database, expected] of [[fakeDatabase(), 200], [null, 503], [{ query: async () => { throw new Error("SQL secret"); } }, 503]]) {
    await withServer(database, null, async base => {
      const res = await fetch(base + "/api/reviews");
      assert.equal(res.status, expected);
      assert.deepEqual(await res.json(), expected === 200 ? reviews : { error: "Avis indisponibles." });
      assert.equal(res.headers.get("set-cookie"), null);
    });
  }
});

test("SQL en mémoire : référentiels triés, seuls les 20 derniers avis validés de commandes terminées sont publics", async () => {
  const db = new PGlite();
  try {
    // Schéma minimal isolé : aucune connexion réseau ni modification des scripts du projet.
    await db.exec(`CREATE SCHEMA vg;
      CREATE TABLE vg.themes(id bigint, name text);
      CREATE TABLE vg.diets(id bigint, name text);
      CREATE TABLE vg.orders(id bigint, status_code text);
      CREATE TABLE vg.reviews(id bigint,order_id bigint,rating int,comment text,is_demo boolean,created_at timestamptz,moderation_status text);
      INSERT INTO vg.themes VALUES(2,'Z'),(1,'A'); INSERT INTO vg.diets VALUES(2,'Z'),(1,'A');
      INSERT INTO vg.orders VALUES(1,'terminee'),(2,'livre');
      INSERT INTO vg.reviews SELECT n,1,5,'Avis fictif',true,'2026-01-01', 'valide' FROM generate_series(1,25) n;
      INSERT INTO vg.reviews VALUES(26,1,1,'En attente',true,'2026-01-02','en_attente'),
        (27,1,1,'Refusé',true,'2026-01-02','refuse'),(28,2,1,'Non terminée',true,'2026-01-02','valide');`);
    const references = await new ReferenceService(new ReferenceRepository(db)).findAll();
    assert.deepEqual(references.themes.map(row => row.name), ["A", "Z"]);
    assert.deepEqual(references.diets.map(row => row.name), ["A", "Z"]);
    const rows = await new PublicReviewService(new PublicReviewRepository(db)).findAll();
    assert.deepEqual(rows.map(row => row.id), Array.from({ length: 20 }, (_, i) => String(25 - i)));
    assert.deepEqual(Object.keys(rows[0]).sort(), ["comment", "createdAt", "id", "isDemo", "rating"]);
  } finally { await db.close(); }
});
