import { z } from "zod";
import { Decimal } from "decimal.js";
const text = z.string().trim().min(1).max(4000);
const instant = z.iso
  .datetime()
  .refine((v) => Date.parse(v) <= Date.now() + 60000);
const source = z
  .strictObject({
    url: z
      .url({ protocol: /^https$/, hostname: z.regexes.domain })
      .refine((v) => {
        if (!URL.canParse(v)) return false;
        const u = new URL(v);
        return !u.username && !u.password;
      }),
    publishedAt: instant,
    retrievedAt: instant,
  })
  .refine((s) => Date.parse(s.publishedAt) <= Date.parse(s.retrievedAt));
const claim = z.strictObject({
  code: z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/),
  kind: z.enum([
    "fact",
    "calculated",
    "interpretation",
    "assumption",
    "forecast",
    "unverified",
  ]),
  text,
  value: z
    .string()
    .regex(/^-?\d{1,20}(\.\d{1,12})?$/)
    .optional(),
  unit: z.string().max(20).optional(),
  references: z.array(z.int().nonnegative()).max(20),
});
const common = {
  schemaVersion: z.literal("1.0"),
  asset: z.uuid(),
  generatedAt: instant,
  language: z.enum(["de", "en"]).default("de"),
  summary: text,
  sources: z.array(source).min(1).max(100),
  quality: z.enum(["partial", "conflicting", "reviewed"]).default("partial"),
};
const shared = [
  "market",
  "industry",
  "macro",
  "positive",
  "negative",
  "opportunity",
  "risk",
  "event",
  "comparison",
  "news",
  "dividend",
  "earnings",
  "warning",
  "management",
  "acquisition",
  "regulation",
] as const;
const claims = (topics: readonly string[]) =>
  z
    .array(claim.extend({ topic: z.enum(topics) }))
    .min(1)
    .max(300);
export const report = z
  .discriminatedUnion("type", [
    z.strictObject({
      ...common,
      type: z.literal("stock"),
      claims: claims([
        ...shared,
        "overview",
        "business",
        "position",
        "revenue",
        "margin",
        "debt",
        "cashFlow",
        "sustainability",
        "competition",
      ]),
    }),
    z.strictObject({
      ...common,
      type: z.literal("etf"),
      claims: claims([
        ...shared,
        "objective",
        "index",
        "ter",
        "replication",
        "distribution",
        "domicile",
        "aum",
        "trackingDifference",
        "holding",
        "sector",
        "geography",
        "concentration",
        "overlap",
      ]),
    }),
  ])
  .superRefine((r, ctx) => {
    const seen = new Set<string>();
    r.claims.forEach((c, i) => {
      const key = c.topic + "/" + c.code;
      if (
        seen.has(key) ||
        c.references.some((n) => n >= r.sources.length) ||
        (!c.references.length &&
          (c.kind === "fact" ||
            c.kind === "calculated" ||
            c.value !== undefined)) ||
        (c.value !== undefined && !c.unit)
      )
        ctx.addIssue({
          code: "custom",
          path: ["claims", i],
          message: "duplicate or incomplete evidence",
        });
      seen.add(key);
    });
  });
export type Report = z.infer<typeof report>;
export function differences(current: string, previous: string) {
  const delta = new Decimal(current).minus(previous);
  return {
    delta: delta.toString(),
    percent: new Decimal(previous).isZero()
      ? null
      : delta.mul(100).div(new Decimal(previous).abs()).toString(),
  };
}
export function changes(next: Report, old?: Report) {
  return next.claims.flatMap((c) => {
    const prior = old?.claims.find(
      (p) => p.topic === c.topic && p.code === c.code,
    );
    const numeric =
      c.value !== undefined &&
      prior?.value !== undefined &&
      prior.unit === c.unit;
    if (prior && (!numeric || new Decimal(c.value!).eq(prior.value!)))
      return [];
    return [
      {
        asset: next.asset,
        at: next.generatedAt,
        topic: c.topic,
        code: c.code,
        previous: prior?.value ?? null,
        current: c.value ?? c.text,
        ...(numeric && differences(c.value!, prior!.value!)),
        source: c.references.map((i) => next.sources[i]),
        explanation: c.text,
        severity:
          c.topic === "warning"
            ? "critical"
            : ["risk", "regulation"].includes(c.topic)
              ? "high"
              : numeric
                ? "medium"
                : c.topic === "news"
                  ? "low"
                  : "informational",
      },
    ];
  });
}
