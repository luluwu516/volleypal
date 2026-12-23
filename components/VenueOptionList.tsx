import { ExternalLink } from "lucide-react";
import { parseOptions } from "@/lib/optionList";

export function VenueOptionList({ raw }: { raw: string | null | undefined }) {
  if (!raw?.trim()) {
    return <p className="text-sm text-muted-foreground">尚未提供</p>;
  }
  const items = parseOptions(raw);
  if (items.length === 0)
    return <p className="text-sm text-muted-foreground">尚未提供</p>;
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((it, i) => (
        <li
          key={i}
          className="flex items-center justify-between text-sm gap-2"
        >
          <span className="flex items-center gap-2 min-w-0">
            <span className="size-1.5 rounded-full bg-purple-400/70 shrink-0" />
            <span className="truncate">{it.name}</span>
          </span>
          {it.url && (
            <a
              href={it.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-purple-300 hover:text-purple-200 inline-flex items-center shrink-0"
              aria-label={`Open ${it.name}`}
            >
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
