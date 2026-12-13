import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  defaultOverviewLayout,
  OVERVIEW_CARD_LABELS,
  readOverviewLayout,
  resetOverviewLayout,
  saveOverviewLayout,
  type OverviewCardId,
  type OverviewLayout,
} from "@/lib/overview-layout";

export function OverviewLayoutDialog({
  open,
  onOpenChange,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (layout: OverviewLayout) => void;
}) {
  const [layout, setLayout] = useState<OverviewLayout>(defaultOverviewLayout());

  useEffect(() => {
    if (open) setLayout(readOverviewLayout());
  }, [open]);

  function move(id: OverviewCardId, direction: -1 | 1) {
    setLayout((current) => {
      const order = [...current.order];
      const index = order.indexOf(id);
      const swap = index + direction;
      if (index < 0 || swap < 0 || swap >= order.length) return current;
      const a = order[index];
      const b = order[swap];
      if (!a || !b) return current;
      order[index] = b;
      order[swap] = a;
      return { ...current, order };
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Overview layout</DialogTitle>
          <DialogDescription>Show, hide, and reorder overview sections. Saved in this browser.</DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2">
          {layout.order.map((id) => (
            <li key={id} className="flex items-center justify-between gap-2 rounded-md border px-2 py-2">
              <Label className="flex flex-1 items-center gap-2 font-normal">
                <input
                  type="checkbox"
                  checked={layout.visible[id]}
                  onChange={(event) =>
                    setLayout((current) => ({
                      ...current,
                      visible: { ...current.visible, [id]: event.target.checked },
                    }))
                  }
                />
                {OVERVIEW_CARD_LABELS[id]}
              </Label>
              <div className="flex gap-1">
                <Button type="button" size="icon" variant="ghost" aria-label={`Move ${OVERVIEW_CARD_LABELS[id]} up`} onClick={() => move(id, -1)}>
                  ↑
                </Button>
                <Button type="button" size="icon" variant="ghost" aria-label={`Move ${OVERVIEW_CARD_LABELS[id]} down`} onClick={() => move(id, 1)}>
                  ↓
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              resetOverviewLayout();
              const next = defaultOverviewLayout();
              setLayout(next);
              onSave(next);
            }}
          >
            Reset to default
          </Button>
          <Button
            type="button"
            onClick={() => {
              saveOverviewLayout(layout);
              onSave(layout);
              onOpenChange(false);
            }}
          >
            Save layout
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}