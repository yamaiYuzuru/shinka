import { push } from "./push.js";
import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "node:http";
import { identity, digest } from "../middleware/auth.js";
import { RecordModel as Store, User, Session } from "../models/db.js";
import { request } from "undici";
import { z } from "zod";
export const severity = [
  "informational",
  "low",
  "medium",
  "high",
  "critical",
] as const;
export const settings = z.strictObject({
  minimum: z.enum(severity).default("informational"),
  quietStart: z.int().min(0).max(23).default(22),
  quietEnd: z.int().min(0).max(23).default(7),
  cooldown: z.int().min(0).max(10080).default(60),
  newsCategories: z.array(z.string().trim().min(1).max(64)).max(30).default([]),
  external: z.boolean().default(false),
  summary: z.enum(["off", "daily", "weekly"]).default("off"),
});
const clients = new Map<WebSocket, Awaited<ReturnType<typeof identity>>>();
export function sockets(server: Server) {
  const wss = new WebSocketServer({
    server,
    path: "/api/v1/events",
    maxPayload: 512,
  });
  wss.on("connection", async (ws, req) => {
    ws.on("error", () => ws.close());
    ws.once("close", () => clients.delete(ws));
    try {
      const user = await identity(
        req.headers.authorization?.replace(/^Bearer /, "") || "",
      );
      if (ws.readyState !== WebSocket.OPEN) return;
      clients.set(ws, user);
      const timer = setTimeout(
        () => ws.close(),
        Math.max(1, user.exp * 1000 - Date.now()),
      );
      ws.once("close", () => clearTimeout(timer));
    } catch {
      ws.close(1008);
    }
  });
}
export function quiet(start: number, end: number, date = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat("de-DE", {
      timeZone: "Europe/Berlin",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(date),
  );
  return start > end
    ? hour >= start || hour < end
    : hour >= start && hour < end;
}
export async function notify(
  owner: string,
  asset: string,
  category: string,
  level: string,
  reference: string,
) {
  const prefs = settings.parse((await User.findById(owner))?.settings ?? {});
  if (severity.indexOf(prefs.minimum) > severity.findIndex((s) => s === level))
    return;
  const filter = {
    owner,
    kind: "notifications",
    key: digest(asset + category + reference),
  };
  const data = { asset, category, level, reference, read: false };
  const result = await Store.updateOne(
    filter,
    { $setOnInsert: { data, createdAt: new Date(), updatedAt: new Date() } },
    { upsert: true, timestamps: false },
  );
  if (!result.upsertedCount) return;
  if (
    quiet(prefs.quietStart, prefs.quietEnd) ||
    (await Store.exists({
      owner,
      kind: "notifications",
      "data.asset": asset,
      "data.category": category,
      "data.sent": { $gt: new Date(Date.now() - prefs.cooldown * 60000) },
    }))
  )
    return;
  for (const [ws, user] of clients)
    if (
      user.owner === owner &&
      ws.readyState === WebSocket.OPEN &&
      (await Session.exists({ _id: user.sid }))
    )
      ws.send(JSON.stringify(data));
  await Store.updateOne(filter, { $set: { "data.sent": new Date() } });
  try {
    await push(owner, category, level, asset, reference);
  } catch {
    await Store.updateOne(filter, { $set: { "data.pushError": true } });
  }
  if (!prefs.external) return;
  for (const endpoint of [process.env.NTFY_URL, process.env.DISCORD_WEBHOOK]) {
    if (!endpoint || !endpoint.startsWith("https://")) continue;
    const message = "Shinka · " + category + " · " + level;
    const discord = endpoint === process.env.DISCORD_WEBHOOK;
    try {
      const response = await request(endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(6000),
        headers: discord
          ? { "content-type": "application/json" }
          : process.env.NTFY_TOKEN
            ? { authorization: "Bearer " + process.env.NTFY_TOKEN }
            : {},
        body: discord ? JSON.stringify({ content: message }) : message,
      });
      await response.body.dump();
      if (response.statusCode >= 300) throw Error();
    } catch {
      await Store.updateOne(filter, { $set: { "data.deliveryError": true } });
    }
  }
}
