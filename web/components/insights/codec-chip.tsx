import { Badge } from "@/components/ui/badge";
import { CODEC_COLORS, codecCSSColor } from "@/lib/codec";
import { cn } from "@/lib/utils";

export function CodecChip({ codec }: { codec: string | null | undefined }) {
  const color = codecCSSColor(codec ?? "");
  return (
    <Badge
      className={cn(
        "font-mono text-xs rounded-lg font-semibold",
        CODEC_COLORS[(codec ?? "").toLowerCase()] ?? "text-slate",
      )}
      style={{
        borderColor: `color-mix(in srgb, ${color} 30%, transparent)`,
        background: `color-mix(in srgb, ${color} 10%, transparent)`,
      }}
    >
      {codec ?? "?"}
    </Badge>
  );
}
