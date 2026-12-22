import { Button, Card, GitHubLogoIcon, Input, MadlibSelect, XIcon } from "@flora/florets";

import { isEventKind, eventNames, type GitHubTrigger } from "./automation-schemas";

export function GitHubTriggerRow({
  trigger,
  repositories,
  change,
  remove,
  origin,
}: {
  trigger: GitHubTrigger;
  repositories: string[];
  change: (trigger: GitHubTrigger) => void;
  remove: () => void;
  origin: boolean;
}) {
  const { kind, repository, actor, filter } = trigger;
  const check = kind === "check.completed";
  return (
    <Card variant="flush" className="flex-row items-start gap-2 p-3">
      <div
        role="group"
        aria-label="GitHub trigger"
        className="flex min-w-0 flex-1 items-start gap-2"
      >
        <GitHubLogoIcon aria-hidden className="mt-1 size-4 shrink-0" />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
            <MadlibSelect
              aria-label="GitHub event"
              className="max-w-full truncate"
              value={kind}
              onChange={(e) => {
                const next = e.target.value;
                if (!isEventKind(next)) return;
                change({
                  ...trigger,
                  kind: next,
                  actor: next === "check.completed" ? "" : actor,
                  filter: next === "check.completed" ? "failure" : "",
                });
              }}
            >
              {Object.entries(eventNames).map(([id, name]) => (
                <option key={id} disabled={origin && !id.startsWith("pr.")} value={id}>
                  {name}
                </option>
              ))}
            </MadlibSelect>
            <MadlibSelect
              aria-label="Repository"
              className="max-w-full truncate"
              required
              value={repositories.includes(repository) ? repository : ""}
              onChange={(e) => {
                change({ ...trigger, repository: e.target.value });
              }}
            >
              <option disabled value="">
                Choose repository
              </option>
              {repositories.map((repo) => (
                <option key={repo} value={repo}>
                  in {repo}
                </option>
              ))}
            </MadlibSelect>
          </div>
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
            {(kind === "pr.review" || check) && (
              <MadlibSelect
                aria-label={check ? "Check result" : "Review outcome"}
                value={filter ?? ""}
                onChange={(e) => {
                  change({ ...trigger, filter: e.target.value });
                }}
              >
                <option value="">Any outcome</option>
                {check ? (
                  <>
                    <option value="failure">Failed</option>
                    <option value="success">Passed</option>
                  </>
                ) : (
                  <>
                    <option value="CHANGES_REQUESTED">Changes requested</option>
                    <option value="APPROVED">Approved</option>
                    <option value="COMMENTED">Commented</option>
                  </>
                )}
              </MadlibSelect>
            )}
            {(kind === "issue.labeled" || kind === "issue.assigned") && (
              <Input
                aria-label={kind === "issue.labeled" ? "Label" : "Assignee"}
                className="h-6 w-28 rounded-md border-transparent bg-madlib-background px-2 text-[13px]"
                required
                maxLength={100}
                value={filter ?? ""}
                placeholder={kind === "issue.labeled" ? "Label" : "Assignee"}
                onChange={(e) => {
                  change({ ...trigger, filter: e.target.value });
                }}
              />
            )}
            {!check && (
              <div className="flex h-6 min-w-0 items-center rounded-md bg-madlib-background px-2 text-[13px] focus-within:ring-2 focus-within:ring-ring/50 hover:bg-madlib-hover">
                <span aria-hidden className="text-muted-foreground">
                  {kind === "issue.assigned" ? "by @" : "@"}
                </span>
                <Input
                  className="field-sizing-content h-6 w-auto max-w-32 min-w-[7ch] rounded-none border-0 bg-transparent p-0 text-[13px] focus-visible:ring-0"
                  aria-label="GitHub username"
                  required
                  maxLength={39}
                  pattern="[a-zA-Z0-9][a-zA-Z0-9\-]{0,38}"
                  placeholder={kind === "pr.review" ? "reviewer" : "username"}
                  value={actor ?? ""}
                  onChange={(e) => {
                    change({ ...trigger, actor: e.target.value });
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="size-6 shrink-0 p-0"
        aria-label="Remove GitHub trigger"
        onClick={remove}
      >
        <XIcon />
      </Button>
    </Card>
  );
}
