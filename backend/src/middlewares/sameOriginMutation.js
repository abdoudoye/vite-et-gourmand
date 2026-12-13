"use strict";

// Un en-tête non simple bloque les formulaires et fetch inter-origines sans CORS.
// Origin et Fetch Metadata ajoutent une vérification contre les requêtes CSRF.
function sameOriginMutation(config) {
  return (req, res, next) => {
    const origin = req.get("Origin");
    const expected = config.origin || `${req.protocol}://${req.get("host")}`;
    if (req.get("X-Requested-With") !== "ViteGourmand" ||
        (origin && origin !== expected) || req.get("Sec-Fetch-Site") === "cross-site") {
      return res.status(403).json({ error: "Requête non autorisée." });
    }
    if (config.production && !req.secure) return res.status(503).json({ error: "Connexion sécurisée requise." });
    next();
  };
}

module.exports = { sameOriginMutation };
