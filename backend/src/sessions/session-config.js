"use strict";

const session = require("express-session");
const { randomBytes } = require("node:crypto");
const { SESSION_DURATION } = require("./constants.js");
const { LocalSessionStore } = require("./LocalSessionStore.js");
const { PostgresSessionStore } = require("./PostgresSessionStore.js");

function readSessionConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const mode = env.SESSION_STORE || (production ? "postgres" : "memory");
  if (!["memory", "postgres"].includes(mode) || (production && mode !== "postgres")) throw new Error("Stockage de session invalide.");
  const secret = env.SESSION_SECRET || (production ? "" : randomBytes(32).toString("hex"));
  if (secret.length < 32) throw new Error("SESSION_SECRET doit contenir au moins 32 caractères.");
  let origin = env.APP_ORIGIN || "";
  if (origin) {
    const url = new URL(origin);
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== origin) throw new Error("APP_ORIGIN invalide.");
  }
  if (production && !origin.startsWith("https://")) throw new Error("APP_ORIGIN HTTPS requis en production.");
  const proxy = env.TRUST_PROXY_HOPS || "0";
  if (!["0", "1"].includes(proxy)) throw new Error("TRUST_PROXY_HOPS doit valoir 0 ou 1.");
  return { production, mode, secret, origin, trustProxy: Number(proxy) };
}

function createSession({ config, database, store }) {
  if (!store && config.mode === "postgres" && !database) throw new Error("PostgreSQL requis pour les sessions.");
  const cookie = { httpOnly: true, sameSite: "lax", secure: config.production, path: "/", maxAge: SESSION_DURATION };
  const name = config.production ? "__Host-vg.sid" : "vg.sid";
  const middleware = session({ name, secret: config.secret, resave: false, saveUninitialized: false,
    rolling: false, cookie, store: store || (config.mode === "postgres" ? new PostgresSessionStore(database) : new LocalSessionStore()) });
  const clear = (res) => res.clearCookie(name, { httpOnly: true, sameSite: "lax", secure: config.production, path: "/" });
  return { middleware, clear };
}

module.exports = { readSessionConfig, createSession };
