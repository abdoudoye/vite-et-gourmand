"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { AdminAccessRepository } = require("./src/repositories/AdminAccessRepository");
const { adminHandlers } = require("./admin");
const { hash } = require("./order-rules");

const SQL = "SELECT id::text,role_code,is_active,deactivated_at FROM vg.users WHERE id=$1";
const now = 1800000000000;
const admin = { id: "7", role_code: "administrateur", is_active: true, deactivated_at: null };
const menu = { id: "1", title: "Fictif", description: "Fictif", themeId: "1", dietId: "1", minimumPeople: 6, basePriceCents: 18000, stock: 5, orderConditions: "Fictif", storageConditions: "Frais", noticeHours: 72, isDemo: true, archivedAt: null };
const { id, isDemo, archivedAt, ...editable } = menu;
const password = "ExempleFictif42!";
const operations = [
  ["createEmployee", { firstName: "Compte", lastName: "Fictif", email: "employe@example.test", phone: "0600000000", password, passwordConfirmation: password, isDemo: true }],
  ["deactivateEmployee", {}],
  ["updateMenu", { ...editable, version: hash(menu) }],
  ["moderateReview", { status: "valide" }]
];
const request = body => ({ session: { userId: "7", loggedAt: now }, params: { id: "1" }, query: {}, body });
const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; } });

function fixture({ initial = admin, locked = admin, fail = null } = {}) {
  let inside = false;
  const calls = [], events = [];
  const database = {
    async query(sql, values) {
      assert.equal(inside, false, "Une lecture verrouillée ne doit pas revenir au pool hors transaction");
      calls.push({ scope: "pool", sql, values });
      if (fail === "pool") throw new Error("DETAIL_SQL_FICTIF");
      if (sql === SQL) return { rows: initial ? [initial] : [] };
      return { rows: [] };
    },
    async transaction(work) {
      assert.equal(inside, false); inside = true; events.push("begin");
      const tx = { async query(sql, values) {
        assert.equal(this, tx); assert.equal(inside, true);
        calls.push({ scope: "tx", sql, values });
        if (sql === SQL + " FOR SHARE") {
          if (fail === "tx") throw new Error("DETAIL_SQL_FICTIF");
          return { rows: locked ? [locked] : [] };
        }
        if (sql.startsWith("INSERT INTO vg.users")) return { rows: [{ id: "8", email: "employe@example.test" }] };
        if (sql.startsWith("INSERT INTO vg.email_outbox")) return { rows: [{ id: "9" }] };
        if (sql.startsWith("SELECT role_code,is_active")) return { rows: [{ role_code: "employe", is_active: false }] };
        if (sql.includes("FROM vg.menus WHERE id=$1") || sql.startsWith("UPDATE vg.menus")) return { rows: [menu] };
        if (sql.startsWith("SELECT id FROM vg.themes") || sql.startsWith("SELECT id FROM vg.diets")) return { rows: [{ id: "1" }] };
        if (sql.startsWith("SELECT order_id")) return { rows: [{ order_id: "1", moderation_status: "valide" }] };
        if (sql.startsWith("SELECT status_code")) return { rows: [{ status_code: "terminee" }] };
        throw new Error("Requête de test inattendue");
      } };
      try { const result = await work(tx); events.push("commit"); return result; }
      catch (error) { events.push("rollback"); throw error; }
      finally { inside = false; }
    }
  };
  return { database, calls, events, handlers: adminHandlers({ database, now: () => now }) };
}

test("AdminAccessRepository : projection historique, paramètre séparé et absence de décision d'autorisation", async () => {
  const calls = [], user = { id: "9007199254740993", role_code: "utilisateur", is_active: false, deactivated_at: null };
  const repository = new AdminAccessRepository({ async query(...args) { calls.push(args); return { rows: [user] }; } });
  assert.equal(await repository.findById("7"), user);
  assert.equal(await repository.findById("1;DROP"), user);
  assert.deepEqual(calls, [[SQL, ["7"]], [SQL, ["1;DROP"]]]);
  const empty = new AdminAccessRepository({ query: async () => ({ rows: [] }) });
  assert.equal(await empty.findById("7"), undefined);
});

test("AdminAccessRepository : FOR SHARE utilise exclusivement la fonction transactionnelle injectée", async () => {
  const calls = [];
  const repository = new AdminAccessRepository({ query() { assert.fail("Accès au pool interdit ici"); } });
  const query = async (...args) => { calls.push(args); return { rows: [admin] }; };
  assert.equal(await repository.findById("7", { query, lock: true }), admin);
  assert.deepEqual(calls, [[SQL + " FOR SHARE", ["7"]]]);
});

test("AdminAccessRepository : erreurs initiales et transactionnelles remontent sans transformation", async () => {
  const error = new Error("Erreur fictive non exposable");
  const repository = new AdminAccessRepository({ query: async () => { throw error; } });
  await assert.rejects(repository.findById("7"), caught => caught === error);
  await assert.rejects(repository.findById("7", { query: async () => { throw error; }, lock: true }), caught => caught === error);
});

test("administration : les neuf handlers gardent leur contrôle initial avant tout travail métier", async () => {
  const methods = ["dashboard", "employees", "createEmployee", "deactivateEmployee", "menus", "references", "updateMenu", "reviews", "moderateReview"];
  for (const [initial, expected] of [[null, 401], [{ ...admin, is_active: false }, 401], [{ ...admin, deactivated_at: new Date() }, 401], [{ ...admin, role_code: "employe" }, 403], [{ ...admin, role_code: "utilisateur" }, 403]]) {
    for (const method of methods) {
      const f = fixture({ initial }), res = response(); await f.handlers[method](request({}), res);
      assert.equal(res.statusCode, expected); assert.deepEqual(f.calls, [{ scope: "pool", sql: SQL, values: ["7"] }]); assert.deepEqual(f.events, []);
    }
  }
});

test("administration : quatre mutations revérifient les droits sous verrou sur la connexion déjà ouverte", async () => {
  for (const [method, body] of operations) {
    const f = fixture(), res = response(); await f.handlers[method](request(body), res);
    assert.equal(res.statusCode, method === "createEmployee" ? 201 : 200, method);
    assert.deepEqual(f.calls[0], { scope: "pool", sql: SQL, values: ["7"] });
    assert.deepEqual(f.calls[1], { scope: "tx", sql: SQL + " FOR SHARE", values: ["7"] });
    assert.ok(f.calls.slice(1).every(call => call.scope === "tx"));
    assert.deepEqual(f.events, ["begin", "commit"]);
  }
});

test("administration : révocation avant relecture verrouillée provoque rollback avant toute opération métier", async () => {
  for (const [locked, expected] of [[null, 401], [{ ...admin, is_active: false }, 401], [{ ...admin, role_code: "employe" }, 403]]) {
    for (const [method, body] of operations) {
      const f = fixture({ locked }), res = response(); await f.handlers[method](request(body), res);
      assert.equal(res.statusCode, expected, method); assert.equal(f.calls.length, 2);
      assert.equal(f.calls[1].sql, SQL + " FOR SHARE"); assert.deepEqual(f.events, ["begin", "rollback"]);
    }
  }
});

test("administration : erreurs SQL masquées, pas de transaction sur échec initial et rollback sur échec verrouillé", async () => {
  for (const fail of ["pool", "tx"]) {
    for (const [method, body] of operations) {
      const f = fixture({ fail }), res = response(); await f.handlers[method](request(body), res);
      assert.equal(res.statusCode, 503);
      assert.deepEqual(res.body, { error: "Administration indisponible. Réessayez plus tard." });
      assert.deepEqual(f.events, fail === "pool" ? [] : ["begin", "rollback"]);
    }
  }
});

test("administration : aucun cache des droits et dashboard sans calcul ni requête de statistiques", async () => {
  let current = admin; const calls = [];
  const handlers = adminHandlers({ database: { query: async (...args) => { calls.push(args); return { rows: [current] }; } }, now: () => now });
  const first = response(); await handlers.dashboard(request(), first);
  assert.equal(first.statusCode, 200); assert.equal(first.body.statistics.available, false);
  current = { ...admin, is_active: false };
  const second = response(); await handlers.dashboard(request(), second); assert.equal(second.statusCode, 401);
  current = { ...admin, role_code: "employe" };
  const third = response(); await handlers.dashboard(request(), third); assert.equal(third.statusCode, 403);
  assert.deepEqual(calls, Array.from({ length: 3 }, () => [SQL, ["7"]]));
});
