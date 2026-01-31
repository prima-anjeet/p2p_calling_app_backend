const mongoose = require("mongoose");
const callSchema = new mongoose.Schema({
  caller: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  callee: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  status: {
    type: String,
    enum: ["pending", "accepted", "rejected", "ended", "timed_out"],
    default: "pending",
  },
  type: { type: String, enum: ["audio", "video"], default: "video" },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model("Call", callSchema);
