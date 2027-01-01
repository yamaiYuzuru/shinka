import { Router } from "express";
import { z } from "zod";
import jwt from "jsonwebtoken";
import argon from "argon2";
import { randomBytes, createHash } from "node:crypto";
import { User, Session } from "../models/db.js";
import { rateLimit } from "express-rate-limit";
export const token = () => randomBytes(32).toString("hex");
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
import { fail } from "../utils/error.js";
export { fail };
const secret = z.string().min(32).parse(process.env.JWT_SECRET);
const credentials = z.strictObject({
  email: z.email().toLowerCase(),
  password: z.string().min(12).max(128),
  bootstrap: z.string().optional(),
});
export const auth = Router();
auth.use(
  "/auth",
  rateLimit({ limit: 15, windowMs: 60000, message: { error: "rate_limit" } }),
);
auth.post("/auth/:operation", async (req, res) => {
  const action = req.params.operation;
  const refresh = token(),
    expires = new Date(Date.now() + 30 * 86400000);
  let session;
  if (action === "refresh") {
    const old = z.string().length(64).parse(req.body?.refresh);
    session = await Session.findOneAndUpdate(
      { refresh: digest(old), expires: { $gt: new Date() } },
      { refresh: digest(refresh), expires },
      { returnDocument: "after" },
    );
  } else {
    const { email, password, bootstrap } = credentials.parse(req.body);
    if (action === "register") {
      if (
        !bootstrap ||
        bootstrap.length < 32 ||
        bootstrap !== process.env.BOOTSTRAP_TOKEN
      )
        fail(403, "private");
      await User.create({
        email,
        password: await argon.hash(password, { type: argon.argon2id }),
        admin: true,
      });
    } else if (action !== "login") fail(404, "unknown");
    const user = await User.findOne({ email });
    if (user && (await argon.verify(user.password, password)))
      session = await Session.create({
        owner: user.id,
        refresh: digest(refresh),
        expires,
      });
  }
  if (!session) fail(401, "credentials");
  res.json({
    data: {
      access: jwt.sign({ sid: session.id }, secret, { expiresIn: "15m" }),
      refresh,
    },
  });
});
export async function identity(access: string) {
  try {
    const payload = jwt.verify(access, secret, {
      algorithms: ["HS256"],
    }) as jwt.JwtPayload;
    const session = await Session.findOne({
      _id: payload.sid,
      expires: { $gt: new Date() },
    });
    if (session)
      return { owner: session.owner!, sid: session.id, exp: payload.exp! };
  } catch {}
  return fail(401, "unauthorized");
}
auth.use(async (req, res, next) => {
  Object.assign(
    res.locals,
    await identity(req.headers.authorization?.replace(/^Bearer /, "") ?? ""),
  );
  next();
});
auth.post("/logout", async (_, res) => {
  await Session.deleteOne({ _id: res.locals.sid });
  res.sendStatus(204);
});
auth.get("/users/me", async (_, res) => {
  res.json({
    data: await User.findById(res.locals.owner, "email settings admin"),
  });
});
auth.put("/device", async (req, res) => {
  const device = z.string().min(20).max(4096).nullable().parse(req.body?.token);
  await Session.updateOne(
    { _id: res.locals.sid },
    device ? { $set: { device } } : { $unset: { device: 1 } },
  );
  res.json({ data: { enabled: !!device } });
});
auth.post("/users/password", async (req, res) => {
  const { password, replacement } = z
    .strictObject({
      password: z.string().max(128),
      replacement: z.string().min(12).max(128),
    })
    .parse(req.body);
  const user = await User.findById(res.locals.owner);
  if (!user || !(await argon.verify(user.password, password)))
    fail(401, "credentials");
  user.password = await argon.hash(replacement, { type: argon.argon2id });
  await user.save();
  await Session.deleteMany({ owner: res.locals.owner });
  res.sendStatus(204);
});
