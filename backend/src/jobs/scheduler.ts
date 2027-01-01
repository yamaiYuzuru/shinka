import cron from "node-cron";
import { randomUUID } from "node:crypto";
import { Decimal } from "decimal.js";
import { RecordModel as Store, User } from "../models/db.js";
import { market, health } from "../providers/market.js";
import { valuation } from "../routes/portfolio.js";
import { enqueue } from "../controllers/dot.js";
import { notify } from "../services/notify.js";
import { digest } from "../middleware/auth.js";
import { differences } from "../schemas/research.js";
const zone = "Europe/Berlin";
const day = () => new Date().toLocaleDateString("sv-SE", { timeZone: zone });
export function sessionOpen(exchange: string, at = new Date()) {
  const us = ["NYSE", "NASDAQ", "XNYS", "XNAS"].includes(exchange);
  const timeZone = us ? "America/New_York" : zone;
  const weekday = at.toLocaleDateString("en-US", {
    timeZone,
    weekday: "short",
  });
  const clock = at.toLocaleTimeString("de-DE", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    !["Sat", "Sun"].includes(weekday) &&
    clock >= (us ? "09:30" : "09:00") &&
    clock < (us ? "16:00" : "17:30")
  );
}
const intervals: Record<string, number> = {
  hourly: 1,
  "6h": 6,
  daily: 24,
  weekly: 168,
};
export async function execute(owner: string, job: string) {
  let errors = 0;
  async function attempt(fn: () => Promise<void>) {
    try {
      await fn();
    } catch {
      errors++;
    }
  }
  const assets = await Store.find({ owner, kind: "assets" });
  if (job === "health")
    return { errors, providers: Object.fromEntries(health) };
  if (job === "summary") {
    const interval = (await User.findById(owner))?.settings?.summary;
    if (
      interval === "daily" ||
      (interval === "weekly" &&
        new Date().toLocaleDateString("en-US", {
          timeZone: zone,
          weekday: "short",
        }) === "Mon")
    ) {
      const count = await Store.countDocuments({
        owner,
        kind: "notifications",
        createdAt: {
          $gte: new Date(
            Date.now() - (interval === "daily" ? 1 : 7) * 86400000,
          ),
        },
      });
      await notify(owner, "", interval + " · " + count, "informational", day());
    }
    return { errors };
  }
  if (["valuation", "snapshot", "fx"].includes(job)) {
    for (const portfolio of await Store.find({ owner, kind: "portfolios" }))
      await attempt(async () => {
        const base = portfolio.data.base;
        if (job === "fx") {
          for (const from of new Set(
            assets.map((a) => String(a.data.currency)),
          ))
            if (from !== base)
              await market(
                owner,
                from + base,
                {
                  currency: from,
                  symbol: base,
                  exchange: "FX",
                  type: "stock",
                  name: from,
                },
                "fx",
              );
          return;
        }
        const { total, cash, invested, sources } = await valuation(
          owner,
          portfolio.data,
        );
        const date = day();
        await Store.updateOne(
          {
            owner,
            kind: job === "snapshot" ? "snapshots" : "valuations",
            key: portfolio.key + (job === "snapshot" ? date : ""),
          },
          {
            $set: {
              data: {
                portfolio: portfolio.key,
                date,
                total: total?.toString() ?? null,
                cash: cash.toString(),
                invested: invested.toString(),
                sources,
              },
            },
          },
          { upsert: true },
        );
      });
    return { errors };
  }
  // Start with the oldest observation so small quotas do not permanently starve later listings.
  if (job !== "research") {
    const cached = await Store.find({ owner, kind: "market" })
      .select({ key: 1, updatedAt: 1 })
      .lean();
    const times = new Map(
      cached.map((doc) => [doc.key, doc.updatedAt.getTime()]),
    );
    assets.sort(
      (a, b) =>
        (times.get(a.key + ":" + job) ?? 0) -
        (times.get(b.key + ":" + job) ?? 0),
    );
  }
  for (const a of assets)
    await attempt(async () => {
      const alerts = await Store.find({
        owner,
        kind: "alerts",
        "data.asset": a.key,
        "data.enabled": true,
      });
      if (job === "research") {
        for (const rule of alerts) {
          const hours = intervals[rule.data.interval];
          if (!hours) continue;
          const last = await Store.findOne({
            owner,
            kind: "tasks",
            key: a.key,
          });
          if (!last || last.updatedAt.getTime() + hours * 3600000 <= Date.now())
            await enqueue(owner, a.key, a.data);
        }
        return;
      }
      if (
        job !== "news" &&
        job !== "quote" &&
        job !== "dividends" &&
        job !== "upcoming" &&
        job !== "earnings"
      )
        return;
      if (job === "quote" && !sessionOpen(a.data.exchange)) return;
      const old = await Store.findOne({
        owner,
        kind: "market",
        key: a.key + ":" + job,
      });
      const response = (await market(owner, a.key, a.data, job)) as {
        value: any;
        source: string;
        fetchedAt: string;
        stale?: boolean;
      };
      if (response.stale) throw Error();
      const { source, fetchedAt: at, value } = response;
      if (job === "news") {
        const categories: string[] =
          (await User.findById(owner))?.settings?.newsCategories ?? [];
        const articles: string[] = [];
        for (const article of value) {
          const key = digest(a.key + article.url);
          const inserted = await Store.updateOne(
            { owner, kind: "news", key },
            { $setOnInsert: { data: { asset: a.key, article, source, at } } },
            { upsert: true },
          );
          if (
            inserted.upsertedCount &&
            Array.isArray(article.topics) &&
            article.topics.some((t: { topic: string }) =>
              categories.includes(t.topic),
            )
          )
            articles.push(key);
        }
        if (articles.length && alerts.length)
          await notify(
            owner,
            a.key,
            "news",
            "low",
            digest(articles.sort().join()),
          );
        return;
      }
      if (!old || JSON.stringify(old.data.value) === JSON.stringify(value))
        return;
      const previous = old.data.value;
      const id = digest(a.key + job + at);
      if (job === "quote") {
        const before = new Decimal(previous.price),
          after = new Decimal(value.price);
        const change = differences(value.price, previous.price);
        if (before.eq(after)) return;
        const triggered = alerts.some(
          ({ data: r }) =>
            (r.above && before.lt(r.above) && after.gte(r.above)) ||
            (r.below && before.gt(r.below) && after.lte(r.below)) ||
            (r.percent && new Decimal(change.percent!).abs().gte(r.percent)),
        );
        if (!triggered) return;
        await Store.create({
          owner,
          kind: "changes",
          key: id,
          data: {
            asset: a.key,
            at,
            source,
            previous: previous.price,
            current: value.price,
            ...change,
            severity: "medium",
            explanation: "Price threshold crossed",
          },
        });
      } else {
        await Store.create({
          owner,
          kind: "changes",
          key: id,
          data: {
            asset: a.key,
            at,
            source,
            previous,
            current: value,
            severity: "medium",
            explanation: job,
          },
        });
      }
      await notify(owner, a.key, job, "medium", id);
    });
  return { errors };
}
export function schedule() {
  const jobs = {
    quote: "*/15 * * * 1-5",
    valuation: "5 * * * *",
    snapshot: "55 23 * * *",
    news: "15 */4 * * *",
    dividends: "10 8 * * *",
    earnings: "25 8 * * *",
    upcoming: "25 10 * * *",
    fx: "40 16 * * 1-5",
    health: "0 * * * *",
    research: "0 * * * *",
    summary: "0 18 * * *",
  };
  for (const [job, defaultTime] of Object.entries(jobs)) {
    const expression = process.env["CRON_" + job.toUpperCase()] || defaultTime;
    if (expression === "off") continue;
    const task = cron.schedule(
      expression,
      async () => {
        for (const user of await User.find()) {
          const start = Date.now();
          let result: Record<string, unknown>;
          try {
            result = await execute(user.id, job);
          } catch {
            result = { errors: 1 };
          }
          await Store.create({
            owner: user.id,
            kind: "jobs",
            key: randomUUID(),
            data: {
              job,
              ...result,
              status: result.errors ? "failed" : "ok",
              durationMs: Date.now() - start,
              next: task.getNextRun(),
            },
          });
        }
      },
      { timezone: zone, noOverlap: true },
    );
  }
}
