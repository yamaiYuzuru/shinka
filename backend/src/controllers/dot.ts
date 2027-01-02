import { notify, severity } from "../services/notify.js";
import { Router } from "express";
import { RecordModel as Store, User } from "../models/db.js";
import { digest, token, fail } from "../middleware/auth.js";
import { report, changes } from "../schemas/research.js";
import { collection, find } from "../repositories/records.js";
import { registerMarketNews } from "./marketNews.js";
export const dot = Router(),
  research = Router();
collection(research, "research");
research.post("/dot/key", async (_, res) => {
  const key = token();
  await User.updateOne({ _id: res.locals.owner }, { dot: digest(key) });
  res.json({ data: key });
});
research.delete("/dot/key", async (_, res) => {
  await User.updateOne({ _id: res.locals.owner }, { $unset: { dot: 1 } });
  res.sendStatus(204);
});
dot.use("/dot/v1", async (req, res, next) => {
  const key = req.get("X-Dot-Key");
  const user = key && (await User.findOne({ dot: digest(key) }));
  if (!user) fail(401, "dot_key");
  res.locals.owner = user.id;
  next();
});
registerMarketNews(dot, research);
dot.post("/dot/v1/reports", async (req, res) => {
  const data = report.parse(req.body),
    owner = res.locals.owner;
  const asset = await find(owner, "assets", data.asset);
  if (asset.data.type !== data.type) fail(422, "instrument_type");
  const key = digest(
    data.asset + new Date(data.generatedAt).toISOString() + data.language,
  );
  const filter = { kind: "research", owner, key };
  const previous = await Store.findOne({
    owner,
    kind: "research",
    "data.asset": data.asset,
    "data.language": data.language,
  }).sort({ "data.time": -1 });
  const time = new Date(data.generatedAt);
  const hash = digest(JSON.stringify(data));
  const existing = await Store.findOne(filter);
  if (existing) {
    if (existing.data.hash !== hash) fail(409, "report_conflict");
    res.json({ data: { id: key, duplicate: true } });
    return;
  }
  if (previous && previous.data.time >= time) fail(422, "out_of_order");
  const fingerprint = digest(
    JSON.stringify({
      ...data,
      generatedAt: null,
      sources: data.sources.map(({ url, publishedAt }) => ({
        url,
        publishedAt,
      })),
    }),
  );
  if (previous?.data.fingerprint === fingerprint) {
    await Store.updateOne(
      { owner, kind: "tasks", key: data.asset },
      { $set: { "data.done": true } },
    );
    res.json({ data: { id: previous.key, duplicate: true } });
    return;
  }
  const events = changes(data, previous?.data);
  const stale = data.sources.some(
    (s) => Date.now() - Date.parse(s.retrievedAt) > 7 * 86400000,
  );
  await Store.create({
    ...filter,
    data: {
      ...data,
      time,
      hash,
      fingerprint,
      changes: events,
      stale,
      verification: "agent-supplied",
    },
  });
  await Store.updateOne(
    { owner, kind: "tasks", key: data.asset },
    { $set: { "data.done": true } },
  );
  if (events.length)
    await notify(
      owner,
      data.asset,
      "research",
      severity[
        Math.max(
          ...events.map((e) => severity.findIndex((s) => s === e.severity)),
        )
      ],
      key,
    );
  res.status(201).json({ data: { id: key, changes: events.length } });
});
dot.get("/dot/v1/tasks", async (_, res) => {
  const tasks = await Store.find({
    owner: res.locals.owner,
    kind: "tasks",
    "data.done": false,
  }).limit(100);
  res.json({ data: tasks.map((t) => t.data) });
});
research.post("/research/:asset/request", async (req, res) => {
  const doc = await find(res.locals.owner, "assets", req.params.asset);
  await enqueue(doc.owner, doc.key, doc.data);
  res.status(202).json({ data: { queued: true } });
});
export async function enqueue(
  owner: string,
  key: string,
  a: Record<string, string>,
) {
  const { name, symbol, exchange, isin, type } = a;
  await Store.updateOne(
    { owner, key, kind: "tasks" },
    {
      $set: {
        data: {
          asset: key,
          name,
          symbol,
          exchange,
          isin,
          type,
          language: "de",
          done: false,
        },
      },
    },
    { upsert: true },
  );
}
