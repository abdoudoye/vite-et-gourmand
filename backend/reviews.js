"use strict";
const { PublicReviewRepository } = require("./src/repositories/PublicReviewRepository.js");
const { PublicReviewService } = require("./src/services/PublicReviewService.js");
const { PublicReviewController } = require("./src/controllers/PublicReviewController.js");
const { ReviewRepository } = require("./src/repositories/ReviewRepository");
const { ReviewService } = require("./src/services/ReviewService");
const { ReviewController } = require("./src/controllers/ReviewController");

function reviewHandlers({ database, now = Date.now }) {
  const publicController = new PublicReviewController(new PublicReviewService(new PublicReviewRepository(database)));
  const controller = new ReviewController({ service: new ReviewService(new ReviewRepository(database)), database, now });
  return { create: controller.create, publicList: publicController.list };
}
module.exports = { reviewHandlers };
