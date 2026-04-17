import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useSalesTargets } from "@/hooks/useSalesTargets";

type Measure = "revenue" | "margin";

export interface EditTargetContext {
  targetId: string;
  assignedToName: string;
  measure: Measure;
  periodLabel: string; // e.g. Q1 2026
  currentAmount: number;
}

interface EditTargetModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  context: EditTargetContext | null;
  onSaved?: () => void;
}

const formatNumberInput = (value: string) => {
  const numericValue = value.replace(/\D/g, "");
  return numericValue.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
};

const parseFormattedNumber = (value: string) => {
  return parseFloat((value || "").replace(/,/g, "")) || 0;
};

export default function EditTargetModal({
  open,
  onOpenChange,
  context,
  onSaved,
}: EditTargetModalProps) {
  const { toast } = useToast();
  const { updateTargetWithLog } = useSalesTargets();

  const [amountStr, setAmountStr] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const title = useMemo(() => {
    if (!context) return "Edit Target";
    const m = context.measure === "revenue" ? "Revenue" : "Margin";
    return `Edit ${m} Target`;
  }, [context]);

  useEffect(() => {
    if (!context) return;
    setAmountStr(formatNumberInput(String(Math.round(context.currentAmount || 0))));
    setNote("");
  }, [context]);

  const canSave = useMemo(() => {
    if (!context) return false;
    const newAmount = parseFormattedNumber(amountStr);
    const noteOk = note.trim().length > 0;
    const amountOk = Number.isFinite(newAmount) && newAmount >= 0;
    // allow saving even if same amount? (usually no, but sometimes they want to log why)
    // If you want to block same amount, uncomment:
    // const changed = newAmount !== (context.currentAmount || 0);
    return noteOk && amountOk;
  }, [context, amountStr, note]);

  const handleSave = async () => {
    if (!context) return;

    const newAmount = parseFormattedNumber(amountStr);
    const noteTrim = note.trim();

    if (!noteTrim) {
      toast({
        title: "Change note required",
        description: "Please fill the change notes before saving.",
        variant: "destructive",
      });
      return;
    }

    try {
      setSaving(true);
      await updateTargetWithLog(context.targetId, newAmount, noteTrim);

      toast({
        title: "Target updated",
        description: "Your change has been saved and logged.",
      });

      onOpenChange(false);
      onSaved?.();
    } catch (e: any) {
      console.error("Error updating target:", e);
      toast({
        title: "Update failed",
        description: e?.message || "Failed to update target. Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !saving && onOpenChange(v)}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        {!context ? (
          <div className="text-sm text-muted-foreground">No target selected.</div>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Team Member</Label>
                <Input value={context.assignedToName} disabled className="bg-muted" />
              </div>
              <div className="space-y-2">
                <Label>Period</Label>
                <Input value={context.periodLabel} disabled className="bg-muted" />
              </div>
            </div>

            <div className="space-y-2">
              <Label>New Target Amount (IDR)</Label>
              <Input
                value={amountStr}
                onChange={(e) => setAmountStr(formatNumberInput(e.target.value))}
                className="text-right"
                placeholder="Enter new target amount"
                disabled={saving}
              />
              <p className="text-xs text-muted-foreground">
                Current:{" "}
                <span className="font-medium">
                  {new Intl.NumberFormat("id-ID").format(Math.round(context.currentAmount || 0))}
                </span>
              </p>
            </div>

            <div className="space-y-2">
              <Label>
                Change Notes <span className="text-red-500">*</span>
              </Label>
              <Textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Explain why you changed this target (required)"
                className="min-h-[110px]"
                disabled={saving}
              />
              <p className="text-xs text-muted-foreground">
                Notes are mandatory and will be saved to the change log.
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button onClick={handleSave} disabled={!canSave || saving}>
                {saving ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
