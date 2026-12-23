import { useRef, useState } from "react";

import {
  Alert,
  Button,
  Combobox,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
  ExternalLinkIcon,
  GitHubLogoIcon,
  Link,
  RefreshCwIcon,
  Text,
  XIcon,
} from "@flora/florets";

import { projectSchema, type Repository } from "./project-schemas";
import { errorMessage, isExpired, request } from "./request";
import { useRepositories } from "./use-repositories";

type Props = { onExpired: () => void } & (
  | { creating: true; initialOpen: boolean }
  | { creating: false; repositories: Repository[]; onAdd: (rows: Repository[]) => void }
);

export function RepositoryDialog(props: Props) {
  const [open, setOpen] = useState(props.creating && props.initialOpen);
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = props.creating ? "New project" : "Add repositories";
  function close() {
    setOpen(false);
    if (props.creating && props.initialOpen) window.location.hash = "projects";
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (value) setOpen(true);
        else if (!busy) close();
      }}
    >
      <DialogTrigger
        render={
          <Button
            ref={trigger}
            type="button"
            size="sm"
            variant={props.creating ? "default" : "outline"}
            disabled={!props.creating && props.repositories.length >= 100}
          >
            {title}
          </Button>
        }
      />
      <DialogContent
        finalFocus={trigger}
        showCloseButton={!busy}
        className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-lg"
      >
        <DialogTitle>{title}</DialogTitle>
        <RepositoryChoices {...props} busy={busy} setBusy={setBusy} close={close} />
      </DialogContent>
    </Dialog>
  );
}

function RepositoryChoices(
  props: Props & { busy: boolean; setBusy: (value: boolean) => void; close: () => void },
) {
  const {
    accessURL,
    available,
    loading,
    nextPage,
    discoveryError,
    loadRepositories,
    refreshRepositories,
  } = useRepositories();
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const existing = props.creating ? [] : props.repositories;
  const full = existing.length + selected.length >= 100;
  const normalized = query
    .trim()
    .replace(/^https:\/\/github\.com\//i, "")
    .replace(/\/$/, "")
    .replace(/\.git$/, "");
  const manual = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(normalized);
  const names = new Map<string, string>();
  for (const repo of available) names.set(repo.full_name.toLowerCase(), repo.full_name);
  if (manual && !names.has(normalized.toLowerCase())) {
    names.set(normalized.toLowerCase(), normalized);
  }
  for (const name of selected) names.set(name.toLowerCase(), name);
  for (const repo of existing) names.delete(repo.name.toLowerCase());
  const items = [...names.values()].filter((name) =>
    name.toLowerCase().includes(normalized.toLowerCase()),
  );
  const { busy, setBusy } = props;
  const action = props.creating ? "Create project" : "Add repositories";
  async function submit() {
    if (busy || selected.length === 0) return;
    const repositories = selected.map((name): Repository => ({
      name,
      url: `https://github.com/${name}`,
      baseBranch: "",
      role: "core",
    }));
    if (!props.creating) {
      props.onAdd(repositories);
      props.close();
      return;
    }
    setBusy(true);
    setError("");
    try {
      // Empty base branches resolve to the current GitHub defaults during validation.
      const saved = await request(projectSchema, "projects", {
        method: "POST",
        body: {
          name: selected[0]?.split("/")[1],
          configuration: { repositories, setupCommand: "" },
        },
      });
      window.location.hash = `projects/${encodeURIComponent(saved.id)}`;
    } catch (e) {
      setError(errorMessage(e, "Could not create project."));
      if (isExpired(e)) props.onExpired();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-1">
        <Combobox
          inline
          open
          multiple
          autoHighlight
          disabled={busy}
          items={items}
          filter={null}
          value={selected}
          inputValue={query}
          onInputValueChange={setQuery}
          onValueChange={(values) => {
            setSelected(values);
            setError("");
            setQuery("");
          }}
        >
          <ComboboxInput
            ref={search}
            aria-label="Search repositories"
            placeholder="Search, GitHub URL or owner/repo"
            showTrigger={false}
            className="w-full"
            disabled={busy}
            maxLength={300}
          />
          <ComboboxList className="max-h-60 p-0">
            {(name: string) => (
              <ComboboxItem
                key={name}
                value={name}
                disabled={full && !selected.includes(name)}
                className="min-h-10 px-2 pr-8"
              >
                <GitHubLogoIcon className="text-muted-foreground" />
                <span className="min-w-0 break-all">{name}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </Combobox>
        {discoveryError && <Alert variant="destructive">{discoveryError}</Alert>}
        {loading ? (
          <Text role="status">Loading repositories…</Text>
        ) : (
          items.length === 0 &&
          !discoveryError && <Text tone="muted">No matching repositories</Text>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={accessURL ?? "#connections/github"}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm"
          >
            Manage GitHub access <ExternalLinkIcon className="size-4" />
          </Link>
          <Button
            size="icon-sm"
            type="button"
            variant="ghost"
            disabled={busy || loading}
            aria-label="Refresh repositories"
            onClick={() => {
              void refreshRepositories();
            }}
          >
            <RefreshCwIcon />
          </Button>
          {nextPage > 0 && !loading && !discoveryError && (
            <Button
              variant="ghost"
              type="button"
              size="sm"
              onClick={() => {
                void loadRepositories(nextPage);
              }}
            >
              Load more repositories
            </Button>
          )}
        </div>
        {selected.length > 0 && (
          <div role="group" aria-label="Selected repositories" className="space-y-1 border-t pt-3">
            <Text tone="muted">{selected.length} selected</Text>
            <div className="max-h-32 overflow-y-auto">
              {selected.map((name) => (
                <div key={name} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 break-all">{name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${name}`}
                    disabled={busy}
                    onClick={() => {
                      setSelected(selected.filter((item) => item !== name));
                      setError("");
                      search.current?.focus();
                    }}
                  >
                    <XIcon />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {error && (
        <Alert role="alert" variant="destructive" className="max-h-24 overflow-y-auto break-words">
          {error}
        </Alert>
      )}
      <DialogFooter className="shrink-0">
        <Button
          type="button"
          disabled={busy || selected.length === 0}
          onClick={() => {
            void submit();
          }}
        >
          {busy ? "Creating…" : action}
        </Button>
      </DialogFooter>
    </>
  );
}
