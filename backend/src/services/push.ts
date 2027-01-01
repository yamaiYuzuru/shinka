import { request } from "undici";
import { readFile } from "node:fs/promises";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { Session } from "../models/db.js";
const tokenUrl = "https://oauth2.googleapis.com/token";
const credentials = z.object({
  project_id: z.string().regex(/^[a-z0-9-]+$/),
  client_email: z.email(),
  private_key: z.string(),
});
export async function push(
  owner: string,
  category: string,
  level: string,
  asset: string,
  reference: string,
) {
  if (!process.env.FCM_SERVICE_ACCOUNT) return;
  const sessions = await Session.find({
    owner,
    expires: { $gt: new Date() },
    device: { $exists: true },
  });
  if (!sessions.length) return;
  const config = credentials.parse(
    JSON.parse(await readFile(process.env.FCM_SERVICE_ACCOUNT, "utf8")),
  );
  const assertion = jwt.sign(
    { scope: "https://www.googleapis.com/auth/firebase.messaging" },
    config.private_key,
    {
      algorithm: "RS256",
      issuer: config.client_email,
      audience: tokenUrl,
      expiresIn: "10m",
    },
  );
  const result = await request(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(8000),
  });
  const auth = z
    .object({ access_token: z.string() })
    .parse(await result.body.json());
  for (const token of new Set(sessions.map((s) => s.device))) {
    const response = await request(
      "https://fcm.googleapis.com/v1/projects/" +
        config.project_id +
        "/messages:send",
      {
        method: "POST",
        headers: {
          authorization: "Bearer " + auth.access_token,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: "Shinka", body: category + " · " + level },
            data: { category, asset, reference },
          },
        }),
        signal: AbortSignal.timeout(8000),
      },
    );
    await response.body.dump();
    if (response.statusCode !== 200) throw Error("delivery");
  }
}
