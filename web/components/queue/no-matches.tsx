import { SearchIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

export function NoMatches({ description }: { description: string }) {
  return (
    <EmptyState
      icon={<SearchIcon className="w-5 h-5" />}
      title="No matches"
      description={description}
    />
  );
}
