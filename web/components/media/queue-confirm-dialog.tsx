"use client";

import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { MediaFile, Profile } from "@/lib/api";
import { encodeSettingsLabel, targetCodecLabel } from "@/lib/codec";
import { baseName, formatBytes, formatInt } from "@/lib/format";
import { queueRisks } from "@/lib/queue";

const PREVIEW_COUNT = 8;

function filesPhrase(n: number, total: number): string {
  if (total === 1) return "This file";
  if (n === total) return "These files";
  return `${formatInt(n)} of these files`;
}

export function QueueConfirmDialog({
  open,
  onClose,
  selectedFiles,
  count = selectedFiles.length,
  totalSavings,
  profiles,
  onConfirm,
  subtitle,
}: {
  open: boolean;
  onClose: () => void;
  selectedFiles: MediaFile[];
  count?: number;
  totalSavings?: number;
  profiles: Profile[];
  onConfirm: (profileId: number | null) => Promise<unknown>;
  subtitle: string;
}) {
  const defaultProfile = profiles.find((p) => p.is_default) ?? profiles[0];
  const [profileId, setProfileId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const profile = profiles.find((p) => p.id === profileId) ?? defaultProfile;

  const complete = selectedFiles.length === count;
  const savings =
    totalSavings ??
    (complete
      ? selectedFiles.reduce((s, f) => s + f.predicted_savings_bytes, 0)
      : undefined);
  const preview = complete ? selectedFiles.slice(0, PREVIEW_COUNT) : [];
  const more = count - preview.length;
  const risks = queueRisks(
    complete ? selectedFiles : [],
    profile?.codec ?? "hevc",
  );

  async function handleConfirm() {
    setLoading(true);
    try {
      await onConfirm(profile?.id ?? null);
      onClose();
    } catch {
      return;
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-lg p-0 overflow-hidden border-line"
        style={{ background: "var(--surface)" }}
      >
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-line">
          <DialogTitle className="text-xl font-bold tracking-tight">
            Confirm queue
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-fg mt-1">
            {subtitle}
          </DialogDescription>
        </DialogHeader>

        <div className="px-6 py-5 max-h-[60vh] overflow-auto">
          <div className="flex gap-6 mb-2 flex-wrap">
            <div>
              <div className="text-xs uppercase tracking-wider text-muted-fg">
                Files
              </div>
              <div className="text-2xl font-bold tracking-tight mt-0.5">
                {formatInt(count)}
              </div>
            </div>
            {savings != null && (
              <div>
                <div className="text-xs uppercase tracking-wider text-muted-fg">
                  Est. recoverable
                </div>
                <div className="text-2xl font-bold tracking-tight mt-0.5 text-brand">
                  ~{formatBytes(savings)}
                </div>
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs uppercase tracking-wider text-muted-fg">
                Profile
              </div>
              {profiles.length > 1 ? (
                <Select
                  value={String(profile?.id ?? "")}
                  onValueChange={(v) => setProfileId(Number(v))}
                >
                  <SelectTrigger
                    aria-label="Transcode profile"
                    className="mt-0.5 h-8 rounded-lg text-sm"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {profiles.map((p) => (
                      <SelectItem key={p.id} value={String(p.id)}>
                        {p.name} · {targetCodecLabel(p.codec)} CRF {p.crf}
                        {p.is_default ? " (default)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <div className="text-lg font-bold tracking-tight mt-0.5">
                  {profile?.name ?? "—"}
                </div>
              )}
            </div>
          </div>
          <p className="text-xs text-muted-dim mb-4">
            {profile && (
              <span className="font-mono">
                {encodeSettingsLabel(
                  profile.codec,
                  profile.crf,
                  profile.preset,
                )}
              </span>
            )}
            {savings != null &&
              profile &&
              !profile.is_default &&
              " · savings are estimated for the default profile"}
          </p>

          <div className="text-sm">
            {preview.map((f) => (
              <div
                key={f.id}
                className="flex justify-between gap-3 py-2 border-b border-line-soft last:border-b-0"
              >
                <span className="truncate text-muted-fg">
                  {baseName(f.path)}
                </span>
                {f.predicted_savings_bytes > 0 && (
                  <span className="text-brand font-medium shrink-0">
                    ~{formatBytes(f.predicted_savings_bytes)}
                  </span>
                )}
              </div>
            ))}
            {complete && more > 0 && (
              <div className="text-xs text-muted-dim pt-2">
                …and {formatInt(more)} more
              </div>
            )}
          </div>

          <div className="flex items-start gap-2.5 text-xs text-muted-fg mt-4 rounded-xl px-3.5 py-3 border border-gold/30 bg-gold/10">
            <TriangleAlertIcon className="size-4 text-gold shrink-0 mt-px" />
            <div className="space-y-1.5">
              <p>
                <b className="text-text font-semibold">
                  Originals are deleted.
                </b>{" "}
                Each one is replaced once its re-encode passes verification, and
                Reclaim keeps no backup. An encode that comes out no smaller is
                thrown away and the original stays.
              </p>
              {risks.remuxed > 0 && (
                <p>
                  {filesPhrase(risks.remuxed, count)} will become .mkv, because
                  the current container can&rsquo;t hold{" "}
                  {targetCodecLabel(profile?.codec)}.
                </p>
              )}
              {risks.hardLinked > 0 && (
                <p>
                  {filesPhrase(risks.hardLinked, count)} also{" "}
                  {risks.hardLinked === 1 ? "exists" : "exist"} elsewhere as a
                  hard link (a seeding torrent, for example). The other copy
                  keeps its space, so nothing is freed until it is deleted too.
                </p>
              )}
              {!complete && (
                <p>
                  Files in containers such as AVI become .mkv, and hard-linked
                  files free no space until their other copies are deleted.
                </p>
              )}
            </div>
          </div>
        </div>

        <DialogFooter className="px-6 py-4 border-t border-line flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} className="rounded-xl">
            Cancel
          </Button>
          <Button
            onClick={() => void handleConfirm()}
            disabled={loading || count === 0}
            className="rounded-xl"
            style={{ background: "var(--brand-gradient)" }}
          >
            {loading
              ? "Queueing…"
              : `Queue ${formatInt(count)} ${count === 1 ? "job" : "jobs"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
