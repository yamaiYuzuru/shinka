import test from "node:test";
import request from "supertest";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { connect } from "../src/models/db.js";
test("private registration, rotation and revocation", async (t) => {
  process.env.JWT_SECRET = randomUUID();
  const bootstrap = (process.env.BOOTSTRAP_TOKEN = randomUUID());
  const { app } = await import("../src/app.js");
  await connect("mongodb://127.0.0.1:27018/test_" + randomUUID());
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const api = request(app),
    url = "/api/v1/";
  for (const path of ["/", "/health", "/api/v1", "/api/v1/health"]) {
    await api
      .get(path)
      .expect(200, { data: { connected: true } })
      .expect("Cache-Control", "no-store");
  }
  await api.get(url + "portfolios").expect(401);
  const credentials = { email: "test@example.org", password: randomUUID() };
  await api
    .post(url + "auth/register")
    .send(credentials)
    .expect(403);
  const {
    body: { data },
  } = await api
    .post(url + "auth/register")
    .send({ ...credentials, bootstrap })
    .expect(200);
  await api
    .post(url + "auth/refresh")
    .send(data)
    .expect(200);
  await api
    .post(url + "auth/refresh")
    .send(data)
    .expect(401);
  const header = { Authorization: "Bearer " + data.access };
  const asset = (
    await api
      .post(url + "assets")
      .set(header)
      .send({
        name: "Example",
        symbol: "ABC",
        currency: "EUR",
        exchange: "XETR",
      })
      .expect(201)
  ).body.data.id;
  const key = (
    await api
      .post(url + "dot/key")
      .set(header)
      .expect(200)
  ).body.data;
  const submit = (data: unknown) =>
    api
      .post(url + "dot/v1/reports")
      .set("X-Dot-Key", key)
      .send(data as object);
  const evidence = {
    url: "https://example.org/report",
    publishedAt: "2025-01-01T00:00:00Z",
    retrievedAt: "2025-01-02T00:00:00Z",
  };
  const claim = {
    topic: "revenue",
    kind: "fact",
    code: "annual",
    value: "10",
    text: "example",
    references: [0],
    unit: "EUR",
  };
  const report = {
    schemaVersion: "1.0",
    type: "stock",
    asset,
    generatedAt: evidence.retrievedAt,
    summary: "test",
    sources: [evidence],
    claims: [claim],
  };
  await submit({ ...report, claims: [{ ...claim, references: [] }] }).expect(
    400,
  );
  await submit(report).expect(201);
  await submit(report).expect(200);
  await submit({
    ...report,
    generatedAt: "2025-02-01T00:00:00Z",
    claims: [{ ...claim, text: "reworded" }],
  })
    .expect(201)
    .expect((r) => {
      if (r.body.data.changes !== 0) throw Error();
    });
  await submit({
    ...report,
    generatedAt: "2025-03-01T00:00:00Z",
    claims: [{ ...claim, value: "11" }],
  })
    .expect(201)
    .expect((r) => {
      if (r.body.data.changes !== 1) throw Error();
    });
  await api
    .get(url + "portfolios")
    .set("X-Dot-Key", key)
    .expect(401);
  const notices = await api
    .get(url + "notifications")
    .set(header)
    .expect(200);
  if (notices.body.data.length !== 2) throw Error("wrong notice count");
  const p = (
    await api
      .post(url + "portfolios")
      .set(header)
      .send({ name: "Test" })
      .expect(201)
  ).body.data.id;
  const route = url + "portfolios/" + p + "/";
  const deposit = {
    id: "first",
    type: "deposit",
    price: "12.32",
    date: "2025-01-01",
    currency: "EUR",
  };
  for (let i = 0; i < 2; i++)
    await api
      .post(route + "transactions")
      .set(header)
      .send(deposit)
      .expect(200);
  await api
    .get(route + "valuation")
    .set(header)
    .expect(200)
    .expect((r) => {
      if (r.body.data.total !== "12.32") throw Error("ledger");
    });
  const csv = (
    await api
      .get(route + "csv")
      .set(header)
      .expect(200)
  ).text;
  await api
    .post(route + "transactions")
    .set(header)
    .type("text/csv")
    .send(csv)
    .expect(200);
  const { execute } = await import("../src/jobs/scheduler.js");
  const owner = (await api.get(url + "users/me").set(header)).body.data._id;
  await execute(owner, "snapshot");
  await execute(owner, "snapshot");
  await api
    .get(url + "snapshots")
    .set(header)
    .expect(200)
    .expect((r) => {
      if (r.body.data.length !== 1 || r.body.data[0].total !== "12.32")
        throw Error("snapshot");
    });
  await api
    .put(url + "assets/" + asset + "/quote")
    .set(header)
    .send({ value: "15", asOf: "2025-01-03", source: "Example statement" })
    .expect(200);
  await api
    .post(route + "transactions")
    .set(header)
    .send({
      ...deposit,
      id: "buy",
      asset,
      quantity: "0.5",
      type: "buy",
      price: "10",
    })
    .expect(200);
  await api
    .post(route + "transactions")
    .set(header)
    .send({
      ...deposit,
      id: "sell",
      asset,
      quantity: "1",
      type: "sell",
      price: "10",
    })
    .expect(422);
  await api
    .get(route + "valuation")
    .set(header)
    .expect(200)
    .expect((r) => {
      if (
        r.body.data.total !== "14.82" ||
        !r.body.data.sources[asset].quote.source.startsWith("Manual")
      )
        throw Error("manual valuation");
    });
  await api
    .delete(route + "transactions/first")
    .set(header)
    .expect(422);
  await api
    .post(url + "logout")
    .set(header)
    .expect(204);
  await api
    .get(url + "users/me")
    .set(header)
    .expect(401);
});
test("tenant isolation, transaction correction and atomic import", async (t) => {
  process.env.JWT_SECRET ??= randomUUID();
  const { app } = await import("../src/app.js");
  await connect("mongodb://127.0.0.1:27018/test_" + randomUUID());
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const api = request(app),
    url = "/api/v1/";
  const { User } = await import("../src/models/db.js");
  const { default: argon } = await import("argon2");
  async function login(email: string) {
    const password = randomUUID();
    await User.create({ email, password: await argon.hash(password) });
    const result = await api
      .post(url + "auth/login")
      .send({ email, password })
      .expect(200);
    return { Authorization: "Bearer " + result.body.data.access };
  }
  const h = await login("one@example.org"),
    other = await login("two@example.org");
  const p = (
    await api
      .post(url + "portfolios")
      .set(h)
      .send({ name: "Savings" })
      .expect(201)
  ).body.data.id;
  const route = url + "portfolios/" + p + "/transactions";
  await api.get(route).set(other).expect(404);
  const tx = {
    id: "cash",
    price: "12",
    type: "deposit",
    currency: "EUR",
    date: "2025-01-05",
  };
  await api.post(route).set(h).send(tx).expect(200);
  await api.post(route).set(other).send(tx).expect(404);
  await api
    .post(route)
    .set(h)
    .send({ ...tx, price: "1" })
    .expect(409);
  await api
    .put(route + "/cash")
    .set(h)
    .send({ ...tx, price: "13" })
    .expect(200);
  await api
    .post(route)
    .set(h)
    .type("text/csv")
    .send(
      "id,date,type,asset,quantity,price,currency,fx,fee,tax\nfoo,2025-01-06,deposit,,1,1,EUR,,0,0\nbar,2025-01-07,withdrawal,,1,15,EUR,,0,0",
    )
    .expect(422);
  await api
    .get(route)
    .set(h)
    .expect(200)
    .expect((r) => {
      if (r.body.data.length !== 1 || r.body.data[0].price !== "13")
        throw Error("atomicity");
    });
  await api
    .delete(route + "/cash")
    .set(h)
    .expect(200);
  await api.get(url + "openapi.json").expect(200);
  const { sockets, notify } = await import("../src/services/notify.js");
  const { WebSocket } = await import("ws");
  const { once } = await import("node:events");
  const server = app.listen(0, "127.0.0.1");
  sockets(server);
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("listen");
  const ws = new WebSocket("ws://127.0.0.1:" + addr.port + "/api/v1/events", {
    headers: h,
  });
  t.after(() => {
    ws.terminate();
    server.close();
  });
  await once(ws, "open");
  const owner = (await api.get(url + "users/me").set(h)).body.data._id;
  await api
    .put(url + "settings")
    .set(h)
    .send({ quietStart: 0, quietEnd: 0 })
    .expect(200);
  const received = once(ws, "message", { signal: AbortSignal.timeout(3000) });
  await notify(owner, "test", "quote", "medium", "test");
  if (JSON.parse(String((await received)[0])).category !== "quote")
    throw Error("bad notification");
  await notify(owner, "test", "quote", "medium", "test");
  await api
    .get(url + "notifications")
    .set(h)
    .expect(200)
    .expect((r) => {
      if (r.body.data.length !== 1) throw Error("duplicate");
    });
});
