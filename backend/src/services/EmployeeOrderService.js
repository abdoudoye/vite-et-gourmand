"use strict";

const { fail } = require("../../order-rules.js");
const { validId } = require("../validation/admin-input");
const STATUSES = ["en_attente","accepte","en_preparation","en_livraison","livre","attente_retour_materiel","terminee","annulee","refusee"];

const summary = row => ({ ...row, totalCents: Number(row.totalCents) });

function validateDecision(body, now) {
  if (!body || !["accepte","refusee"].includes(body.status)) fail("Transition non autorisée.");
  if (body.status === "accepte") return { status:"accepte",reason:"Commande acceptée par l’équipe" };
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const method = body.contact?.method;
  const at = body.contact?.at;
  if (!reason || reason.length > 500 || /[\p{Cc}\p{Cf}<>]/u.test(reason)) fail("Indiquez un motif de refus valide (500 caractères maximum).");
  if (!["telephone","email"].includes(method) || typeof at !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(at) || !Number.isFinite(Date.parse(at)) || Date.parse(at) > now) {
    fail("Déclarez le mode et la date du contact préalable avec le client.");
  }
  if (new Date(at).toISOString() !== (at.length === 20 ? at.replace("Z",".000Z") : at)) fail("Date de contact invalide.");
  return { status:"refusee",reason,contact:{method,at:new Date(at).toISOString()} };
}


class EmployeeOrderService {
  constructor({ repository, now = Date.now }) {
    this.repository = repository;
    this.now = now;
  }

  async authorize(id, query) {
    if (!this.repository.isAvailable()) fail("Commandes indisponibles.", 503);
    const user = await this.repository.findStaff(id, query);
    if (!user || !user.is_active || user.deactivated_at !== null) fail("Authentification requise.", 401);
    if (!["employe","administrateur"].includes(user.role_code)) fail("Acc\u00e8s r\u00e9serv\u00e9 aux employ\u00e9s et administrateurs.", 403);
    return user;
  }

  async findAll(query) {
    const { status, clientId } = query;
    const offset = query.offset ?? "0";
    if ((status !== undefined && !STATUSES.includes(status)) || (clientId !== undefined && !validId(clientId)) ||
      typeof offset !== "string" || !/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset))) fail("Filtres ou page invalides.");
    return (await this.repository.findAll(status || null, clientId || null, Number(offset))).map(summary);
  }

  async readDetail(query, id) {
    const row = await this.repository.findSummary(query, id);
    if (!row) fail("Commande introuvable.", 404);
    const details = await this.repository.findDetails(query, id);
    const item = await this.repository.findAmounts(query, id);
    const history = await this.repository.findHistory(query, id);
    const contacts = await this.repository.findContacts(query, id);
    return { ...summary(row), ...details, ...item, history, contacts };
  }

  async detail(actorId, id) {
    if (!validId(id)) fail("Commande introuvable.", 404);
    return this.repository.transaction(async query => {
      await this.authorize(actorId, query);
      if (!await this.repository.lockForShare(query, id)) fail("Commande introuvable.", 404);
      return this.readDetail(query, id);
    });
  }

  async decision(actorId, id, body) {
    if (!validId(id)) fail("Commande introuvable.", 404);
    const decision = validateDecision(body, this.now());
    return this.repository.transaction(async query => {
      const actor = await this.authorize(actorId, query);
      // Meme verrou que les modifications/annulations client, avant tout stock.
      const order = await this.repository.findForUpdate(query, id);
      if (!order) fail("Commande introuvable.", 404);
      if (order.status_code === decision.status) return { order: await this.readDetail(query, id), replayed: true };
      if (order.status_code !== "en_attente") fail("Cette commande n\u2019est plus en attente. Rechargez son \u00e9tat.", 409);
      if (decision.status === "refusee") {
        const item = await this.repository.findMenuItem(query, id);
        if (!item) fail("Commande incompl\u00e8te.", 409);
        await this.repository.recordContact(query, id, actor.id, decision);
        await this.repository.restoreStock(query, item.menu_id);
      }
      await this.repository.updateStatus(query, id, actor.id, decision, new Date(this.now()));
      return { order: await this.readDetail(query, id), replayed: false };
    });
  }
}

module.exports = { EmployeeOrderService, validateDecision, STATUSES };
