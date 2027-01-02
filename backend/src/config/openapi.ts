import { preferences } from "../schemas/preferences.js";
import { observation } from "../routes/manual.js";
import { z } from "zod";
import { marketNews, marketNewsQuery } from "../schemas/marketNews.js";
import { report } from "../schemas/research.js";
import { entry, asset, currency } from "../services/ledger.js";
import { scenario } from "../services/scenario.js";
import { settings } from "../services/notify.js";
import { datasets } from "../providers/market.js";
const paths: Record<string, Record<string, unknown>> = {};
function add(path: string, methods: string, schema?: z.ZodType) {
  const parameters = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
    name,
    in: "path",
    required: true,
    schema: {
      type: "string",
      ...(name === "dataset" && { enum: datasets.options }),
    },
  }));
  for (const method of methods.split(" ")) {
    const body = ["post", "put"].includes(method) && schema;
    const list =
      method === "get" &&
      [
        "/assets",
        "/portfolios",
        "/alerts",
        "/watchlists",
        "/notes",
        "/jobs",
        "/notifications",
        "/news",
        "/changes",
        "/research",
        "/snapshots",
      ].includes(path);
    const security = path.startsWith("/dot/v1/")
      ? [{ dot: [] }]
      : path.startsWith("/auth/") || path === "/health"
        ? []
        : [{ bearer: [] }];
    const op = {
      security,
      parameters: [
        ...parameters,
        ...(path === "/fx/{from}/{to}" && method === "get"
          ? [
              {
                in: "query",
                name: "date",
                schema: { type: "string", format: "date" },
              },
            ]
          : []),
        ...(list
          ? ["page", "limit", "q", "sort", "asset"].map((name) => ({
              name,
              in: "query",
              schema: { type: "string" },
            }))
          : []),
      ],
      ...(body && {
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: z.toJSONSchema(body, { io: "input" }),
            },
          },
        },
      }),
      responses: {
        "2XX": {
          description:
            "Success. JSON responses use a data envelope unless returning CSV or no content.",
        },
        default: { description: "Error with error code and optional fields" },
      },
    };
    (paths[path] ??= {})[method] = op;
  }
}
const login = z.object({
  email: z.email(),
  password: z.string().min(12).max(128),
});
add("/auth/register", "post", login.extend({ bootstrap: z.string().min(32) }));
add("/auth/login", "post", login);
add("/auth/refresh", "post", z.object({ refresh: z.string() }));
add(
  "/users/password",
  "post",
  z.object({ password: z.string(), replacement: z.string().min(12) }),
);
add("/device", "put", z.object({ token: z.string().nullable() }));
add("/settings", "put", settings);
add("/logout", "post");
add("/dot/key", "post delete");
add("/dot/v1/reports", "post", report);
add("/dot/v1/market-news", "post", marketNews);
add("/market-news", "get");
const newsAcknowledgement = z.toJSONSchema(
  z.object({ data: z.object({ id: z.string(), duplicate: z.boolean() }) }),
);
const newsPayload = z.toJSONSchema(marketNews);
const response = (description: string, schema?: object) => ({
  description,
  ...(schema && { content: { "application/json": { schema } } }),
});
paths["/dot/v1/market-news"].post = {
  ...(paths["/dot/v1/market-news"].post as object),
  responses: {
    201: response("Created", newsAcknowledgement),
    200: response("Duplicate", newsAcknowledgement),
    400: response("Invalid payload"),
    401: response("Missing, invalid or revoked Dot key"),
    409: response("Conflicting event content"),
  },
};
const query = z.toJSONSchema(marketNewsQuery, { io: "input" });
paths["/market-news"].get = {
  ...(paths["/market-news"].get as object),
  parameters: Object.entries(query.properties ?? {}).map(([name, schema]) => ({
    name,
    in: "query",
    schema,
  })),
  responses: {
    200: response("Account-scoped news page", {
      type: "object",
      required: ["data", "page", "limit"],
      properties: {
        data: {
          type: "array",
          items: {
            ...newsPayload,
            required: [
              ...(newsPayload.required ?? []),
              "id",
              "createdAt",
              "verification",
              "stale",
            ],
            properties: {
              ...newsPayload.properties,
              id: { type: "string" },
              createdAt: { type: "string", format: "date-time" },
              verification: { const: "agent-supplied" },
              stale: { type: "boolean" },
            },
          },
        },
        page: { type: "integer" },
        limit: { type: "integer" },
      },
    }),
    400: response("Invalid query"),
    401: response("Missing or invalid session"),
  },
};
add("/research/{asset}/request", "post");
add("/notifications/{id}", "put");
add("/simulate", "post", scenario);
add("/assets", "get post", asset);
add(
  "/portfolios",
  "get post",
  z.object({ name: z.string(), base: currency.optional() }),
);
add("/portfolios/{id}/transactions", "get post", entry);
add(
  "/portfolios/{id}/transactions/{entry}",
  "put delete",
  entry.omit({ id: true }),
);
for (const [name, schema] of Object.entries(preferences)) {
  add("/" + name, "get post", schema);
  add("/" + name + "/{id}", "put delete", schema);
}
for (const path of [
  "health",
  "users/me",
  "assets/{id}/{dataset}",
  "performance/{id}",
  "fx/{from}/{to}",
  "snapshots",
  "research",
  "dot/v1/tasks",
  "notifications",
  "jobs",
  "news",
  "changes",
  "providers",
])
  add("/" + path, "get");
for (const view of [
  "csv",
  "valuation",
  "holdings",
  "cash",
  "dividends",
  "interest",
])
  add("/portfolios/{id}/" + view, "get");
add("/assets/{id}/quote", "get put", observation);
add("/fx/{from}/{to}", "put", observation);
add("/calendar", "get");
export const spec = {
  openapi: "3.1.0",
  info: { title: "Shinka", version: "1.0.0" },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: {
      bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      dot: { type: "apiKey", in: "header", name: "X-Dot-Key" },
    },
  },
  paths,
};
