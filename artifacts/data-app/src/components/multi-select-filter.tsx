import { useMemo, useState } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * A table filter that accepts more than one value at a time.
 *
 * Replaces the single-choice `<Select>` filters the registers used to carry,
 * where picking "Ongoing" meant giving up "Pending" — the common question
 * ("show me everything that isn't closed") could not be asked at all.
 *
 * **An empty selection means "no filter", not "match nothing".** Every call
 * site relies on that: `selected.length === 0` short-circuits before the
 * membership test, so clearing a filter widens the list rather than emptying
 * it. `matchesFilter` below is the helper that encodes it — use it instead of
 * hand-writing the check, so the empty case can never be got wrong in one
 * page and right in another.
 */

export type FilterOption = {
  value: string;
  label: string;
  /** Optional right-aligned hint, e.g. how many rows carry this value. */
  count?: number;
};

/**
 * The membership test every filtered list should use.
 *
 * `value` is the row's value for this filter; `null`/`undefined` only matches
 * when the filter explicitly offers an option for "none" and it is selected.
 */
export function matchesFilter(
  selected: string[],
  value: string | null | undefined,
): boolean {
  if (selected.length === 0) return true;
  return selected.includes(value ?? NONE_VALUE);
}

/** The option value standing for "this row has no value for this field". */
export const NONE_VALUE = "__none__";

export function MultiSelectFilter({
  label,
  options,
  selected,
  onChange,
  className,
  searchable,
  align = "start",
}: {
  label: string;
  options: FilterOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  className?: string;
  /**
   * Adds a type-to-narrow box. Worth it for month or contract lists that run
   * to dozens of entries; noise on a three-option status filter, so it turns
   * itself on past a threshold unless told otherwise.
   */
  searchable?: boolean;
  align?: "start" | "end" | "center";
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const showSearch = searchable ?? options.length > 8;

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter((o) => o.label.toLowerCase().includes(needle));
  }, [options, query]);

  const toggle = (value: string) => {
    onChange(
      selected.includes(value)
        ? selected.filter((v) => v !== value)
        : [...selected, value],
    );
  };

  // The trigger has to say what is filtered without being opened — naming the
  // single selection is what makes a one-value filter read as clearly as the
  // dropdown it replaced.
  const summary =
    selected.length === 0
      ? "All"
      : selected.length === 1
        ? (options.find((o) => o.value === selected[0])?.label ?? "1 selected")
        : `${selected.length} selected`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            "justify-between gap-2 font-normal",
            selected.length > 0 && "border-primary/50 bg-primary/[0.04]",
            className,
          )}
        >
          <span className="truncate">
            <span className="text-muted-foreground">{label}:</span> {summary}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align={align} className="w-60 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="text-xs font-medium">{label}</span>
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" /> Clear
            </button>
          )}
        </div>

        {showSearch && (
          <div className="border-b p-2">
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${label.toLowerCase()}…`}
              className="h-8 text-xs"
            />
          </div>
        )}

        <div className="max-h-64 overflow-y-auto py-1">
          {visible.length === 0 && (
            <p className="px-3 py-4 text-center text-xs text-muted-foreground">
              Nothing matches.
            </p>
          )}
          {visible.map((option) => {
            const isOn = selected.includes(option.value);
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => toggle(option.value)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-muted/60"
              >
                <Checkbox
                  checked={isOn}
                  // The row handles the click; letting the box handle it too
                  // fires the toggle twice and the option never changes.
                  tabIndex={-1}
                  className="pointer-events-none h-3.5 w-3.5"
                />
                <span className="flex-1 truncate">{option.label}</span>
                {option.count != null && (
                  <span className="tabular-nums text-[10px] text-muted-foreground">
                    {option.count}
                  </span>
                )}
                {isOn && <Check className="h-3 w-3 text-primary" />}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
