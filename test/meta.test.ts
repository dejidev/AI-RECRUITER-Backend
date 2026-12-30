import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/lib/db.js";
import { categoryListBody, locationListBody, skillListBody } from "../src/schemas/meta.schema.js";
import { call, startApi } from "./api.js";

// The lists job forms and search filters use: filled by a migration, public, cacheable.

const api = startApi();

after(async () => {
  await api.close();
  await db.$disconnect();
});

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const isSorted = (names: string[]) => names.every((name, i) => i === 0 || collator.compare(names[i - 1]!, name) <= 0);
const lower = (names: string[]) => new Set(names.map((n) => n.toLowerCase()));

test("categories, locations and skills are public lists, sorted, and cacheable for an hour", async () => {
  const categories = await call(api.base, "/v1/meta/categories");
  assert.equal(categories.status, 200);
  assert.equal(categories.headers.get("cache-control"), "public, max-age=3600");
  const etag = categories.headers.get("etag");
  assert.ok(etag, "has an ETag");
  const { data: cats } = categoryListBody.parse(categories.body);
  assert.ok(cats.length >= 30);
  for (const id of ["domestic-work", "skilled-trades", "driving-transport", "software-development"]) {
    assert.ok(cats.some((c) => c.id === id), `has ${id}`);
  }
  assert.deepEqual(cats.at(-1), { id: "other", name: "Other" }, "Other comes last");
  assert.ok(isSorted(cats.slice(0, -1).map((c) => c.name)), "the rest by name");

  // As a browser revalidates. Setting Cache-Control stops fetch adding `no-cache`, which it does to
  // hand-made conditional requests, and which would make the server send everything again.
  const again = await fetch(`${api.base}/v1/meta/categories`, {
    headers: { "If-None-Match": etag, "Cache-Control": "max-age=0" },
  });
  assert.equal(again.status, 304, "unchanged since the ETag");

  const locations = await call(api.base, "/v1/meta/locations");
  assert.equal(locations.status, 200);
  assert.equal(locations.headers.get("cache-control"), "public, max-age=3600");
  const { data: states } = locationListBody.parse(locations.body);
  assert.equal(states.length, 37, "36 states and the FCT");
  assert.ok(isSorted(states.map((s) => s.name)));
  for (const state of states) {
    assert.match(state.id, /^NG-[A-Z]{2}$/);
    assert.equal(state.countryCode, "NG");
    assert.ok(state.cities.length >= 3, `${state.name} has its main towns`);
    assert.ok(isSorted(state.cities.map((c) => c.name)), `${state.name}'s cities by name`);
    for (const city of state.cities) assert.match(city.id, new RegExp(`^${state.id}-[a-z0-9]+(-[a-z0-9]+)*$`));
  }
  const lagos = states.find((s) => s.id === "NG-LA");
  assert.ok(lagos);
  assert.equal(lagos.name, "Lagos");
  assert.ok(lagos.cities.some((c) => c.id === "NG-LA-victoria-island" && c.name === "Victoria Island"));
  assert.equal(states.find((s) => s.id === "NG-FC")?.name, "Abuja (FCT)");

  const skills = await call(api.base, "/v1/meta/skills");
  assert.equal(skills.status, 200);
  const { data: names } = skillListBody.parse(skills.body);
  assert.ok(names.length >= 100);
  assert.ok(isSorted(names.map((s) => s.name)));
  assert.equal(lower(names.map((s) => s.name)).size, names.length, "no two differ only in case");
  for (const name of ["Microsoft Excel", "Welding", "Childcare", "Hairdressing", "React"]) {
    assert.ok(names.some((s) => s.name === name), `suggests ${name}`);
  }
});

test("the database keeps the lists' rules: id formats, two levels, names unique in any case", async () => {
  // Each insert is refused, so nothing is left to clean up.
  await assert.rejects(db.category.create({ data: { id: "Not A Slug", name: "Something new" } }), "category ids are slugs");
  await assert.rejects(db.category.create({ data: { id: "domestic-work-2", name: "DOMESTIC WORK" } }), "names unique in any case");
  await assert.rejects(db.skill.create({ data: { name: "microsoft excel" } }), "skills unique in any case");
  await assert.rejects(db.skill.create({ data: { name: " Padded " } }), "skill names are trimmed");

  const city = { countryCode: "NG", parentId: "NG-LA" };
  await assert.rejects(db.location.create({ data: { ...city, id: "NG-LA-ikeja-2", name: "IKEJA" } }), "city names unique in a state");
  await assert.rejects(db.location.create({ data: { ...city, id: "NG-OY-somewhere", name: "Somewhere" } }), "a city's id starts with its state's");
  await assert.rejects(db.location.create({ data: { ...city, id: "NG-LA-Bad Slug", name: "Bad slug" } }), "a city's id ends with a slug");
  await assert.rejects(
    db.location.create({ data: { countryCode: "NG", parentId: "NG-LA-ikeja", id: "NG-LA-ikeja-north", name: "Ikeja North" } }),
    "a city's parent is a state, never another city",
  );
  await assert.rejects(db.location.create({ data: { countryCode: "GH", id: "NG-XX", name: "Elsewhere" } }), "a state is in its country");
  await assert.rejects(db.location.create({ data: { countryCode: "NG", id: "NG-XX", name: "lagos" } }), "state names unique in a country");
  await assert.rejects(db.location.delete({ where: { id: "NG-LA" } }), "a state with cities can't be deleted");
});
