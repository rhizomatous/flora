import { PullActions } from "./pull-actions";
import type { PullTab } from "./pull-context";
import { PullOverview } from "./pull-overview";
import { pullSchema } from "./pull-schemas";
import { useWorkspaceResource } from "./workspace-data";

export function PullTabOverview({
  pull,
  chatTitle,
  chatID,
  active,
  onExpired,
  error,
}: {
  pull: PullTab;
  chatTitle: string;
  chatID: string;
  active: boolean;
  onExpired: () => void;
  error: string;
}) {
  const repository = pull.referencedRepository;
  const result = useWorkspaceResource(
    pullSchema,
    `chats/${encodeURIComponent(chatID)}/context/pulls/${pull.number}?repository=${encodeURIComponent(repository ?? "")}`,
    {
      active: active && repository !== undefined,
      onExpired,
      fallback: "Could not load this pull request.",
    },
  );
  if (repository === undefined) {
    return <PullOverview pull={pull} linked={{ chatTitle, error }} />;
  }
  if (result.data) return <PullOverview pull={result.data} />;
  if (result.error === "") {
    return (
      <p role="status" className="p-5 text-sm text-muted-foreground">
        Loading pull request…
      </p>
    );
  }
  return (
    <div>
      <PullActions pull={pull} />
      <p role="alert" className="px-5 text-sm text-destructive">
        {result.error}
      </p>
    </div>
  );
}
