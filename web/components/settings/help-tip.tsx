"use client";

import { CircleHelpIcon } from "lucide-react";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

export function HelpTip({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`About ${label}`}
          className="inline-flex align-middle rounded-full text-muted-dim hover:text-muted-fg transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand cursor-pointer"
        >
          <CircleHelpIcon className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="border-line px-3 py-2.5 text-xs leading-relaxed"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

export function LabelWithHelp({
  label,
  htmlFor,
  help,
}: {
  label: string;
  htmlFor: string;
  help: React.ReactNode;
}) {
  return (
    <div className="mb-1.5 flex items-center gap-1.5">
      <Label htmlFor={htmlFor} className="text-xs font-semibold">
        {label}
      </Label>
      <HelpTip label={label}>{help}</HelpTip>
    </div>
  );
}
