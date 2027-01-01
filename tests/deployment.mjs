// Run only against a fresh, disposable Compose database.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const origin = "http://127.0.0.1:" + (process.env.SHINKA_HOST_PORT || "8080");
const api = origin + "/api/v1";
for (const path of ["/", "/health", "/api/v1", "/api/v1/health"]) {
  const response = await fetch(origin + path);
  assert.equal(response.status, 200, path);
  assert.equal((await response.json()).data.connected, true);
}
const credentials = { email: "deployment@example.org", password: randomUUID() };
async function authenticate(action, body, expected) {
  const response = await fetch(api + "/auth/" + action, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, expected, action);
  return (await response.json()).data;
}
await authenticate("register", { ...credentials, bootstrap: process.env.BOOTSTRAP_TOKEN }, 200);
await authenticate("login", { ...credentials, password: randomUUID() }, 401);
const { access } = await authenticate("login", credentials, 200);
assert.equal((await fetch(api + "/portfolios")).status, 401);
assert.equal((await fetch(api + "/portfolios", {
  headers: { Authorization: "Bearer " + access },
})).status, 200);
console.log("Readiness, registration, login and access control passed.");
