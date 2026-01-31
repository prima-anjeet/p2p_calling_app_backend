const express = require("express");
const router = express.Router();
const userController = require("../controllers/user.controller");
const authMiddleware = require("../middleware/auth");

router.get("/", authMiddleware, userController.getAllUsers);

module.exports = router;
