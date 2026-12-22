"use client";

import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import {
  api,
  type ClockFormat,
  type Profile,
  type Settings,
  type WebhookFormat,
} from "@/lib/api";
import { apiErrorMessage } from "@/lib/query-errors";
import {
  invalidateMedia,
  invalidateMissingFiles,
  invalidateProfiles,
  queryKeys,
} from "@/lib/query-keys";
import { AccountPanel } from "./account-panel";
import { EncodingPanel } from "./encoding-panel";
import {
  LibraryPanel,
  LOOKBACK_OPTIONS,
  RETENTION_OPTIONS,
} from "./library-panel";
import { MetadataPanel } from "./metadata-panel";
import { NotificationsPanel } from "./notifications-panel";
import { DeleteProfileDialog, ProfileDialog } from "./profile-dialog";
import { ProfilesPanel } from "./profiles-panel";

export function SettingsContent() {
  const qc = useQueryClient();

  const { data: settings } = useSuspenseQuery({
    queryKey: queryKeys.settings,
    queryFn: api.settings,
    refetchInterval: 60_000,
  });
  const { data: session } = useSuspenseQuery({
    queryKey: queryKeys.session,
    queryFn: api.session,
  });
  const { data: profilesData } = useSuspenseQuery({
    queryKey: queryKeys.profiles,
    queryFn: api.profiles,
    staleTime: 30_000,
  });
  const profiles = profilesData.items ?? [];

  const [timezone, setTimezone] = useState(settings.timezone);
  const [windowStart, setWindowStart] = useState(settings.encode_window_start);
  const [windowEnd, setWindowEnd] = useState(settings.encode_window_end);
  const savedScanHours = Number(
    settings.scan_interval.match(/^(\d+)h/)?.[1] ?? 24,
  );
  const [scanIntervalHours, setScanIntervalHours] = useState(savedScanHours);
  const [scanAnchor, setScanAnchor] = useState(settings.scan_anchor ?? "00:00");
  const [probeConcurrency, setProbeConcurrency] = useState(
    settings.probe_concurrency,
  );
  const [oversizeThreshold, setOversizeThreshold] = useState(
    settings.oversize_threshold,
  );
  const [missingRetention, setMissingRetention] = useState(
    settings.missing_retention ?? "0",
  );
  const [replaceLookback, setReplaceLookback] = useState(
    settings.replace_lookback ?? "0",
  );

  const [notifyEnabled, setNotifyEnabled] = useState(settings.notify_enabled);
  const [notifyDelay, setNotifyDelay] = useState(settings.notify_delay_seconds);
  const [notifyWebhookUrl, setNotifyWebhookUrl] = useState(
    settings.notify_webhook_url,
  );
  const [notifyWebhookFormat, setNotifyWebhookFormat] = useState<WebhookFormat>(
    settings.notify_webhook_format,
  );

  const [notifyJobFailed, setNotifyJobFailed] = useState(
    settings.notify_job_failed,
  );

  const [credPassword, setCredPassword] = useState("");
  const [credConfirm, setCredConfirm] = useState("");

  const settingsMutation = useMutation({
    mutationFn: () =>
      api.updateSettings({
        ...(timezone !== settings.timezone && { timezone }),
        ...(windowStart !== settings.encode_window_start && {
          encode_window_start: windowStart,
        }),
        ...(windowEnd !== settings.encode_window_end && {
          encode_window_end: windowEnd,
        }),
        ...(scanIntervalHours !== savedScanHours && {
          scan_interval: `${scanIntervalHours}h0m0s`,
        }),
        ...(scanAnchor !== settings.scan_anchor && {
          scan_anchor: scanAnchor,
        }),
        ...(probeConcurrency !== settings.probe_concurrency && {
          probe_concurrency: probeConcurrency,
        }),
        ...(oversizeThreshold !== settings.oversize_threshold && {
          oversize_threshold: oversizeThreshold,
        }),
      }),
    onSuccess: () => {
      toast.success("Settings saved");
      void qc.invalidateQueries({ queryKey: queryKeys.settings });
      void invalidateMedia(qc);
    },
    onError: (err) =>
      toast.error("Failed to save settings", {
        description: apiErrorMessage(err),
      }),
  });

  const retentionMutation = useMutation({
    mutationFn: (value: string) =>
      api.updateSettings({ missing_retention: value }),
    onMutate: (value: string) => {
      const previous = missingRetention;
      setMissingRetention(value);
      return previous;
    },
    onSuccess: (_data, value) => {
      toast.success(
        value === "0"
          ? "Missing files will be kept indefinitely"
          : `Missing files will be removed after ${RETENTION_OPTIONS.find((o) => o.value === value)?.label ?? value}`,
      );
      qc.invalidateQueries({ queryKey: queryKeys.settings });
    },
    onError: (err, _value, previous) => {
      setMissingRetention(previous ?? "0");
      toast.error("Failed to save retention period", {
        description: apiErrorMessage(err),
      });
    },
  });

  const lookbackMutation = useMutation({
    mutationFn: (value: string) =>
      api.updateSettings({ replace_lookback: value }),
    onMutate: (value: string) => {
      const previous = replaceLookback;
      setReplaceLookback(value);
      return previous;
    },
    onSuccess: (_data, value) => {
      toast.success(
        value === "0"
          ? "Redownloads will no longer be matched"
          : `Redownloads will be matched within ${LOOKBACK_OPTIONS.find((o) => o.value === value)?.label ?? value}`,
      );
      qc.invalidateQueries({ queryKey: queryKeys.settings });
    },
    onError: (err, _value, previous) => {
      setReplaceLookback(previous ?? "0");
      toast.error("Failed to save the replacement window", {
        description: apiErrorMessage(err),
      });
    },
  });

  const notifyMutation = useMutation({
    mutationFn: () =>
      api.updateSettings({
        notify_enabled: notifyEnabled,
        notify_job_failed: notifyJobFailed,
        notify_delay_seconds: notifyDelay,
        notify_webhook_url: notifyWebhookUrl.trim(),
        notify_webhook_format: notifyWebhookFormat,
      }),
    onSuccess: (updated) => {
      toast.success("Notification settings saved");
      qc.setQueryData<Settings>(queryKeys.settings, updated);
    },
    onError: (err) =>
      toast.error("Failed to save notification settings", {
        description: apiErrorMessage(err),
      }),
  });

  const notifyTestMutation = useMutation({
    mutationFn: () =>
      api.testNotification({
        notify_webhook_url: notifyWebhookUrl.trim(),
        notify_webhook_format: notifyWebhookFormat,
      }),
    onSuccess: () => toast.success("Test notification sent"),
    onError: (err) =>
      toast.error("Test notification failed", {
        description: apiErrorMessage(err),
      }),
  });

  const clockFormatMutation = useMutation({
    mutationFn: (value: ClockFormat) =>
      api.updateSettings({ clock_format: value }),
    onMutate: (value: ClockFormat) => {
      const previous = qc.getQueryData<Settings>(queryKeys.settings);
      if (previous) {
        qc.setQueryData<Settings>(queryKeys.settings, {
          ...previous,
          clock_format: value,
        });
      }
      return previous;
    },
    onSuccess: (updated) =>
      qc.setQueryData<Settings>(queryKeys.settings, updated),
    onError: (err, _value, previous) => {
      if (previous) qc.setQueryData<Settings>(queryKeys.settings, previous);
      toast.error("Failed to save clock format", {
        description: apiErrorMessage(err),
      });
    },
  });

  const pruneMutation = useMutation({
    mutationFn: () => api.pruneMissing(),
    onSuccess: (result) => {
      toast.success(
        result.deleted === 1
          ? "Removed 1 missing file"
          : `Removed ${result.deleted} missing files`,
      );
      void invalidateMissingFiles(qc);
    },
    onError: (err) =>
      toast.error("Failed to remove missing files", {
        description: apiErrorMessage(err),
      }),
  });

  const credMutation = useMutation({
    mutationFn: () =>
      api.changeCredentials(session.username ?? "", credPassword),
    onSuccess: () => {
      toast.success("Credentials updated");
      setCredPassword("");
      setCredConfirm("");
    },
    onError: (err) =>
      toast.error("Failed to update credentials", {
        description: apiErrorMessage(err),
      }),
  });

  const refreshMetaMutation = useMutation({
    mutationFn: () => api.refreshMetadata(),
    onSuccess: () => toast.success("Metadata refresh queued"),
    onError: (err) =>
      toast.error("Refresh failed", { description: apiErrorMessage(err) }),
  });

  const deleteProfileMutation = useMutation({
    mutationFn: (id: number) => api.deleteProfile(id),
    onSuccess: () => {
      toast.success("Profile deleted");
      void invalidateProfiles(qc);
    },
    onError: (err) =>
      toast.error("Delete failed", { description: apiErrorMessage(err) }),
  });

  const defaultProfileMutation = useMutation({
    mutationFn: ({ id, ...profile }: Profile) =>
      api.updateProfile(id, { ...profile, is_default: true }),
    onSuccess: (profile) => {
      toast.success(`"${profile.name}" is now the default`);
      void invalidateProfiles(qc);
    },
    onError: (err) =>
      toast.error("Failed to update default profile", {
        description: apiErrorMessage(err),
      }),
  });

  const [profileDialog, setProfileDialog] = useState<{
    open: boolean;
    initial: Partial<Profile> | null;
  }>({
    open: false,
    initial: null,
  });
  const [deleteProfile, setDeleteProfile] = useState<Profile | null>(null);

  function handleCredSave() {
    if (credPassword !== credConfirm) {
      toast.error("Passwords do not match");
      return;
    }
    credMutation.mutate();
  }

  return (
    <>
      <PageHeader title="Settings" subtitle="Changes apply live — no restart" />

      <div className="px-4 py-6 w-full pb-14 sm:px-7 sm:py-7">
        <div className="grid grid-cols-2 gap-5 mb-5 max-sm:grid-cols-1">
          <EncodingPanel
            timezone={timezone}
            savedTimezone={settings.timezone}
            onTimezoneChange={setTimezone}
            serverTime={settings.server_time}
            windowState={settings}
            windowStart={windowStart}
            windowEnd={windowEnd}
            onWindowStartChange={setWindowStart}
            onWindowEndChange={setWindowEnd}
            probeConcurrency={probeConcurrency}
            onProbeConcurrencyChange={setProbeConcurrency}
            oversizeThreshold={oversizeThreshold}
            onOversizeThresholdChange={setOversizeThreshold}
            scanIntervalHours={scanIntervalHours}
            onScanIntervalHoursChange={setScanIntervalHours}
            scanAnchor={scanAnchor}
            onScanAnchorChange={setScanAnchor}
            onClockFormatChange={(v) => clockFormatMutation.mutate(v)}
            onSave={() => settingsMutation.mutate()}
            isSaving={settingsMutation.isPending}
          />
          <AccountPanel
            username={session.username ?? ""}
            credPassword={credPassword}
            credConfirm={credConfirm}
            onCredPasswordChange={setCredPassword}
            onCredConfirmChange={setCredConfirm}
            onSave={handleCredSave}
            isSaving={credMutation.isPending}
            moviesPath={settings.movies_path}
            tvPath={settings.tv_path}
          />
        </div>

        <ProfilesPanel
          profiles={profiles}
          onNew={() => setProfileDialog({ open: true, initial: null })}
          onEdit={(p) => setProfileDialog({ open: true, initial: p })}
          onSetDefault={(p) => defaultProfileMutation.mutate(p)}
          onDelete={setDeleteProfile}
          isSettingDefault={defaultProfileMutation.isPending}
        />

        <LibraryPanel
          retention={missingRetention}
          onRetentionChange={(v) => retentionMutation.mutate(v)}
          replaceLookback={replaceLookback}
          onReplaceLookbackChange={(v) => lookbackMutation.mutate(v)}
          missing={settings.missing_files}
          onPurge={() => pruneMutation.mutate()}
          isPurging={pruneMutation.isPending}
        />

        <NotificationsPanel
          enabled={notifyEnabled}
          onEnabledChange={setNotifyEnabled}
          jobFailed={notifyJobFailed}
          onJobFailedChange={setNotifyJobFailed}
          delaySeconds={notifyDelay}
          onDelaySecondsChange={setNotifyDelay}
          webhookUrl={notifyWebhookUrl}
          onWebhookUrlChange={setNotifyWebhookUrl}
          webhookFormat={notifyWebhookFormat}
          onWebhookFormatChange={setNotifyWebhookFormat}
          onSave={() => notifyMutation.mutate()}
          isSaving={notifyMutation.isPending}
          onTest={() => notifyTestMutation.mutate()}
          isTesting={notifyTestMutation.isPending}
        />

        <MetadataPanel
          tmdbConfigured={!!settings.tmdb_configured}
          onRefresh={() => refreshMetaMutation.mutate()}
          isRefreshing={refreshMetaMutation.isPending}
        />
      </div>

      <ProfileDialog
        key={`${String(profileDialog.open)}-${profileDialog.initial?.id ?? "new"}`}
        open={profileDialog.open}
        onClose={() => setProfileDialog({ open: false, initial: null })}
        initial={profileDialog.initial}
      />
      <DeleteProfileDialog
        profile={deleteProfile}
        onClose={() => setDeleteProfile(null)}
        onConfirm={() =>
          deleteProfile && deleteProfileMutation.mutate(deleteProfile.id)
        }
      />
    </>
  );
}
