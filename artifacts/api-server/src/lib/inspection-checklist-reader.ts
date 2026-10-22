import type { Pool } from "pg";

type StoredRow = Record<string, unknown>;

function apiRow(row: StoredRow): StoredRow {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), value,
  ]));
}

/**
 * Read the original rows through the stored foreign keys. Whole-row JSON avoids
 * selecting later optional columns (e.g. position) that a legacy database may
 * lack. Only field names are mapped; answer values are never filled or changed.
 * Keep PPE's person relationship separate from Site's inspection relationship.
 */
export async function readPpeChecklist(source: Pick<Pool, "query">, inspectionId: number): Promise<(StoredRow & { items: StoredRow[] })[]> {
  const { rows } = await source.query<{ person: StoredRow; items: StoredRow[] }>(`
    SELECT to_jsonb(p) AS person,
      COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id)
        FROM ppe_inspection_items i WHERE i.manpower_id = p.id), '[]'::jsonb) AS items
    FROM ppe_inspection_manpower p
    WHERE p.inspection_id = $1
    ORDER BY COALESCE((to_jsonb(p)->>'sort_order')::integer, 0), p.id
  `, [inspectionId]);
  return rows.map(({ person, items }) => ({ ...apiRow(person), items: items.map(apiRow) }));
}

export async function readSiteChecklist(source: Pick<Pool, "query">, inspectionId: number): Promise<{
  items: StoredRow[];
  findings: (StoredRow & { photos: StoredRow[] })[];
}> {
  const { rows } = await source.query<{
    items: StoredRow[];
    findings: { finding: StoredRow; photos: StoredRow[] }[];
  }>(`
    SELECT
      COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id)
        FROM site_inspection_items i WHERE i.inspection_id = $1), '[]'::jsonb) AS items,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('finding', to_jsonb(f),
        'photos', COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id)
          FROM site_inspection_finding_photos p WHERE p.finding_id = f.id), '[]'::jsonb))
        ORDER BY COALESCE((to_jsonb(f)->>'sort_order')::integer, 0), f.id)
        FROM site_inspection_findings f WHERE f.inspection_id = $1), '[]'::jsonb) AS findings
  `, [inspectionId]);
  return {
    items: rows[0].items.map(apiRow),
    findings: rows[0].findings.map(({ finding, photos }) => ({ ...apiRow(finding), photos: photos.map(apiRow) })),
  };
}
