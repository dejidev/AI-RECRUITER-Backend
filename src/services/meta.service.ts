import { db } from "../lib/db.js";

/*
 * The lists that job forms and search filters use. A migration fills them, so every database
 * has the same rows and ids; staff edit them from milestone 36.
 */

/** The category for jobs that fit no other; listed last. */
export const OTHER_CATEGORY = "other";

// Sorted here rather than in SQL, so the order is the same whatever the database's collation:
// ignoring case and accents, with numbers in order.
const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const byName = (a: { name: string }, b: { name: string }) => collator.compare(a.name, b.name);

export async function listCategories() {
  const rows = (await db.category.findMany({ select: { id: true, name: true } })).sort(byName);
  const last = (row: { id: string }) => (row.id === OTHER_CATEGORY ? 1 : 0);
  return { data: rows.sort((a, b) => last(a) - last(b)) };
}

/** Every state with its cities. Two levels only: a city's parent is always a state. */
export async function listLocations() {
  const states = await db.location.findMany({
    where: { parentId: null },
    select: { id: true, countryCode: true, name: true, cities: { select: { id: true, name: true } } },
  });
  return { data: states.sort(byName).map((state) => ({ ...state, cities: state.cities.sort(byName) })) };
}

export async function listSkills() {
  return { data: (await db.skill.findMany({ select: { name: true } })).sort(byName) };
}
