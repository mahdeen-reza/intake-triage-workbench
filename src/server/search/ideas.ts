/**
 * Search-first step (BUILD_SPEC "Submit flow"): published ideas only, matched against the employee search
 * index (public_search_tsv, which leaves out private answers) plus trigram similarity on the title.
 * People type a sentence describing their problem, so words are OR-ed (any shared word can match) and
 * ranked by how much matches, instead of requiring every word.
 */
import { Prisma, type PrismaClient } from '@prisma/client';

export const SEARCH_MIN_CHARS = 3;
export const SEARCH_MAX_CHARS = 300;
/** Submit's search-first step shows a short list; the idea board filters by every match. */
export const SEARCH_LIMIT = 8;
export const BOARD_SEARCH_LIMIT = 500;

/** NUL can't be sent to Postgres and never carries meaning in a search. */
export const cleanSearch = (raw: string) => raw.replaceAll('\u0000', '').trim().slice(0, SEARCH_MAX_CHARS);
export const isSearchable = (raw: string) => cleanSearch(raw).length >= SEARCH_MIN_CHARS;

export async function searchPublishedIdeaIds(
  prisma: PrismaClient,
  rawQuery: string,
  limit = SEARCH_LIMIT,
): Promise<string[]> {
  const q = cleanSearch(rawQuery);
  if (q.length < SEARCH_MIN_CHARS) return [];
  // plainto_tsquery parses the user's text safely (quoted lexemes joined by &); swapping & for | turns
  // it into an any-word query. Only stop words -> empty query -> no full-text matches.
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH query AS (
      SELECT NULLIF(replace(plainto_tsquery('english', ${q})::text, ' & ', ' | '), '')::tsquery AS tsq
    )
    SELECT r.id
    FROM requests r, query
    WHERE r.is_published = true
      AND r.deleted_at IS NULL
      AND (
        (query.tsq IS NOT NULL AND r.public_search_tsv @@ query.tsq)
        OR similarity(coalesce(r.title, ''), ${q}) > 0.3
      )
    ORDER BY
      coalesce(ts_rank_cd(r.public_search_tsv, query.tsq), 0) + similarity(coalesce(r.title, ''), ${q}) DESC,
      r.created_at DESC
    LIMIT ${limit}
  `);
  return rows.map((r) => r.id);
}

/**
 * Workbench search (PMs only): every submitted request, private answers included (search_tsv), plus the
 * title, the reference code and the legacy id. Callers must have checked triage.view.
 */
export async function searchRequestIds(
  prisma: PrismaClient,
  rawQuery: string,
  limit: number,
): Promise<string[]> {
  const q = cleanSearch(rawQuery);
  if (q.length < SEARCH_MIN_CHARS) return [];
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    WITH query AS (
      SELECT NULLIF(replace(plainto_tsquery('english', ${q})::text, ' & ', ' | '), '')::tsquery AS tsq
    )
    SELECT r.id
    FROM requests r, query
    WHERE r.deleted_at IS NULL
      AND r.status <> 'draft'
      AND (
        (query.tsq IS NOT NULL AND r.search_tsv @@ query.tsq)
        OR similarity(coalesce(r.title, ''), ${q}) > 0.3
        OR position(upper(${q}) in r.ref_code) > 0
        OR position(upper(${q}) in upper(coalesce(r.legacy_id, ''))) > 0
      )
    ORDER BY
      (upper(${q}) = r.ref_code) DESC,
      coalesce(ts_rank_cd(r.search_tsv, query.tsq), 0) + similarity(coalesce(r.title, ''), ${q}) DESC,
      r.created_at DESC
    LIMIT ${limit}
  `);
  return rows.map((r) => r.id);
}
