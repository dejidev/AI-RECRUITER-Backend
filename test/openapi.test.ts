import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { z } from "zod";
import { createDocument } from "zod-openapi";
import { app } from "../src/app.js";
import { ERROR_CODES } from "../src/lib/http.js";
import { errorResponses, jsonResponse } from "../src/lib/openapi.js";
import { pageQuery } from "../src/lib/pagination.js";
import { idParams } from "../src/schemas/common.schema.js";
import { openApiDocument } from "../src/routes/docs.routes.js";

// The OpenAPI document, built from the Zod schemas, and the docs page that shows it.
// No database. Whether real responses match the document is checked in errors.test.ts
// and health.test.ts.

const doc = openApiDocument as any;
const server = app.listen(0);
const base = `http://localhost:${(server.address() as AddressInfo).port}`;
after(() => server.close());

test("the document is OpenAPI 3.1 and describes /health", () => {
  assert.equal(doc.openapi, "3.1.0");
  const { responses } = doc.paths["/health"].get;
  const ok = responses["200"];
  assert.deepEqual(ok.content["application/json"].schema.properties.status, { type: "string", const: "ok" });
  assert.deepEqual(ok.headers["X-Request-Id"], { $ref: "#/components/headers/X-Request-Id" });
  assert.deepEqual(responses["500"], { $ref: "#/components/responses/InternalError" });
});

test("the Error schema lists every error code and the four fields", () => {
  const error = doc.components.schemas.Error.properties.error;
  assert.deepEqual(error.properties.code.enum, [...ERROR_CODES]);
  assert.deepEqual(Object.keys(error.properties), ["code", "message", "details", "requestId"]);
  assert.deepEqual(error.required, ["code", "message", "requestId"], "details is optional");
  const response = doc.components.responses.InternalError;
  assert.deepEqual(response.content["application/json"].schema, { $ref: "#/components/schemas/Error" });
});

test("ids, paging and shared error responses describe themselves for future routes", () => {
  // A route as a feature will write it, to check the shared pieces render well.
  const sample = createDocument({
    openapi: "3.1.0",
    info: { title: "sample", version: "1" },
    paths: {
      "/v1/things/{id}/items": {
        get: {
          requestParams: { path: idParams, query: pageQuery },
          responses: {
            200: jsonResponse("Items", z.object({ data: z.array(z.string()) })),
            400: errorResponses.validationFailed,
            404: errorResponses.notFound,
          },
        },
      },
    },
  }) as any;
  const operation = sample.paths["/v1/things/{id}/items"].get;
  const params = Object.fromEntries(operation.parameters.map((p: any) => [`${p.in}:${p.name}`, p]));

  assert.deepEqual(Object.keys(params), ["path:id", "query:limit", "query:cursor"]);
  assert.equal(params["path:id"].required, true);
  assert.equal(params["path:id"].schema.format, "uuid");
  assert.match(params["path:id"].description, /UUIDv7/);
  assert.equal(params["query:limit"].schema.default, 20);
  assert.equal(params["query:limit"].schema.maximum, 100);
  assert.match(params["query:cursor"].description, /nextCursor/);
  assert.notEqual(params["query:cursor"].required, true, "optional");
  assert.notEqual(params["query:limit"].required, true, "optional, because it has a default");

  assert.deepEqual(operation.responses["404"], { $ref: "#/components/responses/NotFound" });
  assert.ok(sample.components.responses.ValidationFailed);
});

test("GET /v1/openapi.json serves the document", async () => {
  const res = await fetch(`${base}/v1/openapi.json`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
  assert.deepEqual(await res.json(), JSON.parse(JSON.stringify(openApiDocument)));
});

test("the docs page loads at /v1/docs/, with only its own files", async () => {
  const redirect = await fetch(`${base}/v1/docs?url=https://example.com/x.json`, { redirect: "manual" });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get("location"), "docs/", "fixed target, nothing echoed back");

  const page = await fetch(`${base}/v1/docs/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'self';/, "strict policy kept");
  const html = await page.text();
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)[^>]*>/, "no inline scripts");
  assert.doesNotMatch(html, /(src|href)=["']?(https?:)?\/\//, "nothing loaded from other sites");

  const files = [...html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map((m) => m[1]);
  assert.ok(files.includes("swagger-ui-bundle.js") && files.includes("swagger-ui.css"), files.join());
  for (const file of files) {
    const res = await fetch(`${base}/v1/docs/${file}`);
    assert.equal(res.status, 200, file);
    await res.arrayBuffer();
  }

  const init = await (await fetch(`${base}/v1/docs/swagger-ui-init.js`)).text();
  assert.match(init, /"swaggerUrl": "\.\.\/openapi\.json"/, "reads our document");
  assert.match(init, /"validatorUrl": null/, "doesn't send it to swagger.io");
});

test("Swagger UI's demo page and other files are not served", async () => {
  for (const file of ["index.html", "swagger-initializer.js", "oauth2-redirect.html", "package.json"]) {
    const res = await fetch(`${base}/v1/docs/${file}`);
    assert.equal(res.status, 404, file);
    const body = (await res.json()) as { error: { code: string } };
    assert.equal(body.error.code, "NOT_FOUND");
  }
});
