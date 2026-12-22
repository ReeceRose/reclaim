import { Badge } from "@/components/ui/badge";
import type { VerificationResult } from "@/lib/api";

export function VerifyChecks({ json }: { json: string | null }) {
  if (!json) return null;
  let vr: VerificationResult;
  try {
    vr = JSON.parse(json) as VerificationResult;
  } catch {
    return <span className="text-xs text-muted-dim">{json}</span>;
  }

  const checks: { label: string; pass: boolean }[] = [];
  if (vr.duration_match !== undefined)
    checks.push({
      label:
        vr.duration_delta_seconds != null
          ? `duration ±${vr.duration_delta_seconds.toFixed(1)}s`
          : "duration",
      pass: vr.duration_match,
    });
  if (vr.playable !== undefined)
    checks.push({ label: "playable", pass: vr.playable });
  if (vr.stream_count_match !== undefined)
    checks.push({
      label:
        !vr.stream_count_match && vr.source_streams && vr.output_streams
          ? `streams ${vr.source_streams} → ${vr.output_streams}`
          : "stream count",
      pass: vr.stream_count_match,
    });
  if (vr.resolution_match !== undefined)
    checks.push({
      label:
        !vr.resolution_match && vr.source_resolution && vr.output_resolution
          ? `resolution ${vr.source_resolution} → ${vr.output_resolution}`
          : "resolution",
      pass: vr.resolution_match,
    });
  if (vr.codec_match !== undefined)
    checks.push({
      label:
        !vr.codec_match && vr.output_codec && vr.expected_codec
          ? `codec ${vr.output_codec}, want ${vr.expected_codec}`
          : "codec",
      pass: vr.codec_match,
    });

  return (
    <div className="flex gap-2 mt-2 flex-wrap">
      {checks.map(({ label, pass }) => (
        <Badge
          key={label}
          className={`text-xs rounded-md gap-1.5 border-transparent ${pass ? "text-green bg-green-soft" : "text-red bg-red-soft"}`}
        >
          {pass ? "✓" : "✕"} {label}
        </Badge>
      ))}
    </div>
  );
}
