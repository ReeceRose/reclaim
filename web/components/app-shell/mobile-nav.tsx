"use client";

import { EllipsisIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { queuePauseInfo, windowInfo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BrandLink } from "./brand-link";
import { isNavActive, NAV_ITEMS } from "./nav-config";
import { NotificationBell } from "./notification-bell";
import { ScanBanner } from "./scan-banner";
import { WsDisconnectedBanner } from "./ws-disconnected-banner";

type EncodeWindow = ReturnType<typeof windowInfo>;
type QueuePause = ReturnType<typeof queuePauseInfo>;

const TAB_PATHS = ["/", "/browse", "/candidates", "/queue"];
const TABS = NAV_ITEMS.filter((item) => TAB_PATHS.includes(item.path));
const MORE = NAV_ITEMS.filter((item) => !TAB_PATHS.includes(item.path));

const TAB_CLASS =
  "flex-1 min-w-0 flex flex-col items-center gap-1 px-0.5 py-1.5 rounded-xl text-xs font-semibold transition-colors duration-100 whitespace-nowrap";

export function MobileHeader({
  wsConnected,
  isScanning,
  scanProgressDetail,
  encodeWindow,
  queuePause,
  unreadCount,
  onOpenNotifications,
}: {
  wsConnected: boolean;
  isScanning: boolean;
  scanProgressDetail: string | null;
  encodeWindow: EncodeWindow | null;
  queuePause: QueuePause;
  unreadCount: number;
  onOpenNotifications: () => void;
}) {
  return (
    <header
      className="hidden max-sm:block sticky top-0 z-40 border-b border-line-soft"
      style={{
        background: "var(--surface)",
        paddingTop: "env(safe-area-inset-top)",
      }}
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <BrandLink size={28} />
        <div className="flex items-center gap-2 ml-auto min-w-0">
          {encodeWindow && (
            <Link
              href="/queue"
              className={cn(
                "truncate text-xs font-semibold",
                queuePause
                  ? "text-gold"
                  : encodeWindow.open
                    ? "text-green"
                    : "text-muted-fg",
              )}
            >
              {queuePause
                ? "Queue paused"
                : encodeWindow.open
                  ? "Window open"
                  : "Window closed"}
            </Link>
          )}
          <NotificationBell
            unreadCount={unreadCount}
            onClick={onOpenNotifications}
          />
        </div>
      </div>
      <ScanBanner visible={isScanning} detail={scanProgressDetail} />
      <WsDisconnectedBanner visible={!wsConnected} />
    </header>
  );
}

export function MobileBottomNav({
  pathname,
  navBadges,
  encodeWindow,
  queuePause,
  username,
  version,
  hasNewRelease,
  onOpenReleaseNotes,
  onLogout,
}: {
  pathname: string;
  navBadges: Record<string, string | null>;
  encodeWindow: EncodeWindow | null;
  queuePause: QueuePause;
  username: string;
  version: string | null;
  hasNewRelease: boolean;
  onOpenReleaseNotes: () => void;
  onLogout: () => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = MORE.some((item) => isNavActive(pathname, item.path));

  return (
    <>
      <nav
        aria-label="Main"
        className="hidden max-sm:flex fixed bottom-0 left-0 right-0 z-40 border-t border-line"
        style={{
          background: "rgba(22,22,22,.96)",
          backdropFilter: "blur(14px)",
          paddingBottom: "calc(8px + env(safe-area-inset-bottom))",
          paddingTop: "8px",
          paddingLeft: "6px",
          paddingRight: "6px",
        }}
      >
        {TABS.map((item) => {
          const active = isNavActive(pathname, item.path);
          return (
            <Link
              key={item.path}
              href={item.path}
              aria-current={active ? "page" : undefined}
              className={cn(
                TAB_CLASS,
                active ? "text-brand bg-brand-soft" : "text-muted-fg",
              )}
            >
              {item.icon}
              {item.label}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          className={cn(
            TAB_CLASS,
            moreActive ? "text-brand bg-brand-soft" : "text-muted-fg",
          )}
        >
          <span className="relative">
            <EllipsisIcon className="w-5 h-5" />
            {hasNewRelease && (
              <span className="absolute -top-0.5 -right-1 size-2 rounded-full bg-brand" />
            )}
          </span>
          More
        </button>
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent>
          <SheetHeader className="pr-12">
            <SheetTitle>More</SheetTitle>
          </SheetHeader>
          <nav
            aria-label="More pages"
            className="flex-1 overflow-y-auto px-3 py-3"
          >
            {MORE.map((item) => {
              const active = isNavActive(pathname, item.path);
              return (
                <Link
                  key={item.path}
                  href={item.path}
                  onClick={() => setMoreOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium",
                    active ? "bg-brand-soft text-brand" : "text-text",
                  )}
                >
                  {item.icon}
                  <span className="flex-1">{item.label}</span>
                  {navBadges[item.path] && (
                    <span className="text-xs text-muted-fg">
                      {navBadges[item.path]}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
          <div
            className="border-t border-line-soft px-6 pt-4 space-y-3"
            style={{
              paddingBottom: "calc(16px + env(safe-area-inset-bottom))",
            }}
          >
            {encodeWindow && (
              <div className="text-xs">
                <div className="font-semibold text-text">
                  Encode window {encodeWindow.label}
                </div>
                <div
                  className={
                    encodeWindow.open ? "text-green" : "text-muted-dim"
                  }
                >
                  {encodeWindow.detail}
                </div>
                {queuePause && (
                  <div className="text-gold">{queuePause.detail}</div>
                )}
              </div>
            )}
            {version && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenReleaseNotes();
                }}
                className="w-full justify-start px-0 text-xs font-normal text-muted-fg"
              >
                <span className="truncate">Version: {version}</span>
                {hasNewRelease && (
                  <Badge className="bg-brand-soft px-2 py-px font-bold text-brand">
                    New
                  </Badge>
                )}
              </Button>
            )}
            <div className="flex items-center gap-3 text-sm">
              <span className="flex-1 min-w-0 truncate">{username}</span>
              <Button variant="outline" size="sm" onClick={onLogout}>
                Log out
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
