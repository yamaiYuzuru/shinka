import { type Router } from "express";
import { RecordModel as Store } from "../models/db.js";
import { digest, fail } from "../middleware/auth.js";
import { marketNews, marketNewsQuery } from "../schemas/marketNews.js";

export function registerMarketNews(dot: Router, authenticated: Router) {
  dot.post("/dot/v1/market-news", async (req, res) => {
    const data = marketNews.parse(req.body);
    const owner = res.locals.owner;
    const key = digest(data.eventId + "/" + data.language);
    const filter = { owner, kind: "market-news", key };
    // A retry can have updated retrieval/generation times, but the event
    // itself remains immutable. Distinct material developments get new IDs.
    const fingerprint = digest(
      JSON.stringify({
        ...data,
        generatedAt: null,
        sources: data.sources
          .map(({ publisher, url, publishedAt }) => ({
            publisher,
            url,
            publishedAt,
          }))
          .sort((a, b) => a.url.localeCompare(b.url)),
      }),
    );
    const existing = await Store.findOne(filter);
    if (!existing) {
      try {
        await Store.create({
          ...filter,
          data: {
            ...data,
            fingerprint,
            eventTime: new Date(data.occurredAt),
            verification: "agent-supplied",
            stale: data.sources.some(
              (s) => Date.now() - Date.parse(s.retrievedAt) > 7 * 86400000,
            ),
          },
        });
        res.status(201).json({ data: { id: key, duplicate: false } });
        return;
      } catch (e) {
        if (!(e && typeof e === "object" && "code" in e && e.code === 11000))
          throw e;
      }
    }
    const winner = existing ?? (await Store.findOne(filter));
    if (winner?.data.fingerprint !== fingerprint) fail(409, "event_conflict");
    res.json({ data: { id: key, duplicate: true } });
  });

  authenticated.get("/market-news", async (req, res) => {
    const { page, limit, category, severity, language } = marketNewsQuery.parse(
      req.query,
    );
    const rows = await Store.find({
      owner: res.locals.owner,
      kind: "market-news",
      ...(category && { "data.category": category }),
      ...(severity && { "data.severity": severity }),
      ...(language && { "data.language": language }),
    })
      .sort({ "data.eventTime": -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    res.json({
      data: rows.map((r) => {
        const {
          fingerprint: _fingerprint,
          eventTime: _eventTime,
          ...data
        } = r.data;
        return { ...data, id: r.key, createdAt: r.createdAt };
      }),
      page,
      limit,
    });
  });
}
