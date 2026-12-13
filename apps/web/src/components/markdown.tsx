import { useState, type ComponentProps } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const COLLAPSE_AT = 900;

function Link({ href, children }: ComponentProps<"a">) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export function Markdown({ value }: { value: string }) {
  const long = value.length > COLLAPSE_AT;
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className={long && !open ? "markdown max-h-40 overflow-hidden" : "markdown"}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: Link }}>
          {value}
        </ReactMarkdown>
      </div>
      {long ? (
        <button type="button" className="mt-2 text-sm underline" onClick={() => setOpen((current) => !current)}>
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}
