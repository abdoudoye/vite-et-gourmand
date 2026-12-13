"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { AuthRepository, LOGIN_SQL, ME_SQL } = require("./src/repositories/AuthRepository.js");
const { AuthService, AuthError } = require("./src/services/AuthService.js");
const { AuthController } = require("./src/controllers/AuthController.js");
const { SESSION_DURATION } = require("./auth-session.js");
const { authHandlers } = require("./auth.js");
const { createApp } = require("./app.js");

const credentials = { email: "client@example.test", password: "ExempleFictif42!" };
const record = (changes = {}) => ({ id: "9007199254740993", first_name: "Client", last_name: "Fictif",
  email: credentials.email, role_code: "utilisateur", is_active: true, deactivated_at: null,
  password_hash: "$argon2id$HASH_FICTIF", ...changes });
const fallback = "$argon2id$FALLBACK_FICTIF";
const now = 1800000000000;
function service(options = {}) {
  return new AuthService({ repository: { isAvailable: () => true, findByEmail: async () => record(), findById: async () => record() },
    now: () => now, passwordVerifier: { verify: async () => true }, dummyHashProvider: async () => fallback, ...options });
}
function response() {
  return { statusCode: 200, headers: {}, status(code) { this.statusCode = code; return this; },
    set(key, value) { this.headers[key] = value; return this; }, json(body) { this.body = body; return this; }, end() { this.ended = true; } };
}
const request = () => ({ ip: "ip-fictive", body: credentials, is: () => true, session: {} });
const forbidden = () => assert.fail("Cette opération ne doit pas être exécutée");
const statusIs = status => error => error instanceof AuthError && error.status === status;

test("AuthRepository : lectures uniques paramétrées, exports historiques et erreurs propagées", async () => {
  const calls = [];
  const user = record();
  const repository = new AuthRepository({ query: async (...args) => { calls.push(args); return { rows: [user] }; } });
  const email = "x'OR'1'='1@example.test";
  assert.equal(await repository.findByEmail(email), user);
  assert.equal(await repository.findById(user.id), user);
  assert.deepEqual(calls, [[LOGIN_SQL, [email]], [ME_SQL, [user.id]]]);
  assert.ok(!LOGIN_SQL.includes(email));
  assert.ok(!ME_SQL.includes("password_hash"));
  assert.equal(require("./auth.js").LOGIN_SQL, LOGIN_SQL);
  assert.equal(require("./auth.js").ME_SQL, ME_SQL);
  assert.deepEqual(Object.keys(require("./auth.js")).sort(), ["LOGIN_SQL", "ME_SQL", "authHandlers"]);
  const error = new Error("SQL interne");
  await assert.rejects(new AuthRepository({ query: async () => { throw error; } }).findById("1"), caught => caught === error);
});

test("AuthService : trois rôles autorisés, email normalisé, vérification et profil public sans secret", async () => {
  for (const role_code of ["utilisateur", "employe", "administrateur"]) {
    let established = false;
    const user = record({ role_code });
    const auth = service({ repository: { isAvailable: () => true, async findByEmail(email) { assert.equal(email, credentials.email); return user; } },
      passwordVerifier: { async verify(hash, password) { assert.equal(hash, user.password_hash); assert.equal(password, credentials.password); return true; } } });
    await auth.login({ ...credentials, email: " CLIENT@EXAMPLE.TEST " }, "ip", async (profile, time) => {
      established = true;
      assert.equal(time, now);
      assert.deepEqual(profile, { id: user.id, firstName: user.first_name, lastName: user.last_name, email: user.email, role: role_code });
    });
    assert.equal(established, true);
  }
});

test("AuthService : compte absent, désactivé, rôle inconnu et hash absent gardent la même erreur", async () => {
  for (const user of [undefined, record({ is_active: false }), record({ is_active: "true" }),
    record({ deactivated_at: new Date() }), record({ role_code: "inconnu" }), record({ password_hash: null })]) {
    let verified = 0;
    const auth = service({ repository: { isAvailable: () => true, findByEmail: async () => user },
      passwordVerifier: { async verify() { verified++; return true; } } });
    await assert.rejects(auth.login(credentials, "ip", forbidden), error => statusIs(401)(error) && error.message === "Email ou mot de passe incorrect.");
    assert.equal(verified, 1, "Même un compte absent passe par la vérification coûteuse");
  }
  await assert.rejects(service({ passwordVerifier: { verify: async () => false } }).login(credentials, "ip", forbidden), statusIs(401));
});

test("AuthService : hash corrompu déclenche la vérification de secours sans authentifier", async () => {
  const calls = [];
  const auth = service({ passwordVerifier: { async verify(hash) {
    calls.push(hash);
    if (hash !== fallback) throw new Error("Hash corrompu");
    return true;
  } } });
  await assert.rejects(auth.login(credentials, "ip", forbidden), statusIs(401));
  assert.deepEqual(calls, [record().password_hash, fallback]);
});

test("AuthService : entrées invalides avant SQL et fallback, base absente avant vérification", async () => {
  const auth = service({ repository: { isAvailable: () => true, findByEmail: forbidden }, dummyHashProvider: forbidden });
  for (const body of [null, {}, { email: {}, password: [] }, { ...credentials, password: "" },
    { ...credentials, password: "x".repeat(129) }, { ...credentials, email: "a".repeat(255) }]) {
    await assert.rejects(auth.login(body, "ip", forbidden), statusIs(401));
  }
  await assert.rejects(service({ repository: new AuthRepository(null), dummyHashProvider: forbidden }).login(credentials, "ip", forbidden), statusIs(503));
});

test("AuthService : profil relu, rôle actualisé et expiration exacte à deux heures", async () => {
  const user = record();
  const auth = service({ repository: { isAvailable: () => true, async findById(id) { assert.equal(id, user.id); return { ...user }; } } });
  assert.equal((await auth.currentUser(user.id, now - SESSION_DURATION + 1)).role, "utilisateur");
  user.role_code = "employe";
  assert.equal((await auth.currentUser(user.id, now)).role, "employe");
  for (const loggedAt of [now - SESSION_DURATION, undefined, NaN, Infinity]) assert.equal(await auth.currentUser(user.id, loggedAt), null);
  user.is_active = false;
  assert.equal(await auth.currentUser(user.id, now), null);
});

test("AuthController : régénération puis sauvegarde avant réponse, session minimale et handlers détachés", async () => {
  const steps = [];
  const req = request(), res = response();
  req.session.regenerate = callback => { steps.push("regenerate"); req.session = {
    save(done) { steps.push("save"); assert.equal(req.session.userId, record().id); assert.equal(req.session.loggedAt, now); done(); }
  }; callback(); };
  const originalJson = res.json;
  res.json = function(body) { steps.push("json"); return originalJson.call(this, body); };
  const login = new AuthController({ service: service(), clearCookie: forbidden }).login;
  await login(req, res);
  assert.deepEqual(steps, ["regenerate", "save", "json"]);
  assert.deepEqual(Object.keys(req.session).sort(), ["loggedAt", "save", "userId"]);
  assert.deepEqual(Object.keys(res.body.user).sort(), ["email", "firstName", "id", "lastName", "role"]);
});

test("AuthController : échec régénération/sauvegarde, nettoyage et erreurs internes masquées", async () => {
  for (const failure of ["regenerate", "save", "save-and-destroy"]) {
    const actions = [];
    let cleared = 0;
    const req = request(), res = response();
    const controller = new AuthController({ service: service(), clearCookie: () => { cleared++; },
      async sessionAction(_session, action) {
        actions.push(action);
        if (action === failure || (failure === "save-and-destroy" && ["save", "destroy"].includes(action))) throw new Error("SENTINEL_SECRET");
      }
    });
    await controller.login(req, res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { error: "Authentification indisponible. Réessayez plus tard." });
    assert.deepEqual(actions, failure === "regenerate" ? ["regenerate"] : ["regenerate", "save", "destroy"]);
    assert.equal(cleared, failure === "regenerate" ? 0 : 1);
    if (failure !== "regenerate") assert.equal(req.session, null);
  }
});

test("AuthController : me anonyme sans SQL, profil révoqué détruit et déconnexion confirmée après destruction", async () => {
  const anonymous = new AuthController({ service: { currentUser: forbidden }, clearCookie: forbidden });
  const res = response();
  await anonymous.me(request(), res);
  assert.equal(res.statusCode, 401);
  for (const action of ["me", "logout"]) {
    for (const fails of [false, true]) {
      const steps = [];
      const controller = new AuthController({ service: { currentUser: async () => null }, clearCookie: () => steps.push("clear"),
        async sessionAction(_session, name) { steps.push(name); if (fails) throw new Error("SECRET"); } });
      const req = request(), result = response(); req.session.userId = "1";
      await controller[action](req, result);
      assert.equal(result.statusCode, fails ? 503 : action === "me" ? 401 : 204);
      assert.deepEqual(steps, fails ? ["destroy"] : ["destroy", "clear"]);
      if (action === "logout" && !fails) assert.equal(result.ended, true);
    }
  }
});

test("limitation connexion : dix tentatives, expiration à quinze minutes et capacité de 10000 IP", async () => {
  let time = 0;
  const auth = service({ now: () => time });
  for (let i = 0; i < 10; i++) await assert.rejects(auth.login({}, "ip", forbidden), statusIs(401));
  await assert.rejects(auth.login({}, "ip", forbidden), statusIs(429));
  time = 900000 - 1;
  await assert.rejects(auth.login({}, "ip", forbidden), statusIs(429));
  time++;
  await assert.rejects(auth.login({}, "ip", forbidden), statusIs(401));
  for (let i = 1; i < 10000; i++) await assert.rejects(auth.login({}, `ip-${i}`, forbidden), statusIs(401));
  await assert.rejects(auth.login({}, "ip-nouvelle", forbidden), statusIs(429));
  await assert.rejects(auth.login({}, "ip-1", forbidden), statusIs(401));
});

test("limitation connexion : deux traitements jusqu'à sauvegarde, libération après échec", async () => {
  const auth = service();
  const pending = [];
  const establish = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
  const first = auth.login(credentials, "ip-1", establish);
  const second = auth.login(credentials, "ip-2", establish);
  await new Promise(setImmediate);
  assert.equal(pending.length, 2);
  await assert.rejects(auth.login(credentials, "ip-3", forbidden), statusIs(429));
  const rejected = assert.rejects(first, /SECRET/);
  pending[0].reject(new Error("SECRET sauvegarde"));
  await rejected;
  let authenticated = false;
  await auth.login(credentials, "ip-3", async () => { authenticated = true; });
  assert.equal(authenticated, true);
  pending[1].resolve();
  await second;
});

test("limitation connexion : format non JSON non comptabilisé, contrairement aux identifiants invalides", async () => {
  const controller = new AuthController({ service: service(), clearCookie: forbidden });
  for (let i = 0; i < 11; i++) {
    const req = request(), res = response(); req.is = () => false;
    await controller.login(req, res);
    assert.equal(res.statusCode, 415);
  }
  for (let i = 0; i < 10; i++) {
    const req = request(), res = response(); req.body = {};
    await controller.login(req, res);
    assert.equal(res.statusCode, 401);
  }
  const res = response();
  await controller.login(request(), res);
  assert.equal(res.statusCode, 429);
  assert.equal(res.headers["Retry-After"], "900");
});

test("limitation connexion : le nettoyage après échec de sauvegarde occupe aussi les deux places", async () => {
  const pending = [];
  const auth = service();
  const controller = new AuthController({ service: auth, clearCookie: () => {},
    async sessionAction(_session, action) {
      if (action === "save") throw new Error("Échec de sauvegarde");
      if (action === "destroy") await new Promise(resolve => pending.push(resolve));
    }
  });
  const first = response(), second = response();
  const a = controller.login(request(), first);
  const b = controller.login({ ...request(), ip: "ip-2" }, second);
  await new Promise(setImmediate);
  assert.equal(pending.length, 2);
  const blocked = response();
  await controller.login({ ...request(), ip: "ip-3" }, blocked);
  assert.equal(blocked.statusCode, 429);
  pending.forEach(resolve => resolve());
  await Promise.all([a, b]);
  assert.equal(first.statusCode, 503);
  assert.equal(second.statusCode, 503);
  await auth.login(credentials, "ip-3", async () => {});
});

test("AuthService : erreurs SQL, fallback et vérification libèrent la capacité", async () => {
  for (const options of [
    { repository: { isAvailable: () => true, findByEmail: async () => { throw new Error("SQL interne"); } } },
    { dummyHashProvider: async () => { throw new Error("Argon2 interne"); } },
    { passwordVerifier: { verify: async () => { throw new Error("Vérification interne"); } } }
  ]) {
    const auth = service(options);
    const controller = new AuthController({ service: auth, clearCookie: forbidden });
    for (let i = 0; i < 3; i++) {
      const res = response();
      await controller.login({ ...request(), ip: `ip-${i}` }, res);
      assert.equal(res.statusCode, 503);
      assert.deepEqual(res.body, { error: "Authentification indisponible. Réessayez plus tard." });
    }
  }
});

test("adaptateur historique : mêmes handlers et réponses pour les cas sans stockage", async () => {
  const legacy = authHandlers({ database: null, clearCookie: () => {} });
  const direct = new AuthController({ service: new AuthService({ repository: new AuthRepository(null) }), clearCookie: () => {} });
  assert.deepEqual(Object.keys(legacy).sort(), ["login", "logout", "me"]);
  for (const action of ["login", "me", "logout"]) {
    const a = response(), b = response(), first = request(), second = request();
    first.session.destroy = callback => callback(); second.session.destroy = callback => callback();
    await legacy[action](first, a); await direct[action](second, b);
    assert.equal(a.statusCode, b.statusCode);
    assert.deepEqual(a.body, b.body);
    assert.equal(a.ended, b.ended);
  }
});

test("HTTP auth : méthodes, variantes d'URL et priorité CSRF avant parsing JSON", async () => {
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const route of ["login", "me", "logout"]) {
      for (const suffix of ["", "/", "//", "/other", "?ignored=1"]) {
        for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
          const res = await fetch(`${base}/api/auth/${route}${suffix}`, { method,
            headers: { "X-Requested-With": "ViteGourmand", "Content-Type": "application/json" },
            ...(method === "POST" ? { body: "{}" } : {}) });
          const matched = ["", "/", "?ignored=1"].includes(suffix) && (route === "me" ? ["GET", "HEAD"].includes(method) : method === "POST");
          assert.equal(res.status, matched ? route === "logout" ? 204 : 401 : 404, `${method} ${route}${suffix}`);
          assert.equal(res.headers.get("cache-control"), "no-store");
          assert.equal(res.headers.get("x-powered-by"), null);
        }
      }
    }
    for (const body of ["{", JSON.stringify({ text: "x".repeat(3000) })]) {
      const blocked = await fetch(base + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      assert.equal(blocked.status, 403);
    }
    for (const [body, expected] of [["{", 400], [JSON.stringify({ text: "x".repeat(3000) }), 413]]) {
      const res = await fetch(base + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", "X-Requested-With": "ViteGourmand" }, body });
      assert.equal(res.status, expected);
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});
