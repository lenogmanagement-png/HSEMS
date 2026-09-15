import type { HseDashboard } from "@/lib/hse-ms-api";

/**
 * The HSE Safety Index Indicator — exposure and the three frequency rates,
 * as a side box on the dashboard's summary page.
 *
 * Each figure prints its own basis. TRCF is per 200,000 manhours, LTIF per
 * 1,000,000 and FAR per 100,000,000, so an unlabelled 0.42 sitting next to a
 * 3.10 would invite exactly the wrong comparison. The per-category case
 * counts behind these rates are on the General Indicator tab.
 */

const NUM = (n: number) => n.toLocaleString("en-MY");
/** A rate with no manhours behind it prints a dash, never 0.00. */
const RATE = (n: number | null) => (n == null ? "—" : n.toFixed(2));

function IndexStat({
  label,
  value,
  basis,
}: {
  label: string;
  value: string;
  basis: string;
}) {
  return (
    <div className="bg-muted/50 border border-card-border rounded-lg px-3 py-2.5">
      <p className="font-display text-[9px] font-bold uppercase tracking-[0.12em] text-muted-foreground leading-snug">
        {label}
      </p>
      <p className="font-display text-[20px] font-extrabold leading-none tabular-nums mt-1.5">
        {value}
      </p>
      <p className="text-[9px] text-muted-foreground leading-snug mt-1">
        {basis}
      </p>
    </div>
  );
}

export function HseSafetyIndex({
  index,
  scope,
}: {
  index: HseDashboard["incidents"]["safetyIndex"];
  /** What the figures cover — year and location, as chosen in the filters. */
  scope?: string;
}) {
  return (
    <div>
      {/* Export only. On screen the filter bar is a few inches away and
          restating it under every card is noise; on paper the filters are
          gone, and without this line a printed "2 LTIs" would not say for
          which year or which sites. See `.dashboard-export-only`. */}
      {scope && (
        <p className="dashboard-export-only text-[10px] text-muted-foreground mb-2.5">
          Covering {scope}.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2.5">
        <IndexStat
          label="Total Manhours"
          value={NUM(index?.manhours ?? 0)}
          basis="Exposure hours in scope"
        />
        <IndexStat
          label="TRCF"
          value={RATE(index?.trcf ?? null)}
          basis="Recordable cases / 200,000 hrs"
        />
        <IndexStat
          label="LTIF"
          value={RATE(index?.ltif ?? null)}
          basis="Lost time injuries / 1,000,000 hrs"
        />
        <IndexStat
          label="FAR"
          value={RATE(index?.far ?? null)}
          basis="Fatalities / 100,000,000 hrs"
        />
      </div>
    </div>
  );
}
