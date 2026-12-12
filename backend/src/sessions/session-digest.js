"use strict";

const { createHash } = require("node:crypto");
const digest = (sid) => createHash("sha256").update(sid).digest("hex");

module.exports = { digest };
