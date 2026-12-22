const { configureStartup, serve } = require("../src/runtime");
configureStartup();

require("dotenv").config({ path: require("node:path").resolve(__dirname, ".env") });

// Set these before importing Mongoose models during a controlled local run.
if (process.env.CONTROLLED_STARTUP === "true") {
  const mongoose = require("mongoose");
  mongoose.set("autoIndex", false);
  mongoose.set("autoCreate", false);
}

const app = require("./app");
const connectDB = require("./config/mongodb");

serve({
  app,
  name: "Server_3",
  port: Number(process.env.PORT || 4000),
  connect: () => connectDB(process.env.SERVER3_MONGO_URI),
  disconnect: [() => require("mongoose").disconnect()],
  startJobs: app.startBackgroundJobs,
});
