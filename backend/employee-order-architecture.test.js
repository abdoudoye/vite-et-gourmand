"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createHmac } = require("node:crypto");
const session = require("express-session");
const { createApp } = require("./app");
const { employeeOrderHandlers, validateDecision, STATUSES, STAFF_SQL } = require("./employee-orders");
const { EmployeeOrderRepository } = require("./src/repositories/EmployeeOrderRepository");
const { EmployeeOrderService, validateDecision: serviceValidator } = require("./src/services/EmployeeOrderService");
const { EmployeeOrderController } = require("./src/controllers/EmployeeOrderController");
const { readSessionConfig, SESSION_DURATION } = require("./auth-session");

const now = Date.parse("2030-01-02T12:00:00Z");
const staff = { id: "7", role_code: "employe", is_active: true, deactivated_at: null };
const row = { id: "9007199254740993", status: "en_attente", totalCents: "18000", clientId: "9" };
const refusal = () => ({ status: "refusee", reason: " Motif fictif ", contact: { method: "telephone", at: "2030-01-02T11:00:00Z" } });
const request = () => ({ session: { userId: "7", loggedAt: now }, params: { id: row.id }, query: {}, body: refusal() });
const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; } });

function fixture({ initialUser = staff, lockedUser = staff, current = "en_attente", missing = false, missingItem = false, missingSummary = false, failAt = null } = {}) {
  const calls = [], events = [];
  const database = {
    async query(sql, values) {
      calls.push({ scope: "outside", sql, values });
      if (failAt === "outside") throw new Error("SQL SECRET");
      return { rows: sql === STAFF_SQL ? (initialUser ? [initialUser] : []) : [row] };
    },
    async transaction(work) {
      let step = 0; events.push("begin");
      try {
        const result = await work({ query: async (sql, values) => {
          calls.push({ scope: "transaction", sql, values });
          if (step++ === failAt) throw new Error("SQL SECRET");
          if (sql === STAFF_SQL) return { rows: lockedUser ? [lockedUser] : [] };
          if (sql.startsWith("SELECT status_code")) return { rows: missing ? [] : [{ status_code: current }] };
          if (sql.startsWith("SELECT id FROM vg.orders")) return { rows: missing ? [] : [{ id: row.id }] };
          if (sql.startsWith("SELECT menu_id")) return { rows: missingItem ? [] : [{ menu_id: "3" }] };
          if (sql.startsWith("SELECT o.id")) return { rows: missingSummary ? [] : [row] };
          if (sql.startsWith("SELECT customer_")) return { rows: [{ firstName: "Client fictif" }] };
          if (sql.startsWith("SELECT gross_")) return { rows: [{ menuCents: 18000 }] };
          if (sql.startsWith("SELECT h.status")) return { rows: [{ status: "en_attente", actorId: "9" }] };
          if (sql.startsWith("SELECT contact_method")) return { rows: [] };
          return { rows: [] };
        } });
        events.push("commit"); return result;
      } catch (error) { events.push("rollback"); throw error; }
    }
  };
  return { database, calls, events, handlers: employeeOrderHandlers({ database, now: () => now }) };
}

test("commandes employé : interfaces historiques et validateurs conservés", () => {
  assert.equal(validateDecision, serviceValidator);
  assert.deepEqual(validateDecision({ status: "accepte", reason: "ignoré", extra: true }, now), { status: "accepte", reason: "Commande acceptée par l’équipe" });
  assert.equal(validateDecision(refusal(), now).reason, "Motif fictif");
  for (const body of [null, {}, ...STATUSES.filter(s => !["accepte", "refusee"].includes(s)).map(status => ({ status }))]) assert.throws(() => validateDecision(body, now), { status: 400 });
  for (const change of [{ reason: "" }, { reason: "a".repeat(501) }, { reason: "<script>" }, { reason: "x\u200by" }, { contact: { method: "fax", at: refusal().contact.at } }, { contact: { method: "email", at: "2030-02-30T10:00:00Z" } }, { contact: { method: "email", at: "2030-01-03T10:00:00Z" } }, { contact: { method: "email", at: "2030-01-02T11:00:00+00:00" } }]) assert.throws(() => validateDecision({ ...refusal(), ...change }, now));
  assert.equal(validateDecision({ ...refusal(), contact: { method: "email", at: "2030-01-02T11:00:00.123Z" } }, now).contact.at, "2030-01-02T11:00:00.123Z");
});

test("commandes employé : rôles, activation et expiration protègent les trois handlers", async () => {
  for (const method of ["list", "detail", "decision"]) {
    for (const [initialUser, expected] of [[null, 401], [{ ...staff, is_active: false }, 401], [{ ...staff, deactivated_at: new Date() }, 401], [{ ...staff, role_code: "utilisateur" }, 403]]) {
      const f = fixture({ initialUser }), res = response(); await f.handlers[method](request(), res);
      assert.equal(res.statusCode, expected); assert.equal(f.calls.length, 1); assert.deepEqual(f.events, []);
    }
    for (const session of [null, { userId: "7", loggedAt: NaN }, { userId: "7", loggedAt: now - SESSION_DURATION }]) {
      const f = fixture(), res = response(); await f.handlers[method]({ ...request(), session }, res);
      assert.equal(res.statusCode, 401); assert.equal(f.calls.length, 0);
    }
    const res = response(); await employeeOrderHandlers({ database: null, now: () => now })[method](request(), res); assert.equal(res.statusCode, 503);
    const f = fixture({ initialUser: { ...staff, role_code: "administrateur" }, lockedUser: { ...staff, role_code: "administrateur" } }), allowed = response();
    await f.handlers[method](request(), allowed); assert.equal(allowed.statusCode, 200);
  }
});

test("commandes employé : filtres combinés, pagination et valeurs SQL paramétrées", async () => {
  for (const [query, values] of [[{}, [null, null, 0]], [{ status: "refusee", clientId: row.id, offset: "50" }, ["refusee", row.id, 50]], ...STATUSES.map(status => [{ status }, [status, null, 0]])]) {
    const f = fixture(), res = response(); await f.handlers.list({ ...request(), query }, res);
    assert.equal(res.statusCode, 200); assert.equal(res.body[0].totalCents, 18000); assert.equal(res.body[0].id, row.id);
    assert.deepEqual(f.calls[1].values, values); assert.match(f.calls[1].sql, /LIMIT 50 OFFSET \$3$/); assert.deepEqual(f.events, []);
  }
  for (const query of [{ status: "absent" }, { status: ["accepte"] }, { clientId: "0" }, { clientId: "1;DROP" }, { clientId: "9223372036854775808" }, { offset: "-1" }, { offset: "1.5" }, { offset: "9007199254740992" }, { offset: [] }]) {
    const f = fixture(), res = response(); await f.handlers.list({ ...request(), query }, res);
    assert.equal(res.statusCode, 400); assert.equal(f.calls.length, 1);
  }
});

test("commandes employé : détail cohérent, lecture sous verrou partagé et injection", async () => {
  const f = fixture(), req = request(), res = response(); const detached = f.handlers.detail;
  await detached(req, res); assert.equal(req.staff, staff);
  assert.deepEqual(f.events, ["begin", "commit"]); assert.equal(f.calls.length, 8);
  assert.equal(f.calls[1].sql, STAFF_SQL); assert.match(f.calls[2].sql, /FOR SHARE$/);
  assert.ok(f.calls.slice(1).every(c => c.scope === "transaction"));
  assert.deepEqual(res.body.history, [{ status: "en_attente", actorId: "9" }]); assert.deepEqual(res.body.contacts, []);
  const service = new EmployeeOrderService({ repository: { findAll: async () => [] } });
  const controller = new EmployeeOrderController({ service: { authorize: async () => staff, findAll: query => service.findAll(query) }, now: () => now });
  const empty = response(); await controller.list(request(), empty); assert.deepEqual(empty.body, []);
});

test("commandes employé : validation avant transaction et révocation avant verrou de commande", async () => {
  for (const method of ["detail", "decision"]) {
    const f = fixture(), res = response(); await f.handlers[method]({ ...request(), params: { id: "0" } }, res);
    assert.equal(res.statusCode, 404); assert.deepEqual(f.events, []);
    for (const [lockedUser, expected] of [[null, 401], [{ ...staff, is_active: false }, 401], [{ ...staff, role_code: "utilisateur" }, 403]]) {
      const g = fixture({ lockedUser }), denied = response(); await g.handlers[method](request(), denied);
      assert.equal(denied.statusCode, expected); assert.equal(g.calls.length, 2); assert.deepEqual(g.events, ["begin", "rollback"]);
    }
  }
  const f = fixture(), res = response(); await f.handlers.decision({ ...request(), body: { status: "terminee" } }, res);
  assert.equal(res.statusCode, 400); assert.deepEqual(f.events, []);
});

test("commandes employé : refus, contact avant restitution, statut et relecture dans la même transaction", async () => {
  const f = fixture(), res = response(); await f.handlers.decision(request(), res);
  assert.equal(res.statusCode, 200); assert.equal(res.body.replayed, false);
  assert.deepEqual(f.events, ["begin", "commit"]); assert.equal(f.calls.length, 12);
  assert.match(f.calls[2].sql, /FOR UPDATE$/); assert.deepEqual(f.calls[3].values, [row.id]);
  assert.match(f.calls[4].sql, /INSERT INTO vg.order_contacts/);
  assert.deepEqual(f.calls[4].values, [row.id, staff.id, "telephone", "2030-01-02T11:00:00.000Z", "Motif fictif"]);
  assert.deepEqual(f.calls[5].values, ["3"]); assert.match(f.calls[5].sql, /stock_available=stock_available\+1/);
  assert.deepEqual(f.calls[6].values, ["refusee", staff.id, "Motif fictif", new Date(now), row.id]);
  assert.match(f.calls[6].sql, /WHERE id=\$5 AND status_code='en_attente'/);
  assert.ok(f.calls.slice(1).every(c => c.scope === "transaction"));
  assert.ok(!f.calls.some(c => /INSERT INTO vg.order_status_history|email_outbox/.test(c.sql)));
});

test("commandes employé : acceptation sans stock, replay sans écriture et conflits", async () => {
  for (const status of ["accepte", "refusee"]) {
    const f = fixture({ current: status }), res = response(); await f.handlers.decision({ ...request(), body: status === "accepte" ? { status } : refusal() }, res);
    assert.equal(res.statusCode, 200); assert.equal(res.body.replayed, true);
    assert.ok(!f.calls.some(c => /^(UPDATE|INSERT)/.test(c.sql)));
  }
  const f = fixture(), res = response(); await f.handlers.decision({ ...request(), body: { status: "accepte" } }, res);
  assert.equal(res.statusCode, 200); assert.ok(!f.calls.some(c => /stock_available|INSERT INTO vg.order_contacts/.test(c.sql)));
  for (const current of STATUSES.filter(status => !["en_attente", "refusee"].includes(status))) {
    const g = fixture({ current }), conflict = response(); await g.handlers.decision(request(), conflict);
    assert.equal(conflict.statusCode, 409); assert.deepEqual(g.events, ["begin", "rollback"]); assert.equal(g.calls.length, 3);
  }
  for (const [options, expected] of [[{ missing: true }, 404], [{ missingItem: true }, 409], [{ missingSummary: true }, 404]]) {
    const g = fixture(options), failure = response(); await g.handlers.decision(request(), failure);
    assert.equal(failure.statusCode, expected); assert.deepEqual(g.events, ["begin", "rollback"]);
  }
});

test("commandes employé : pannes à chaque étape, rollback y compris pendant la relecture finale", async () => {
  for (const [method, steps] of [["detail", 7], ["decision", 11]]) {
    for (const failAt of ["outside", ...Array.from({ length: steps }, (_, i) => i)]) {
      const f = fixture({ failAt }), res = response(); await f.handlers[method](request(), res);
      assert.equal(res.statusCode, 503, `${method} étape ${failAt}`);
      assert.deepEqual(res.body, { error: "Commandes indisponibles. Réessayez plus tard." });
      assert.deepEqual(f.events, failAt === "outside" ? [] : ["begin", "rollback"]);
    }
  }
  const f = fixture({ failAt: "outside" }), res = response(); await f.handlers.list(request(), res); assert.equal(res.statusCode, 503);
  const service = new EmployeeOrderService({ repository: new EmployeeOrderRepository({ query: async () => { throw new Error("panne liste"); } }) });
  await assert.rejects(service.findAll({}), /panne liste/);
});

test("HTTP commandes employé : variantes, méthodes, CSRF, parsing et taille JSON", async () => {
  const secret = "secret-fictif-employee-orders-architecture-123456";
  class TestStore extends session.Store { get(_sid, cb) { cb(null, { cookie: { expires: new Date(now + SESSION_DURATION), maxAge: SESSION_DURATION }, userId: "7", loggedAt: now }); } }
  const f = fixture();
  const server = createApp({ database: f.database, now: () => now, sessionConfig: readSessionConfig({ SESSION_SECRET: secret }), sessionStore: new TestStore() }).listen(0, "127.0.0.1");
  await once(server, "listening"); const base = `http://127.0.0.1:${server.address().port}`;
  const signature = createHmac("sha256", secret).update("session-fictive").digest("base64").replace(/=+$/, "");
  const headers = { Cookie: `vg.sid=${encodeURIComponent(`s:session-fictive.${signature}`)}`, "Content-Type": "application/json", "X-Requested-With": "ViteGourmand" };
  try {
    for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      for (const suffix of ["", "/", "//", "/extra", "?status=accepte"]) {
        const before = f.calls.length;
        const res = await fetch(base + "/api/employee/orders" + suffix, { method, headers });
        const ok = ["GET", "HEAD"].includes(method) && ["", "/", "?status=accepte"].includes(suffix);
        assert.equal(res.status, ok ? 200 : 404, `${method} ${suffix}`);
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.equal(f.calls.length - before, ok ? 2 : ["GET", "HEAD"].includes(method) && suffix === "/extra" ? 1 : 0);
      }
    }
    for (const extra of [{ "X-Requested-With": "" }, { Origin: "https://autre.example.test" }, { "Sec-Fetch-Site": "cross-site" }]) {
      const before = f.calls.length;
      const res = await fetch(base + `/api/employee/orders/${row.id}/decision`, { method: "POST", headers: { ...headers, ...extra }, body: "{" });
      assert.equal(res.status, 403); assert.equal(f.calls.length, before);
    }
    for (const [body, expected] of [["{", 400], [JSON.stringify({ text: "a".repeat(5000) }), 413]]) {
      const before = f.calls.length;
      const res = await fetch(base + `/api/employee/orders/${row.id}/decision`, { method: "POST", headers, body });
      assert.equal(res.status, expected); assert.equal(f.calls.length, before);
    }
    for (const suffix of ["", "/", "?ignored=1"]) assert.equal((await fetch(base + `/api/employee/orders/${row.id}/decision` + suffix, { method: "POST", headers, body: JSON.stringify(refusal()) })).status, 200);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
