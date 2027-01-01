import { manual } from "./routes/manual.js";
import { spec } from "./config/openapi.js";
import { schedule } from "./jobs/scheduler.js";
import { monitor } from "./routes/monitor.js";
import { sockets } from "./services/notify.js";
import { dot, research } from "./controllers/dot.js";
import { portfolio } from "./routes/portfolio.js";
import express, { type ErrorRequestHandler } from "express";
import mongoose from "mongoose";
import helmet from "helmet";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import winston from "winston";
import { ZodError } from "zod";
import { pathToFileURL } from "node:url";
import { connect } from "./models/db.js";
import { auth } from "./middleware/auth.js";
const log = winston.createLogger({
  transports: [new winston.transports.Console()],
});
export const app = express(),
  api = express.Router();
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
app.use(helmet(), cors({ origin: process.env.CORS_ORIGIN || false }));
// Orchestrators must be able to check readiness independently of sessions and request quotas.
app.get(["/", "/health", "/api/v1", "/api/v1/health"], (_, res) => {
  res
    .set("Cache-Control", "no-store")
    .status(mongoose.connection.readyState === 1 ? 200 : 503)
    .json({ data: { connected: mongoose.connection.readyState === 1 } });
});
app.use(
  rateLimit({ limit: 300, windowMs: 60000, message: { error: "rate_limit" } }),
  express.json({ limit: "1mb" }),
);
app.use("/api/v1", api);
api.get("/openapi.json", (_, res) => res.json(spec));
api.use((req, res, next) => {
  res.on("finish", () =>
    log.info("request", {
      method: req.method,
      route: req.route?.path,
      status: res.statusCode,
      user: res.locals.owner,
    }),
  );
  next();
});
api.use(dot, auth, research, monitor);
api.use(manual, portfolio);
app.use((_, res) => {
  res.status(404).json({ error: "missing" });
});
app.use(((err, req, res, _next) => {
  const status =
    err instanceof ZodError || String(err.code).startsWith("CSV_")
      ? 400
      : err.code === 11000 || err.name === "VersionError"
        ? 409
        : err.status || 500;
  res.status(status).json({
    error: err.public
      ? err.message
      : status === 409
        ? "conflict"
        : status === 500
          ? "internal"
          : "invalid",
    fields: err instanceof ZodError ? err.issues.map((i) => i.path) : undefined,
  });
}) as ErrorRequestHandler);
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/shinka");
  schedule();
  sockets(app.listen(8080));
}
