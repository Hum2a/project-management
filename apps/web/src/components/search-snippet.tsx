import { splitMarks } from "@pm/core";

export function SearchSnippet({ value }: { value: string | null | undefined }) {
  const parts = splitMarks(value);
  if (parts.length === 0) return null;
  return (
    <span>
      {parts.map((part, index) =>
        part.mark ? (
          <mark key={index} className="bg-transparent font-medium text-foreground">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </span>
  );
}
