"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function AccountPanel({
  username,
  credPassword,
  credConfirm,
  onCredPasswordChange,
  onCredConfirmChange,
  onSave,
  isSaving,
  moviesPath,
  tvPath,
}: {
  username: string;
  credPassword: string;
  credConfirm: string;
  onCredPasswordChange: (v: string) => void;
  onCredConfirmChange: (v: string) => void;
  onSave: () => void;
  isSaving: boolean;
  moviesPath?: string;
  tvPath?: string;
}) {
  return (
    <div
      className="border border-line rounded-(--radius) p-5"
      style={{ background: "var(--surface)" }}
    >
      <div className="text-xs uppercase tracking-widest text-muted-fg font-bold mb-4">
        Account
      </div>
      <div className="mb-4">
        <Label
          htmlFor="account-username"
          className="text-xs font-semibold mb-1.5 block"
        >
          Username
        </Label>
        <Input
          id="account-username"
          value={username}
          disabled
          autoComplete="username"
        />
      </div>
      <div className="mb-4">
        <Label
          htmlFor="account-password"
          className="text-xs font-semibold mb-1.5 block"
        >
          New password
        </Label>
        <Input
          type="password"
          id="account-password"
          value={credPassword}
          onChange={(e) => onCredPasswordChange(e.target.value)}
          placeholder="Leave blank to keep current"
          autoComplete="new-password"
        />
      </div>
      <div className="mb-4">
        <Label
          htmlFor="account-confirm"
          className="text-xs font-semibold mb-1.5 block"
        >
          Confirm password
        </Label>
        <Input
          type="password"
          id="account-confirm"
          value={credConfirm}
          onChange={(e) => onCredConfirmChange(e.target.value)}
          autoComplete="new-password"
        />
      </div>
      <Button
        onClick={onSave}
        disabled={isSaving || !credPassword}
        className="rounded-xl"
        style={{
          background: "var(--brand-gradient)",
        }}
      >
        {isSaving ? "Saving…" : "Save credentials"}
      </Button>
      <p className="text-xs text-muted-dim mt-3">
        Changing the password signs out every other session.
      </p>

      <div className="border-t border-line-soft my-4" />
      <div className="text-xs font-semibold mb-2">
        Media mounts{" "}
        <span className="font-mono text-xs text-muted-dim bg-surface-2 border border-line rounded-md px-2 py-0.5 ml-1">
          read-only · set via env
        </span>
      </div>
      <div className="font-mono text-xs text-muted-dim break-all">
        {moviesPath && <div>{moviesPath} · rw</div>}
        {tvPath && <div>{tvPath} · rw</div>}
      </div>
    </div>
  );
}
