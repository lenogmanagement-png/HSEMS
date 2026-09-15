import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ReportCard } from "@/components/report-ui";
import { cn } from "@/lib/utils";
import {
  listWeeklyActivities,
  weeklyActivityMeta,
  WEEKLY_ACTIVITY_TYPES,
  type WeeklyActivityType,
} from "@/lib/hse-weekly-activities-api";
import { listToolboxMeetings } from "@/lib/toolbox-api";
import { listInspections } from "@/lib/inspection-api";
import { listAwarenessPrograms } from "@/lib/hse-awareness-api";
import {
  activityState,
  buildCalendarCells,
  toDateKey,
  WEEKDAYS,
  type ActivityState,
} from "@/lib/hse-activity-state";

/**
 * The Monthly Activity Schedule, read-only, at dashboard size.
 *
 * The full calendar on pages/hse-weekly-activity.tsx is the place to plan and
 * edit; this one answers a narrower question — what was planned this month and
 * what actually happened — so a day is a row of status dots rather than a
 * stack of chips. At a third of the dashboard's width a truncated activity
 * title would show about five characters, which is worse than nothing;
 * the full detail lives in each dot's tooltip and one click away on the page.
 *
 * Colour here is status, not activity type: on a dashboard "what was missed"
 * is the actionable fact. The schedule page keeps type as its colour channel.
 */

/** Which month the calendar is showing. Only ever this one or the last one. */
type MonthChoice = "last" | "this";

const DOT: Record<ActivityState, string> = {
  done: "bg-emerald-500",
  pending: "bg-amber-500",
  missed: "bg-red-500",
  none: "bg-slate-400",
};

const DOT_LABEL: Record<ActivityState, string> = {
  done: "done and closed",
  pending: "not done yet",
  missed: "missed or still open",
  none: "no module to check against",
};

/** How many dots fit beside the date in a day cell this size. */
const MAX_DOTS = 3;

export function HsePlanningCalendar({
  className,
  /**
   * Height of the card BODY, matching ChartCard's `height` prop — the cards
   * in a row must share it or the row looks ragged. The month grid divides
   * whatever is left after the header and the tally, so a day cell is about
   * twenty pixels: the date and its dots on one line, not a stack of chips.
   */
  height = 200,
}: { className?: string; height?: number }) {
  const [, setLocation] = useLocation();
  // Opens on the current month, and follows the clock — the cursor is derived
  // from today rather than stored, so a session left open overnight into a new
  // month shows the new month, not a stale one.
  const [choice, setChoice] = useState<MonthChoice>("this");

  const { data: activities } = useQuery({
    queryKey: ["hse-weekly-activities"],
    queryFn: listWeeklyActivities,
  });
  // The three modules a planned activity can be satisfied by — the same
  // sources the schedule page checks against.
  const { data: toolboxMeetings } = useQuery({
    queryKey: ["toolbox-meetings"],
    queryFn: listToolboxMeetings,
  });
  const { data: inspections } = useQuery({
    queryKey: ["inspections"],
    queryFn: listInspections,
  });
  const { data: awarenessPrograms } = useQuery({
    queryKey: ["hse-awareness-programs"],
    queryFn: listAwarenessPrograms,
  });

  const today = new Date();
  const todayKey = toDateKey(today);
  const cursor = useMemo(() => {
    const base = new Date(today.getFullYear(), today.getMonth(), 1);
    if (choice === "last") base.setMonth(base.getMonth() - 1);
    return { year: base.getFullYear(), month: base.getMonth() };
  }, [choice, todayKey]);

  const monthLabel = new Date(cursor.year, cursor.month, 1).toLocaleString(
    "default",
    { month: "long", year: "numeric" },
  );
  const monthPrefix = `${cursor.year}-${String(cursor.month + 1).padStart(2, "0")}`;

  const monthActivities = (activities ?? []).filter((a) =>
    a.activityDate.startsWith(monthPrefix),
  );

  const activitiesByDate = useMemo(() => {
    const map = new Map<string, typeof monthActivities>();
    monthActivities.forEach((a) => {
      map.set(a.activityDate, [...(map.get(a.activityDate) ?? []), a]);
    });
    return map;
  }, [activities, monthPrefix]);

  /**
   * The distinct activity types on a day, ordered by WEEKLY_ACTIVITY_TYPES
   * rather than by whichever entry was created first — the same combination
   * has to paint the same cell every time, or the calendar flickers between
   * two equally correct layouts as records are added.
   */
  const typesOn = (list: typeof monthActivities): WeeklyActivityType[] => {
    const present = new Set(list.map((a) => a.activityType ?? "other"));
    return WEEKLY_ACTIVITY_TYPES.filter((t) => present.has(t.key)).map((t) => t.key);
  };

  const stateOf = (a: (typeof monthActivities)[number]) =>
    activityState(a, { toolboxMeetings, inspections, awarenessPrograms, todayKey });

  const tally = monthActivities.reduce(
    (acc, a) => {
      acc[stateOf(a)]++;
      return acc;
    },
    { done: 0, pending: 0, missed: 0, none: 0 } as Record<ActivityState, number>,
  );

  const monthTypes = typesOn(monthActivities);
  const cells = buildCalendarCells(cursor.year, cursor.month);

  return (
    <ReportCard
      title="Planning Calendar"
      className={className}
    >
      <div className="flex flex-col" style={{ height }}>
        <div className="flex items-center justify-between gap-2 mb-1.5 shrink-0">
          <p className="font-display text-[11px] font-bold uppercase tracking-[0.12em] truncate">
            {monthLabel}
          </p>
          {/* Two months only, as a segmented pair rather than arrows: there is
              nowhere else to go from here, and a chevron would imply there is.

              Dropped from the PDF: it is a control nobody can operate on
              paper, and the month label beside it already says which month
              was exported. See `.dashboard-export-hide` in index.css. */}
          <div className="dashboard-export-hide flex rounded-md border overflow-hidden shrink-0">
            {(
              [
                ["last", "Last"],
                ["this", "This"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setChoice(value)}
                title={value === "last" ? "Show last month" : "Show this month"}
                className={cn(
                  "px-1.5 py-0.5 text-[9.5px] font-medium transition-colors",
                  choice === value
                    ? "bg-primary text-primary-foreground"
                    : "bg-transparent text-muted-foreground hover:bg-muted",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-7 gap-[3px] shrink-0 mb-[3px]">
          {WEEKDAYS.map((d) => (
            <div
              key={d}
              className="text-center font-display text-[8.5px] font-bold uppercase tracking-[0.08em] text-muted-foreground leading-none"
            >
              {d.slice(0, 1)}
            </div>
          ))}
        </div>

        {/* The grid takes the height the header and tally leave and splits it
            evenly, so five-week and six-week months both end flush with the
            charts beside them instead of one running taller. */}
        <div className="grid grid-cols-7 gap-[3px] flex-1 min-h-0 [grid-auto-rows:minmax(0,1fr)]">
          {cells.map((date, i) => {
            if (!date) return <div key={i} />;
            const key = toDateKey(date);
            const dayActivities = activitiesByDate.get(key) ?? [];
            const isToday = key === todayKey;
            const shown = dayActivities.slice(0, MAX_DOTS);
            const extra = dayActivities.length - shown.length;
            const dayTypes = typesOn(dayActivities);
            return (
              <div
                key={i}
                role={dayActivities.length ? "button" : undefined}
                tabIndex={dayActivities.length ? 0 : undefined}
                onClick={() => dayActivities.length && setLocation("/hse/weekly-activity")}
                onKeyDown={(e) => {
                  if (dayActivities.length && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    setLocation("/hse/weekly-activity");
                  }
                }}
                title={
                  dayActivities.length
                    ? dayActivities
                        .map((a) =>
                          [
                            key,
                            a.activityTime,
                            `${a.activity} (${weeklyActivityMeta(a.activityType).label})`,
                            DOT_LABEL[stateOf(a)],
                          ]
                            .filter(Boolean)
                            .join(" — "),
                        )
                        .join("\n")
                    : undefined
                }
                className={cn(
                  "relative rounded-[3px] border px-1 flex items-center justify-between gap-0.5 overflow-hidden",
                  isToday ? "border-primary" : "border-card-border",
                  dayTypes.length === 0 && (isToday ? "bg-primary/[0.06]" : "bg-muted/30"),
                  dayActivities.length &&
                    "cursor-pointer transition-colors hover:border-primary/60",
                )}
              >
                {/* The day's colour is what is happening on it. Several types
                    on one day split the cell evenly — `flex-1` each, so two
                    types are halves and three are thirds — using the same
                    swatch each type carries everywhere else, rather than a
                    second palette that could drift from it. */}
                {dayTypes.length > 0 && (
                  <span className="absolute inset-0 flex" aria-hidden>
                    {dayTypes.map((t) => (
                      <span
                        key={t}
                        className={cn("flex-1", weeklyActivityMeta(t).swatch)}
                      />
                    ))}
                  </span>
                )}
                <span
                  className={cn(
                    "relative text-[9px] tabular-nums leading-none",
                    isToday
                      ? "font-bold text-primary"
                      : dayTypes.length
                        ? "text-foreground/70"
                        : "text-muted-foreground",
                  )}
                >
                  {date.getDate()}
                </span>
                {shown.length > 0 && (
                  <span className="relative flex items-center gap-[2px] shrink-0">
                    {shown.map((a) => (
                      <span
                        key={a.id}
                        className={cn("h-1.5 w-1.5 rounded-full", DOT[stateOf(a)])}
                        aria-hidden
                      />
                    ))}
                    {extra > 0 && (
                      <span className="text-[8px] leading-none text-muted-foreground">
                        +{extra}
                      </span>
                    )}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Two legends, because a cell carries two facts: its fill is the
            kind of activity, its dots are whether each one happened. Only the
            types actually present this month are listed — a key to colours
            that are not on screen is just clutter in a card this size. */}
        {monthTypes.length > 0 && (
          <div className="flex items-center justify-center gap-x-2.5 gap-y-0.5 flex-wrap mt-1.5 shrink-0">
            {monthTypes.map((t) => (
              <span
                key={t}
                className="flex items-center gap-1 text-[9.5px] leading-none text-muted-foreground"
              >
                <span className={cn("h-1.5 w-2.5 rounded-[1px]", weeklyActivityMeta(t).swatch)} />
                {weeklyActivityMeta(t).label}
              </span>
            ))}
          </div>
        )}

        {/* The status legend doubles as the month's tally — the same three
            states, each with how many of them there are, so the dots above
            and the numbers below can't drift apart. */}
        <div className="flex items-center justify-center gap-x-2.5 flex-wrap mt-1.5 shrink-0">
          {(
            [
              ["done", "Done"],
              ["pending", "Pending"],
              ["missed", "Missed"],
            ] as const
          ).map(([state, label]) => (
            <span
              key={state}
              className="flex items-center gap-1 text-[9.5px] leading-none text-muted-foreground"
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", DOT[state])} />
              {label} <span className="tabular-nums font-medium">{tally[state]}</span>
            </span>
          ))}
        </div>
      </div>
    </ReportCard>
  );
}
