import { RecordModel as Store } from "../models/db.js";
import { fail } from "../middleware/auth.js";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { Router } from "express";
export async function find(owner: string, kind: string, key: unknown) {
  return (
    (await Store.findOne({ owner, kind, key: z.uuid().parse(key) })) ??
    fail(404, "missing")
  );
}
export function collection(
  router: Router,
  kind: string,
  schema?: z.ZodType,
  editable = false,
) {
  const path = "/" + kind;
  router.get(path, async (req, res) => {
    const { page, limit, sort, asset, q } = z
      .object({
        page: z.coerce.number().int().min(1).max(10000).default(1),
        limit: z.coerce.number().int().min(1).max(200).default(100),
        sort: z.enum(["asc", "desc"]).default("desc"),
        asset: z.uuid().optional(),
        q: z.string().max(80).optional(),
      })
      .parse(req.query);
    const pattern = q?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const data = await Store.find({
      owner: res.locals.owner,
      kind,
      ...(asset && { "data.asset": asset }),
      ...(pattern && {
        $or: ["name", "symbol", "isin", "wkn", "summary"].map((field) => ({
          ["data." + field]: new RegExp(pattern, "i"),
        })),
      }),
    })
      .sort({ _id: sort === "asc" ? 1 : -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    res.json({
      data: data.map((d) => ({ ...d.data, id: d.key, createdAt: d.createdAt })),
      page,
      limit,
    });
  });
  if (!schema) return;
  router.post(path, async (req, res) => {
    const data = schema.parse(req.body),
      key = randomUUID();
    await Store.create({ owner: res.locals.owner, kind, data, key });
    res.status(201).json({ data: { ...(data as object), id: key } });
  });
  if (editable) {
    router.put(path + "/:id", async (req, res) => {
      const doc = await find(res.locals.owner, kind, req.params.id);
      doc.data = schema.parse(req.body);
      await doc.save();
      res.json({ data: doc.data });
    });
    router.delete(path + "/:id", async (req, res) => {
      const doc = await find(res.locals.owner, kind, req.params.id);
      await doc.deleteOne();
      res.sendStatus(204);
    });
  }
}
