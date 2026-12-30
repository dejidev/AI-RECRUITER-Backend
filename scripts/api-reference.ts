/*
 * Writes docs/frontend/api-reference.md from the OpenAPI document, so the frontend guide's
 * endpoint list always matches the code. Run after adding or changing endpoints:
 *
 *   npm run docs:api
 *
 * It loads the app's routes to build the document, so it needs the settings in .env, but it
 * doesn't connect to the database.
 */
import { writeFileSync } from "node:fs";
import { openApiDocument } from "../src/routes/docs.routes.js";

type Schema = Record<string, any>;

const doc = openApiDocument as any;
const schemas: Record<string, Schema> = doc.components?.schemas ?? {};
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

const anchor = (name: string) => `schema-${name.toLowerCase()}`;
const refName = (ref: string) => ref.split("/").at(-1)!;
const cell = (text: unknown) => String(text ?? "").replace(/\|/g, "\\|").replace(/\n+/g, " ");

/** A short type for a table cell: `string | null`, `"a" \| "b"`, `[Member](#schema-member)[]`. */
function typeOf(s: Schema | undefined): string {
  if (!s) return "any";
  if (s.$ref) return `[${refName(s.$ref)}](#${anchor(refName(s.$ref))})`;
  const variants = s.anyOf ?? s.oneOf;
  if (variants) return variants.map(typeOf).join(" \\| ");
  if (s.enum) return s.enum.map((v: unknown) => `\`${JSON.stringify(v)}\``).join(" \\| ");
  if (s.const !== undefined) return `\`${JSON.stringify(s.const)}\``;
  const types: string[] = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  return (
    types
      .map((t) => {
        if (t === "array") return `${typeOf(s.items)}[]`;
        if (t === "string" && s.format && !["password"].includes(s.format)) return `string (${s.format === "uuid" ? "id" : s.format})`;
        return t;
      })
      .join(" \\| ") || "any"
  );
}

/** Limits worth knowing when building a form, unless the description already gives them. */
function limits(s: Schema, description = ""): string {
  const parts: string[] = [];
  if (/characters/.test(description)) {
    // The description says the length.
  } else if (s.minLength !== undefined && s.maxLength !== undefined) parts.push(`${s.minLength}–${s.maxLength} characters`);
  else if (s.maxLength !== undefined) parts.push(`up to ${s.maxLength} characters`);
  else if (s.minLength !== undefined && s.minLength > 1) parts.push(`at least ${s.minLength} characters`);
  // Zod gives every integer the safe-integer range, which says nothing.
  if (s.minimum !== undefined && s.maximum !== undefined && s.maximum < Number.MAX_SAFE_INTEGER) parts.push(`${s.minimum}–${s.maximum}`);
  if (s.minItems !== undefined || s.maxItems !== undefined) parts.push(`${s.minItems ?? 0}–${s.maxItems ?? "∞"} items`);
  if (s.default !== undefined) parts.push(`default \`${JSON.stringify(s.default)}\``);
  return parts.join("; ");
}

/** Rows for an object's fields, going into inline objects (but not named schemas, which are linked). */
function fieldRows(s: Schema, prefix = "", depth = 0): string[] {
  const object = s.$ref ? undefined : s;
  if (!object?.properties) return [];
  const required = new Set<string>(object.required ?? []);
  const rows: string[] = [];
  for (const [name, raw] of Object.entries<Schema>(object.properties)) {
    const field = raw;
    const nonNull = (field.anyOf ?? []).filter((v: Schema) => v.type !== "null");
    const inner = nonNull.length === 1 ? nonNull[0] : field;
    const text = field.description ?? inner.description ?? "";
    const desc = [text, limits(inner, text)].filter(Boolean).join(" ");
    rows.push(`| \`${prefix}${name}\` | ${typeOf(field)} | ${required.has(name) ? "yes" : "no"} | ${cell(desc)} |`);
    if (depth < 3) {
      if (inner.type === "object" && inner.properties) rows.push(...fieldRows(inner, `${prefix}${name}.`, depth + 1));
      if (inner.type === "array" && inner.items?.type === "object") rows.push(...fieldRows(inner.items, `${prefix}${name}[].`, depth + 1));
    }
  }
  return rows;
}

/** A schema as markdown: a field table, a link to a named schema, or each variant of a union. */
function renderSchema(s: Schema | undefined): string {
  if (!s) return "";
  if (s.$ref) return `${typeOf(s)}\n`;
  const variants = s.oneOf ?? s.anyOf;
  if (variants) {
    return variants
      .map((v: Schema, i: number) => `One of, option ${i + 1}:\n\n${renderSchema(v)}`)
      .join("\n");
  }
  if (s.type === "array") return `An array of ${typeOf(s.items)}.\n`;
  const rows = fieldRows(s);
  if (!rows.length) return `${typeOf(s)}\n`;
  return ["| Field | Type | Required | Notes |", "| --- | --- | --- | --- |", ...rows].join("\n") + "\n";
}

function renderParameters(params: Schema[], where: "path" | "query"): string {
  const list = params.filter((p) => p.in === where);
  if (!list.length) return "";
  const rows = list.map(
    (p) =>
      `| \`${p.name}\` | ${typeOf(p.schema)} | ${p.required ? "yes" : "no"} | ${cell([p.description, limits(p.schema ?? {}, p.description)].filter(Boolean).join(" "))} |`,
  );
  return [`**${where === "path" ? "Path" : "Query"} parameters**`, "", "| Name | Type | Required | Notes |", "| --- | --- | --- | --- |", ...rows, ""].join("\n");
}

/** Who can call it: public, signed in (the access token), or with the refresh cookie. */
function access(op: Schema): string {
  const schemes = (op.security ?? []).flatMap((s: Schema) => Object.keys(s));
  if (schemes.includes("refreshCookie")) return "uses the refresh token cookie (send with `credentials: \"include\"`)";
  if (schemes.includes("bearerAuth")) return "needs `Authorization: Bearer <access token>`";
  return "public";
}

function renderOperation(method: string, path: string, op: Schema): string {
  const out: string[] = [`### \`${method.toUpperCase()} ${path}\``, "", `**${op.summary}** · ${access(op)}`, ""];
  if (op.description) out.push(op.description, "");
  const params: Schema[] = op.parameters ?? [];
  for (const where of ["path", "query"] as const) {
    const text = renderParameters(params, where);
    if (text) out.push(text);
  }
  const body = op.requestBody;
  if (body) {
    for (const [type, media] of Object.entries<Schema>(body.content ?? {})) {
      out.push(`**Body** (\`${type}\`${body.required ? "" : ", optional"})`, "", renderSchema(media.schema));
    }
  }
  out.push("**Responses**", "");
  for (const [status, raw] of Object.entries<Schema>(op.responses ?? {})) {
    const res = raw.$ref ? doc.components.responses[refName(raw.$ref)] : raw;
    const json = res.content?.["application/json"]?.schema;
    const isError = Number(status) >= 400;
    const shape = json && !isError ? ` Returns ${json.$ref ? typeOf(json) : "the fields below"}.` : "";
    out.push(`- \`${status}\`: ${cell(res.description)}${shape}`);
    if (json && !isError && !json.$ref) out.push("", renderSchema(json));
  }
  out.push("");
  return out.join("\n");
}

const lines: string[] = [
  "# API reference",
  "",
  "<!-- Generated by `npm run docs:api` from the OpenAPI document. Don't edit by hand: change the route's docs in `src/routes/` and run it again. -->",
  "",
  "Every endpoint, grouped as in the live docs at `/v1/docs/`. Errors all have the shape in [conventions](03-api-conventions.md#errors); the notes beside each error status say when it happens. Types: `string (id)` is a UUIDv7, `string (date-time)` an ISO 8601 time in UTC.",
  "",
];

// Group by tag, in the order the document declares its tags.
const tagOrder: string[] = (doc.tags ?? []).map((t: Schema) => t.name);
const byTag = new Map<string, string[]>();
for (const [path, item] of Object.entries<Schema>(doc.paths ?? {})) {
  for (const method of METHODS) {
    const op = item[method];
    if (!op) continue;
    const tag = op.tags?.[0] ?? "Other";
    if (!byTag.has(tag)) byTag.set(tag, []);
    byTag.get(tag)!.push(renderOperation(method, path, op));
  }
}
const tags = [...byTag.keys()].sort((a, b) => (tagOrder.indexOf(a) + 1 || 99) - (tagOrder.indexOf(b) + 1 || 99));

lines.push("## Contents", "");
for (const tag of tags) lines.push(`- [${tag}](#${tag.toLowerCase().replace(/\s+/g, "-")})`);
lines.push("- [Schemas](#schemas)", "");
for (const tag of tags) {
  const description = (doc.tags ?? []).find((t: Schema) => t.name === tag)?.description;
  lines.push(`## ${tag}`, "", ...(description ? [description, ""] : []), ...byTag.get(tag)!);
}

lines.push("## Schemas", "", "The named shapes the endpoints above link to.", "");
for (const name of Object.keys(schemas).sort()) {
  const s = schemas[name]!;
  lines.push(`<a id="${anchor(name)}"></a>`, "", `### ${name}`, "", ...(s.description ? [s.description, ""] : []), renderSchema(s), "");
}

const target = new URL("../docs/frontend/api-reference.md", import.meta.url);
writeFileSync(target, lines.join("\n").replace(/\n{3,}/g, "\n\n"));
console.log(`Wrote docs/frontend/api-reference.md: ${tags.length} groups, ${Object.keys(schemas).length} schemas.`);
