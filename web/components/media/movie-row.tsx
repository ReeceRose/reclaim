import Link from "next/link";
import { ColumnCells } from "@/components/table/column-cells";
import type { MediaFile } from "@/lib/api";
import type { ColumnDef } from "@/lib/table-columns";
import { cn } from "@/lib/utils";

export const MOVIE_ROW_CLASS = "flex items-center gap-2 px-4";

export function MovieRow<S extends string>({
  file,
  columns,
  href,
}: {
  file: MediaFile;
  columns: readonly ColumnDef<MediaFile, S>[];
  href: string;
}) {
  return (
    <div
      role="row"
      className={cn(
        MOVIE_ROW_CLASS,
        "relative py-2.5 border-b border-line-soft last:border-b-0 text-sm hover:bg-surface-2 transition-colors",
      )}
    >
      <Link
        href={href}
        className="absolute inset-0 cursor-pointer"
        tabIndex={-1}
        aria-hidden
      />
      <ColumnCells columns={columns} item={file} href={href} />
    </div>
  );
}
