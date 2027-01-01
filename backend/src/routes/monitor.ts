import { Router } from "express";
import { collection } from "../repositories/records.js";
import { User, RecordModel as Store } from "../models/db.js";
import { health } from "../providers/market.js";
import { settings } from "../services/notify.js";
import { preferences } from "../schemas/preferences.js";
import { fail } from "../utils/error.js";
export const monitor = Router();
for (const [kind, schema] of Object.entries(preferences))
  collection(monitor, kind, schema, true);
for (const name of ["jobs", "notifications", "news", "changes"])
  collection(monitor, name);
monitor.put("/settings", async (req, res) => {
  const data = settings.parse(req.body);
  await User.updateOne({ _id: res.locals.owner }, { settings: data });
  res.json({ data });
});
monitor.put("/notifications/:id", async (req, res) => {
  const result = await Store.updateOne(
    { owner: res.locals.owner, kind: "notifications", key: req.params.id },
    { $set: { "data.read": true } },
  );
  if (!result.matchedCount) fail(404, "missing");
  res.json({ data: { read: true } });
});
monitor.get("/providers", (_, res) =>
  res.json({
    data: {
      alpha: !!process.env.ALPHA_KEY,
      twelve: !!process.env.TWELVE_KEY,
      health: Object.fromEntries(health),
    },
  }),
);
