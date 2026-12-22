"use client";

import { useCallback, useState } from "react";
import { NotificationPanel } from "@/components/notification-panel";
import { ReleaseNotesPanel } from "@/components/release-notes";
import { TooltipLayer } from "@/components/ui/tooltip-layer";
import { MobileBottomNav, MobileHeader } from "./mobile-nav";
import { Sidebar } from "./sidebar";
import { useShellData } from "./use-shell-data";

export function AppShell({ children }: { children: React.ReactNode }) {
  const [notifOpen, setNotifOpen] = useState(false);
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const openReleaseNotes = useCallback(() => setReleaseNotesOpen(true), []);
  const shell = useShellData({ onOpenReleaseNotes: openReleaseNotes });

  return (
    <div className="grid grid-cols-[230px_1fr] sm:min-h-screen max-sm:grid-cols-1 max-sm:grid-rows-[auto_1fr] max-sm:h-dvh">
      <Sidebar
        pathname={shell.pathname}
        isScanning={shell.isScanning}
        wsConnected={shell.wsConnected}
        scanProgressDetail={shell.scanProgressDetail}
        unreadCount={shell.unreadCount}
        navBadges={shell.navBadges}
        settings={shell.settings}
        encodeWindow={shell.encodeWindow}
        queuePause={shell.queuePause}
        username={shell.username}
        initials={shell.initials}
        version={shell.version}
        hasNewRelease={shell.hasNewRelease}
        onOpenNotifications={() => setNotifOpen(true)}
        onOpenReleaseNotes={openReleaseNotes}
        onLogout={shell.handleLogout}
      />

      <MobileHeader
        wsConnected={shell.wsConnected}
        isScanning={shell.isScanning}
        scanProgressDetail={shell.scanProgressDetail}
        encodeWindow={shell.encodeWindow}
        queuePause={shell.queuePause}
        unreadCount={shell.unreadCount}
        onOpenNotifications={() => setNotifOpen(true)}
      />

      <main className="flex flex-col min-w-0 max-sm:min-h-0 max-sm:overflow-y-auto max-sm:pb-20">
        {children}
      </main>

      <NotificationPanel open={notifOpen} onOpenChange={setNotifOpen} />

      <ReleaseNotesPanel
        open={releaseNotesOpen}
        onOpenChange={setReleaseNotesOpen}
      />

      <MobileBottomNav
        pathname={shell.pathname}
        navBadges={shell.navBadges}
        encodeWindow={shell.encodeWindow}
        queuePause={shell.queuePause}
        username={shell.username}
        version={shell.version}
        hasNewRelease={shell.hasNewRelease}
        onOpenReleaseNotes={openReleaseNotes}
        onLogout={() => void shell.handleLogout()}
      />

      <TooltipLayer />
    </div>
  );
}
