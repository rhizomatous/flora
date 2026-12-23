import { useState } from "react";

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuGroup,
  DropdownMenuItem,
  GitBranchIcon,
} from "@flora/florets";

import type { Repository } from "./project-schemas";
import { useRepositoryBranches } from "./use-repository-branches";

type Props = { projectID: string | undefined; repo: Repository; onChange: (value: string) => void };
export function ProjectBranch(props: Props) {
  const [query, setQuery] = useState("");
  const { repo } = props;
  return (
    <DropdownMenu
      search={{
        label: "Search branches",
        placeholder: "Search or enter a branch",
        query,
        onQueryChange: setQuery,
      }}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={`Base branch for ${repo.name}`}
            className="max-w-40 min-w-0 shrink"
          >
            <GitBranchIcon />
            <span className="truncate">{repo.baseBranch || "Default"}</span>
          </Button>
        }
      />
      <DropdownMenuContent
        align="end"
        aria-label="Base branch"
        className="w-72! max-w-[calc(100vw-2rem)]!"
      >
        <BranchChoices {...props} query={query.trim()} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function BranchChoices({ projectID, repo, onChange, query }: Props & { query: string }) {
  const { branches, nextPage, loading, error, setPage, setRevision } = useRepositoryBranches(
    projectID,
    repo.name,
  );
  const choices = new Set([repo.baseBranch, ...branches].filter(Boolean));
  return (
    <DropdownMenuGroup>
      <DropdownMenuItem
        value="default:"
        keywords={["Repository default"]}
        data-checked={!repo.baseBranch}
        onClick={() => {
          onChange("");
        }}
      >
        Repository default
      </DropdownMenuItem>
      {[...choices].map((branch) => (
        <DropdownMenuItem
          key={branch}
          value={branch}
          data-checked={branch === repo.baseBranch}
          onClick={() => {
            onChange(branch);
          }}
        >
          <span className="truncate">{branch}</span>
        </DropdownMenuItem>
      ))}
      {query && !/\s/.test(query) && !choices.has(query) && (
        <DropdownMenuItem
          value={`use:${query}`}
          onClick={() => {
            onChange(query);
          }}
        >
          <span className="truncate">Use {query}</span>
        </DropdownMenuItem>
      )}
      {loading && (
        <DropdownMenuItem value="loading:" disabled>
          Loading branches…
        </DropdownMenuItem>
      )}
      {!loading && error && (
        <DropdownMenuItem
          value="retry:"
          closeOnClick={false}
          onClick={() => {
            setRevision((v) => v + 1);
          }}
        >
          Retry loading branches
        </DropdownMenuItem>
      )}
      {!loading && !error && nextPage > 0 && (
        <DropdownMenuItem
          value="more:"
          closeOnClick={false}
          onClick={() => {
            setPage(nextPage);
          }}
        >
          Load more branches
        </DropdownMenuItem>
      )}
    </DropdownMenuGroup>
  );
}
