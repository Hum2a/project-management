import { useState } from "react";
import { TICKET_TYPE_GROUPS, ticketTypeLabel } from "@pm/core";
import { ChevronDown } from "@/components/animate-ui";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function TicketTypePicker({ value, onChange, category, mode = "edit" }: {
  value: string;
  category?: string;
  onChange: (type: string) => void;
  mode?: "edit" | "filter" | "bulk";
}) {
  const [open, setOpen] = useState(false);
  function choose(type: string) {
    onChange(type);
    setOpen(false);
  }
  const filter = mode === "filter";
  const bulk = mode === "bulk";
  const label = value ? ticketTypeLabel(value) : filter ? "All types" : bulk ? "Set type…" : "Choose a type";
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size={filter || bulk ? "sm" : "default"}
          className={filter || bulk ? "max-w-full" : "w-full justify-between"}
          aria-label={`${filter ? "Filter by type" : bulk ? "Bulk type" : "Ticket type"}: ${label}`}>
          <span className="truncate">{label}</span>
          <ChevronDown className="size-4 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(22rem,calc(100vw-2rem))] p-0">
        <Command label="Ticket types">
          <CommandInput placeholder="Search types or categories…" />
          <CommandList className="max-h-[min(20rem,calc(var(--radix-popover-content-available-height)-3.5rem))]">
            <CommandEmpty>No matching types. Try a broader term.</CommandEmpty>
            {bulk && <CommandItem value="Keep current types" data-checked={!value} onSelect={() => choose("")}>Keep current types</CommandItem>}
            {filter && <CommandItem value="All types" data-checked={!value} onSelect={() => choose("")}>All types</CommandItem>}
            {TICKET_TYPE_GROUPS.filter(({ id }) => !category || category === id).map(({ group, items }) => (
              <CommandGroup key={group} heading={group}>
                {items.map(({ id, label }) => (
                  <CommandItem key={id} value={id} keywords={[label, group]} data-checked={value === id} onSelect={() => choose(id)}>
                    {label}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
