import { Navigation } from "lucide-react";
import { googleParts } from "@/lib/google-links";
import { cn } from "@/lib/utils";

/** Open a list of places in Google Maps, split into parts of 10 the same way Start route does. */
export function GoogleRouteLinks({
  start = "",
  stops,
  className,
}: {
  start?: string;
  stops: string[];
  className?: string;
}) {
  const usable = stops.filter(Boolean);
  if (!usable.length) return null;
  const { parts, whole } = googleParts(start, usable);
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {parts.map((part) => (
        <a
          key={part.url}
          href={part.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground"
        >
          <Navigation className="size-4" /> {part.label}
        </a>
      ))}
      {whole ? (
        <a href={whole} target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline underline-offset-2">
          On a computer: whole route in one Google Maps link
        </a>
      ) : null}
    </div>
  );
}
