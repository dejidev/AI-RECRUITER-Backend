import { z } from "zod";
import { id } from "../schemas/common.schema.js";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/**
 * The query string of every list endpoint: ?limit=20&cursor=<id>. The cursor is the
 * `nextCursor` from the previous page; leave it out for the first page.
 */
export const pageQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
    .meta({ description: `How many items to return, from 1 to ${MAX_PAGE_SIZE}.` }),
  cursor: id.optional().meta({
    description: "The `nextCursor` from the previous page. Leave it out for the first page.",
  }),
});
export type PageQuery = z.infer<typeof pageQuery>;

/**
 * Prisma arguments for one page, newest first. Pass the list's own filters as `where`:
 *
 *   const rows = await db.job.findMany(pageArgs(query, { accountId }));
 *   res.json(toPage(rows, query));
 *
 * UUIDv7 ids sort by creation time, so "ids below the cursor" means "older than the
 * last item seen". Unlike Prisma's own `cursor` option, this still works when that
 * item has been deleted in the meantime. One extra row is fetched to learn whether
 * another page follows, without a separate count query.
 */
export function pageArgs<Where extends object>(query: PageQuery, where?: Where) {
  const olderThanCursor = query.cursor ? [{ id: { lt: query.cursor } }] : [];
  return {
    where: { AND: [where ?? {}, ...olderThanCursor] },
    orderBy: { id: "desc" as const },
    take: query.limit + 1,
  };
}

/** The schema of a list response, for the API docs and tests: { data: [item], nextCursor }. */
export function pageBody<Item extends z.ZodType>(item: Item) {
  return z.strictObject({
    data: z.array(item),
    nextCursor: id.nullable().meta({ description: "Pass as `?cursor=` for the next page; `null` on the last page." }),
  });
}

/** Turns the rows fetched with pageArgs into the list response: { data, nextCursor }. */
export function toPage<Row extends { id: string }>(rows: Row[], query: Pick<PageQuery, "limit">) {
  const hasMore = rows.length > query.limit;
  const data = hasMore ? rows.slice(0, query.limit) : rows;
  return { data, nextCursor: hasMore ? data.at(-1)!.id : null };
}
