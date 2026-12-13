"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { createHmac } = require("node:crypto");
const session = require("express-session");
const { PGlite } = require("@electric-sql/pglite");
const fs = require("node:fs");
const path = require("node:path");
const { adminHandlers, validateMenu } = require("./admin");
const { hash } = require("./order-rules");
const { readSessionConfig, SESSION_DURATION } = require("./auth-session");
const { createApp } = require("./app");
const { AdminMenuController } = require("./src/controllers/AdminMenuController");
const { AdminMenuService, validateMenu: serviceValidator } = require("./src/services/AdminMenuService");
const { AdminMenuRepository } = require("./src/repositories/AdminMenuRepository");

const now = 1800000000000;
const admin = { id: "7", role_code: "administrateur", is_active: true, deactivated_at: null };
const menu = {
  id: "9007199254740993", title: "Menu fictif", description: "Description fictive",
  themeId: "1", dietId: "2", minimumPeople: 10, basePriceCents: 15000, stock: 5,
  orderConditions: "Conditions fictives", storageConditions: "Au frais", noticeHours: 48,
  isDemo: true, archivedAt: null
};
const editable = row => Object.fromEntries([
  "title", "description", "themeId", "dietId", "minimumPeople", "basePriceCents",
  "stock", "orderConditions", "storageConditions", "noticeHours"
].map(key => [key, row[key]]).concat([["version", hash(row)]]));
const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; } });
const request = () => ({ session: { userId: "7", loggedAt: now }, params: { id: menu.id }, query: {}, body: editable(menu) });

function fixture({ initialUser = admin, lockedUser = admin, current = menu, theme = true, diet = true, failAt = null } = {}) {
  const calls = [], events = [];
  const database = {
    async query(sql, values) {
      calls.push({ scope: "outside", sql, values });
      if (failAt === "outside") throw new Error("SQL SECRET");
      if (sql.includes("FROM vg.users")) return { rows: initialUser ? [initialUser] : [] };
      return { rows: [menu] };
    },
    async transaction(work) {
      events.push("begin");
      let step = 0;
      try {
        const result = await work({ query: async (sql, values) => {
          calls.push({ scope: "transaction", sql, values });
          if (step++ === failAt) throw new Error("SQL SECRET");
          if (sql.includes("FROM vg.users")) return { rows: lockedUser ? [lockedUser] : [] };
          if (sql.includes("FROM vg.menus")) return { rows: current ? [current] : [] };
          if (sql.includes("FROM vg.themes")) return { rows: theme ? [{ id: "1" }] : [] };
          if (sql.includes("FROM vg.diets")) return { rows: diet ? [{ id: "2" }] : [] };
          return { rows: [{ ...menu, title: values[0] }] };
        } });
        events.push("commit");
        return result;
      } catch (error) { events.push("rollback"); throw error; }
    }
  };
  return { database, calls, events, handlers: adminHandlers({ database, now: () => now }) };
}

test("menus admin : validateur historique réexporté et bornes acceptées", () => {
  assert.equal(validateMenu, serviceValidator);
  const minimum = { ...editable(menu), title: " A ", minimumPeople: 1, basePriceCents: 0, stock: 0, noticeHours: 0 };
  assert.equal(validateMenu(minimum).title, "A");
  const maximum = { ...minimum, title: "a".repeat(150), description: "a".repeat(5000), orderConditions: "a".repeat(5000), storageConditions: "a".repeat(5000), minimumPeople: 10000, basePriceCents: 100000000, stock: 1000000, noticeHours: 8760 };
  assert.deepEqual(validateMenu(maximum), maximum);
  assert.equal(validateMenu({ ...minimum, description: "Une ligne\nUne autre\tligne" }).description, "Une ligne\nUne autre\tligne");
});

test("menus admin : entrées invalides refusées avant transaction, plats et allergènes non éditables", async () => {
  const changes = [
    { title: "" }, { title: "a".repeat(151) }, { title: "<script>" }, { title: "A\nB" },
    { description: "a".repeat(5001) }, { description: "A\u0000B" }, { orderConditions: null }, { storageConditions: "" },
    { minimumPeople: 0 }, { minimumPeople: 10001 }, { basePriceCents: -1 }, { basePriceCents: 100000001 },
    { stock: 1000001 }, { stock: -1 }, { stock: "1" }, { stock: 1.5 }, { stock: Infinity },
    { noticeHours: -1 }, { noticeHours: 8761 }, { themeId: "0" }, { dietId: "9223372036854775808" },
    { themeId: "1;DROP" }, { version: "A".repeat(64) }, { version: "" }, { version: null },
    { isDemo: false }, { dishes: [] }, { allergens: [] }, { archivedAt: null }
  ];
  for (const body of [null, [], "x", ...changes.map(change => ({ ...editable(menu), ...change }))]) {
    const f = fixture(), res = response();
    await f.handlers.updateMenu({ ...request(), body }, res);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.events, []);
  }
  const f = fixture(), res = response();
  await f.handlers.updateMenu({ ...request(), params: { id: "0" } }, res);
  assert.equal(res.statusCode, 404); assert.deepEqual(f.events, []);
});

test("menus admin : liste paginée, empreinte complète, identifiant texte et injection du controller", async () => {
  const f = fixture(), res = response();
  await f.handlers.menus({ ...request(), query: { offset: "50" } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, [{ ...menu, version: hash(menu) }]);
  assert.deepEqual(f.calls[1].values, [50]);
  assert.match(f.calls[1].sql, /ORDER BY id LIMIT 50 OFFSET \$1$/);
  assert.deepEqual(f.events, []);
  const service = new AdminMenuService({ findAll: async () => [] });
  const controller = new AdminMenuController({ service, protect: handler => handler });
  const detached = controller.list, empty = response();
  await detached({ query: {} }, empty); assert.deepEqual(empty.body, []);
  for (const offset of ["-1", "1.5", "NaN", "9007199254740992", []]) {
    await assert.rejects(service.findAll({ offset }));
  }
});

test("menus admin : session et autorisations initiales bloquent liste et modification", async () => {
  for (const method of ["menus", "updateMenu"]) {
    for (const [initialUser, expected] of [[null, 401], [{ ...admin, is_active: false }, 401], [{ ...admin, deactivated_at: new Date() }, 401], [{ ...admin, role_code: "employe" }, 403], [{ ...admin, role_code: "utilisateur" }, 403]]) {
      const f = fixture({ initialUser }), res = response();
      await f.handlers[method](request(), res);
      assert.equal(res.statusCode, expected); assert.equal(f.calls.length, 1); assert.deepEqual(f.events, []);
    }
    for (const session of [null, { userId: "0", loggedAt: now }, { userId: "7", loggedAt: now - SESSION_DURATION }]) {
      const f = fixture(), res = response();
      await f.handlers[method]({ ...request(), session }, res);
      assert.equal(res.statusCode, 401); assert.equal(f.calls.length, 0);
    }
    const res = response();
    await adminHandlers({ database: null, now: () => now })[method](request(), res);
    assert.equal(res.statusCode, 503);
  }
});

test("menus admin : révocation entre contrôle initial et transaction empêche la lecture du menu", async () => {
  for (const [lockedUser, expected] of [[null, 401], [{ ...admin, is_active: false }, 401], [{ ...admin, deactivated_at: new Date() }, 401], [{ ...admin, role_code: "employe" }, 403]]) {
    const f = fixture({ lockedUser }), res = response();
    await f.handlers.updateMenu(request(), res);
    assert.equal(res.statusCode, expected); assert.equal(f.calls.length, 2);
    assert.match(f.calls[1].sql, /FOR SHARE$/); assert.deepEqual(f.events, ["begin", "rollback"]);
  }
});

test("menus admin : mise à jour atomique, ordre des verrous et paramètres conservés", async () => {
  const f = fixture(), res = response(), req = request();
  req.body.title = "Nouveau menu fictif";
  const detached = f.handlers.updateMenu;
  await detached(req, res);
  assert.equal(res.statusCode, 200); assert.deepEqual(f.events, ["begin", "commit"]);
  assert.deepEqual(f.calls.map(c => c.scope), ["outside", ...Array(5).fill("transaction")]);
  assert.match(f.calls[1].sql, /FOR SHARE$/); assert.deepEqual(f.calls[1].values, ["7"]);
  assert.match(f.calls[2].sql, /FOR UPDATE$/); assert.deepEqual(f.calls[2].values, [menu.id]);
  assert.deepEqual(f.calls[3].values, ["1"]); assert.deepEqual(f.calls[4].values, ["2"]);
  assert.deepEqual(f.calls[5].values, [req.body.title, menu.description, "1", "2", 10, 15000, 5, menu.orderConditions, menu.storageConditions, 48, menu.id]);
  assert.equal(res.body.version, hash({ ...menu, title: req.body.title }));
});

test("menus admin : menu absent, version périmée et références inexistantes annulent sans écriture", async () => {
  for (const [options, expected, count] of [
    [{ current: null }, 404, 3], [{ current: { ...menu, stock: 4 } }, 409, 3],
    [{ current: { ...menu, basePriceCents: 16000 } }, 409, 3], [{ current: { ...menu, title: "Modifié" } }, 409, 3],
    [{ current: { ...menu, archivedAt: new Date() } }, 409, 3],
    [{ theme: false }, 400, 4], [{ diet: false }, 400, 5]
  ]) {
    const f = fixture(options), res = response();
    await f.handlers.updateMenu(request(), res);
    assert.equal(res.statusCode, expected); assert.equal(f.calls.length, count);
    assert.deepEqual(f.events, ["begin", "rollback"]);
    assert.ok(!f.calls.some(c => c.sql.startsWith("UPDATE")));
  }
});

test("menus admin : panne SQL à chaque étape, erreurs masquées et rollback", async () => {
  for (const failAt of ["outside", 0, 1, 2, 3, 4]) {
    const f = fixture({ failAt }), res = response();
    await f.handlers.updateMenu(request(), res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { error: "Administration indisponible. Réessayez plus tard." });
    assert.deepEqual(f.events, failAt === "outside" ? [] : ["begin", "rollback"]);
  }
  const f = fixture({ failAt: "outside" }), res = response();
  await f.handlers.menus(request(), res); assert.equal(res.statusCode, 503);
  const service = new AdminMenuService(new AdminMenuRepository({ query: async () => { throw new Error("panne liste"); } }));
  await assert.rejects(service.findAll({}), /panne liste/);
});

test("SQL isolé : rollback après UPDATE, conflit de deux modifications et associations intactes", async () => {
  const db = new PGlite(); let failAfterWrite = false;
  try {
    await db.exec("CREATE ROLE vg_owner; CREATE ROLE vg_app LOGIN; ALTER DATABASE postgres OWNER TO vg_owner;");
    for (const file of ["001_schema.sql", "002_demo_data.sql", "003_app_privileges.sql", "004_registration_privileges.sql", "007_login_privileges.sql", "009_order_checkout.sql", "010_employee_privileges.sql", "011_admin_privileges.sql"]) {
      await db.exec(fs.readFileSync(path.join(__dirname, "../database", file), "utf8"));
    }
    const passwordHash = await require("argon2").hash("ExempleFictif42!");
    const id = (await db.query("INSERT INTO vg.users(role_code,first_name,last_name,email,phone,password_hash,is_active,is_demo) VALUES('administrateur','Test','Fictif','menu-admin@example.test','0600000000',$1,true,true) RETURNING id::text", [passwordHash])).rows[0].id;
    const snapshot = async () => {
      const result = {};
      for (const table of ["dishes", "allergens", "menu_dishes", "dish_allergens", "order_items"]) {
        result[table] = (await db.query(`SELECT to_jsonb(t) AS value FROM vg.${table} t ORDER BY to_jsonb(t)::text`)).rows;
      }
      return result;
    };
    const before = await snapshot();
    await db.exec("SET ROLE vg_app");
    const database = { query: (...args) => db.query(...args), transaction: work => db.transaction(tx => work({ query: async (sql, values) => {
      const result = await tx.query(sql, values);
      if (failAfterWrite && sql.startsWith("UPDATE vg.menus")) throw new Error("Panne après écriture fictive");
      return result;
    } })) };
    const handlers = adminHandlers({ database, now: () => now });
    const req = { ...request(), session: { userId: id, loggedAt: now } };
    const list = response(); await handlers.menus(req, list);
    const original = list.body[0]; req.params = { id: original.id };
    req.body = { ...editable(original), version: original.version, title: "Modification fictive" };
    failAfterWrite = true;
    const failed = response(); await handlers.updateMenu(req, failed); assert.equal(failed.statusCode, 503);
    const rolledBack = response(); await handlers.menus(req, rolledBack); assert.deepEqual(rolledBack.body[0], original);
    failAfterWrite = false;
    const a = response(), b = response();
    await Promise.all([handlers.updateMenu(req, a), handlers.updateMenu(req, b)]);
    assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 409]);
    await db.exec("RESET ROLE"); assert.deepEqual(await snapshot(), before);
  } finally { await db.close(); }
});

test("HTTP menus admin : méthodes, variantes, CSRF, limites JSON et session conservées", async () => {
  const secret = "secret-fictif-tests-menus-admin-123456789";
  class TestStore extends session.Store {
    get(_sid, callback) { callback(null, { cookie: { expires: new Date(now + SESSION_DURATION), maxAge: SESSION_DURATION }, userId: "7", loggedAt: now }); }
  }
  const f = fixture();
  const server = createApp({ database: f.database, now: () => now, sessionConfig: readSessionConfig({ SESSION_SECRET: secret }), sessionStore: new TestStore() }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  const signature = createHmac("sha256", secret).update("session-fictive").digest("base64").replace(/=+$/, "");
  const headers = { Cookie: `vg.sid=${encodeURIComponent(`s:session-fictive.${signature}`)}`, "X-Requested-With": "ViteGourmand", "Content-Type": "application/json" };
  try {
    for (const suffix of ["", "/", "//", "/extra", "?ignored=1"]) {
      for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
        const before = f.calls.length;
        const res = await fetch(base + "/api/admin/menus" + suffix, { method, headers });
        const ok = ["GET", "HEAD"].includes(method) && ["", "/", "?ignored=1"].includes(suffix);
        assert.equal(res.status, ok ? 200 : 404, `${method} ${suffix}`);
        assert.equal(res.headers.get("cache-control"), "no-store");
        // POST /extra correspond à :id ; l'authentification précède son rejet 404.
        assert.equal(f.calls.length - before, ok ? 2 : method === "POST" && suffix === "/extra" ? 1 : 0, `${method} ${suffix}`);
      }
    }
    for (const suffix of ["", "/", "?ignored=1"]) {
      const res = await fetch(base + `/api/admin/menus/${menu.id}` + suffix, { method: "POST", headers, body: JSON.stringify(editable(menu)) });
      assert.equal(res.status, 200);
    }
    for (const extra of [{ "X-Requested-With": "" }, { Origin: "https://autre.example.test" }, { "Sec-Fetch-Site": "cross-site" }]) {
      const before = f.calls.length;
      const res = await fetch(base + `/api/admin/menus/${menu.id}`, { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(editable(menu)) });
      assert.equal(res.status, 403); assert.equal(f.calls.length, before);
    }
    for (const [body, expected] of [["{", 400], [JSON.stringify({ title: "a".repeat(50000) }), 413]]) {
      const before = f.calls.length;
      const res = await fetch(base + `/api/admin/menus/${menu.id}`, { method: "POST", headers, body });
      assert.equal(res.status, expected); assert.equal(f.calls.length, before);
    }
    assert.equal((await fetch(base + "/api/admin/menus")).status, 401);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
