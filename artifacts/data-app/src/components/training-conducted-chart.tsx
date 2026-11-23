import {
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { ChartCard } from "@/components/report-ui";
import { Button } from "@/components/ui/button";
import { tooltipStyle, gridStyle, axisTick } from "@/lib/chart-palette";
import { useTrainingPerformance } from "@/lib/use-training-performance";

export default function TrainingConductedChart({ height }: { height: number }) {
  const { year, query } = useTrainingPerformance();
  return (
    <section
      aria-label="Training Conducted"
      className="min-w-0 text-foreground dashboard-export-hide"
    >
      <ChartCard
        title="Training Conducted"
        subtitle={`Recorded training dates · ${year}`}
        height={height}
        className="h-full min-w-0"
      >
        {query.isError ? (
          <div role="alert" className="p-4 text-sm">
            <p>{query.error.message}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => void query.refetch()}
            >
              Retry training statistics
            </Button>
          </div>
        ) : query.isLoading ? (
          <p
            role="status"
            className="p-8 text-center text-sm text-muted-foreground"
          >
            Loading training performance…
          </p>
        ) : (
          query.data && (
            <div
              className="relative h-full"
              role="img"
              aria-label={`Training conducted in ${year}: ${query.data.kpis.conducted} completed sessions`}
            >
              {query.data.kpis.conducted === 0 && (
                <p
                  role="status"
                  className="absolute inset-x-0 top-0 text-center text-xs text-muted-foreground"
                >
                  No training conducted in {year}.
                </p>
              )}
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={query.data.monthly}
                  margin={{ top: 28, right: 12, left: -20, bottom: 4 }}
                >
                  <CartesianGrid {...gridStyle} vertical={false} />
                  <XAxis
                    dataKey="month"
                    tick={{ ...axisTick, fontSize: 9 }}
                    interval={0}
                  />
                  <YAxis allowDecimals={false} tick={axisTick} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar
                    dataKey="conducted"
                    name="Completed training sessions"
                    fill="#03B08C"
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )
        )}
      </ChartCard>
    </section>
  );
}
