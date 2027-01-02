import { z } from "zod";
import { severity } from "../services/notify.js";

export const categories = [
  "macro",
  "central-bank",
  "geopolitics",
  "regulation",
  "markets",
  "commodities",
  "currencies",
  "industry",
  "other",
] as const;
const instant = z.iso
  .datetime()
  .refine((v) => Date.parse(v) <= Date.now() + 60000);
const source = z
  .strictObject({
    publisher: z.string().trim().min(1).max(200),
    url: z
      .url({ protocol: /^https$/, hostname: z.regexes.domain })
      .max(2048)
      .refine((v) => {
        if (!URL.canParse(v)) return false;
        const u = new URL(v);
        return !u.username && !u.password;
      }),
    publishedAt: instant,
    retrievedAt: instant,
  })
  .refine((s) => Date.parse(s.publishedAt) <= Date.parse(s.retrievedAt));
export const marketNews = z
  .strictObject({
    schemaVersion: z.literal("1.0"),
    eventId: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,127}$/),
    generatedAt: instant,
    occurredAt: instant,
    language: z.enum(["de", "en"]).default("de"),
    category: z.enum(categories),
    severity: z.enum(severity),
    quality: z.enum(["partial", "conflicting", "reviewed"]).default("partial"),
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().min(1).max(4000),
    marketImpact: z.string().trim().min(1).max(4000).optional(),
    sources: z.array(source).min(1).max(20),
  })
  .superRefine((n, ctx) => {
    const seen = new Set<string>();
    if (Date.parse(n.occurredAt) > Date.parse(n.generatedAt))
      ctx.addIssue({
        code: "custom",
        path: ["occurredAt"],
        message: "event after generation",
      });
    n.sources.forEach((s, i) => {
      if (
        seen.has(s.url) ||
        Date.parse(s.retrievedAt) > Date.parse(n.generatedAt)
      )
        ctx.addIssue({
          code: "custom",
          path: ["sources", i],
          message: "duplicate source or retrieval after generation",
        });
      seen.add(s.url);
    });
  });
export const marketNewsQuery = z.strictObject({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  category: z.enum(categories).optional(),
  severity: z.enum(severity).optional(),
  language: z.enum(["de", "en"]).optional(),
});
