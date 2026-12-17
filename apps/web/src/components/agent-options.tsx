import { groupedAgentOptions } from "@/lib/agents";
import { SelectGroup, SelectItem, SelectLabel } from "@/components/ui/select";

/**
 * Agent picker options grouped by product, then nickname (PRJ-707):
 * an `<optgroup label="Grokbot">` holds Mudkip, Persona Bot, … while the
 * option values stay the stable agent keys (`grok`, `persona-bot`).
 */
export function AgentOptions({ agents }: { agents: readonly string[] }) {
  return (
    <>
      {groupedAgentOptions(agents).map((group) => (
        <optgroup key={group.product} label={group.product}>
          {group.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** Same grouping for Radix `<Select>` pickers. */
export function AgentSelectItems({ agents }: { agents: readonly string[] }) {
  return (
    <>
      {groupedAgentOptions(agents).map((group) => (
        <SelectGroup key={group.product}>
          <SelectLabel>{group.product}</SelectLabel>
          {group.options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      ))}
    </>
  );
}
