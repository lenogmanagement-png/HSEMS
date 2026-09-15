import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Check, X, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/hooks/use-toast";

/**
 * The reference number on a controlled form, with an inline override for HSE
 * super admins.
 *
 * `value` is the number as it currently reads — the stored override if there
 * is one, otherwise the derived default — so the editor shows what is printed
 * without needing to know which of the two it is. Clearing the field removes
 * the override and the derived number takes over again, which is why the
 * placeholder says so rather than leaving an empty box looking like a mistake.
 *
 * The button is hidden for everyone else, mirroring requireHseSuperAdmin on
 * the server: an edit they cannot perform is never offered.
 */
export function RefNoEditor({
  value,
  isOverridden,
  onSave,
  invalidateKey,
}: {
  value: string;
  isOverridden: boolean;
  onSave: (refNo: string) => Promise<unknown>;
  /** Query key to refresh once the number changes. */
  invalidateKey: unknown[];
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const canEdit =
    user?.role === "super_admin" || user?.role === "hse_super_admin";

  const save = useMutation({
    mutationFn: (refNo: string) => onSave(refNo),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: invalidateKey });
      setEditing(false);
      toast({ title: "Reference number updated" });
    },
    onError: (err: unknown) =>
      toast({
        title: "Failed to update",
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      }),
  });

  if (!editing) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="font-medium tabular-nums">{value}</span>
        {isOverridden && (
          <span className="text-[10px] text-muted-foreground">(edited)</span>
        )}
        {canEdit && (
          <button
            type="button"
            title="Edit reference number"
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
            className="text-muted-foreground hover:text-primary"
          >
            <Pencil className="h-3 w-3" />
          </button>
        )}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1">
      <Input
        autoFocus
        className="h-7 w-[230px] text-xs"
        value={draft}
        placeholder="Leave blank to use the default"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") save.mutate(draft);
          if (e.key === "Escape") setEditing(false);
        }}
      />
      <Button
        size="icon"
        variant="ghost"
        className="h-7 w-7"
        disabled={save.isPending}
        onClick={() => save.mutate(draft)}
        title="Save"
      >
        {save.isPending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Check className="h-3.5 w-3.5" />
        )}
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="h-7 w-7"
        onClick={() => setEditing(false)}
        title="Cancel"
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </span>
  );
}
