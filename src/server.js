const express = require("express");
const http = require("http");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const mongoose = require("mongoose");
const socketIo = require("socket.io");
const dotenv = require("dotenv");
const webPush = require("web-push");
const authRoutes = require("./routes/auth");
const userRoutes = require("./routes/users");
const authMiddleware = require("./middleware/auth");
const { sendPushNotification } = require("./utils/webPush");
const User = require("./models/User");
const PushSubscription = require("./models/PushSubscription");
const Call = require("./models/Call");

dotenv.config();

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: process.env.FRONTEND_URL || "http://localhost:3000",
    methods: ["GET", "POST"],
    credentials: true,
  },
});

app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:3000",
    credentials: true,
  }),
);
app.use(express.json());
app.use(cookieParser());

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("MongoDB connected"))
  .catch((err) => console.error("MongoDB connection error:", err));

webPush.setVapidDetails(
  "mailto:ajwithsingh137775@gmail.com",
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY,
);

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);

io.use(async (socket, next) => {
  const token =
    socket.handshake.auth.token ||
    socket.handshake.headers.cookie?.split("jwt=")[1];
  if (!token) return next(new Error("Authentication error"));
  try {
    const decoded = require("jsonwebtoken").verify(
      token,
      process.env.JWT_SECRET,
    );
    socket.userId = decoded.userId;
    next();
  } catch (err) {
    next(new Error("Authentication error"));
  }
});


const onlineUsers = new Map(); 

io.on("connection", async (socket) => {
  // Fetch user details to get name
  const user = await User.findById(socket.userId);
  const userName = user ? user.name : "Unknown"; // Fallback if no name

  onlineUsers.set(socket.userId, { socketId: socket.id, name: userName });

  // Broadcast online list with names
  const onlineList = Array.from(onlineUsers.entries()).map(([id, data]) => ({
    userId: id,
    name: data.name,
  }));
  io.emit("online-users", onlineList);

  // Check for pending calls explicitly requested by frontend
  socket.on("check-pending-calls", async () => {
    try {
      const calls = await Call.find({
        callee: socket.userId,
        status: "pending",
      })
        .sort({ createdAt: -1 })
        .limit(1);

      if (calls.length > 0) {
        const call = calls[0];
        const caller = await User.findById(call.caller);
        socket.emit("incoming-call", {
          callerId: call.caller,
          callerName: caller ? caller.name : "Unknown",
          callId: call._id,
          callType: call.type || "video",
        });
      }
    } catch (err) {
      console.error("Error checking pending calls:", err);
    }
  });

  socket.on("initiate-call", async ({ calleeId, callType = "video" }) => {
    try {
      const calleeData = onlineUsers.get(calleeId);
      const caller = await User.findById(socket.userId);

      const call = new Call({
        caller: socket.userId,
        callee: calleeId,
        status: "pending",
        type: callType,
      });
      await call.save();

      if (calleeData) {
        const calleeSocket = io.sockets.sockets.get(calleeData.socketId);
        calleeSocket.emit("incoming-call", {
          callerId: socket.userId,
          callerName: caller.name,
          callId: call._id,
          callType,
        });
      } else {
      const subscriptionDoc = await PushSubscription.findOne({
          userId: calleeId,
        });
        if (subscriptionDoc) {
          const payload = JSON.stringify({
            title: "Incoming Call",
            body: `From ${caller.name}`,
            data: {
              callId: call._id,
              url: `${process.env.FRONTEND_URL}/dashboard`,
            },
          });
          sendPushNotification(subscriptionDoc.subscription, payload);
        }
      }
    } catch (err) {
      console.error("Error in initiate-call:", err);
    }
  });

  socket.on("accept-call", async ({ callId, callerId }) => {
    try {
      console.log(
        `Accept-call received. CallId: ${callId}, CallerId: ${callerId}`,
      );
      const call = await Call.findByIdAndUpdate(callId, { status: "accepted" });
      const callerData = onlineUsers.get(callerId);
      console.log(`CallerData found:`, callerData ? "Yes" : "No");
      if (callerData) {
        io.to(callerData.socketId).emit("call-accepted", {
          calleeId: socket.userId,
          callId,
          callType: call ? call.type : "video",
        });
        console.log(`call-accepted emitted to socket: ${callerData.socketId}`);
      } else {
        console.log(`Caller ${callerId} not found in onlineUsers`);
      }
    } catch (err) {
      console.error("Error in accept-call:", err);
    }
  });

  socket.on("reject-call", async ({ callId, callerId }) => {
    await Call.findByIdAndUpdate(callId, { status: "rejected" });
    const callerData = onlineUsers.get(callerId);
    if (callerData) {
      io.to(callerData.socketId).emit("call-rejected", {
        calleeId: socket.userId,
      });
    }
  });

  socket.on("cancel-call", async ({ calleeId }) => {
    const calleeData = onlineUsers.get(calleeId);
    if (calleeData) {
      io.to(calleeData.socketId).emit("call-cancelled", {
        callerId: socket.userId,
      });
    }
  });

  socket.on("offer", ({ offer, to }) => {
    const toData = onlineUsers.get(to);
    if (toData)
      io.to(toData.socketId).emit("offer", { offer, from: socket.userId });
  });

  socket.on("answer", ({ answer, to }) => {
    const toData = onlineUsers.get(to);
    if (toData)
      io.to(toData.socketId).emit("answer", { answer, from: socket.userId });
  });

  socket.on("ice-candidate", ({ candidate, to }) => {
    const toData = onlineUsers.get(to);
    if (toData)
      io.to(toData.socketId).emit("ice-candidate", {
        candidate,
        from: socket.userId,
      });
  });

  socket.on("end-call", async ({ peerId, callId }) => {
    await Call.findByIdAndUpdate(callId, { status: "ended" });
    const peerData = onlineUsers.get(peerId);
    if (peerData)
      io.to(peerData.socketId).emit("call-ended", { from: socket.userId });
  });


  socket.on("subscribe-push", async (subscription) => {
    await PushSubscription.findOneAndUpdate(
      { userId: socket.userId },
      { subscription },
      { upsert: true },
    );
  });


  socket.on("disconnect", () => {
 
    const existingUser = onlineUsers.get(socket.userId);
    if (existingUser && existingUser.socketId === socket.id) {
      onlineUsers.delete(socket.userId);

      const onlineList = Array.from(onlineUsers.entries()).map(
        ([id, data]) => ({
          userId: id,
          name: data.name,
        }),
      );
      io.emit("online-users", onlineList);
    }
  });
});


setInterval(async () => {
  const timeout = new Date(Date.now() - 60000); // 1 min
  await Call.updateMany(
    { status: "pending", createdAt: { $lt: timeout } },
    { status: "timed_out" },
  );
}, 60000);

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
