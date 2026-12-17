import { AppearanceSettings } from "@/components/appearance-settings";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

export function ThemeSettingsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Appearance</SheetTitle>
          <SheetDescription>Theme, density, and accent colour are saved in this browser.</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-col gap-6 overflow-y-auto px-4 pb-6">
          <AppearanceSettings />
        </div>
      </SheetContent>
    </Sheet>
  );
}
