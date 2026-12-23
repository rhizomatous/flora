import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  Alert,
  Button,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  ChevronDownIcon,
  TextareaPanel,
  TextareaPanelInput,
  FieldLabel,
  FieldSet,
  Input,
  NativeSelect,
  SettingsGroup,
  SettingsRow,
} from "@flora/florets";

import type { GitHubRepository } from "./github-schemas";
import { ProjectRepositoryPicker } from "./project-repository-picker";
import { projectSchema, type Project, type Repository } from "./project-schemas";
import { errorMessage, isExpired, request } from "./request";
import { text, texts } from "./ui";
import { useRepositories } from "./use-repositories";

const blankRepository: Repository = { name: "", url: "", baseBranch: "", role: "core" };

function RepositoryFields({
  repositories,
  onPrimarySelect,
  onReadyChange,
  children,
  active = true,
}: {
  active?: boolean;
  children?: ReactNode;
  onReadyChange?: (ready: boolean) => void;
  repositories: Repository[];
  onPrimarySelect?: (repository: GitHubRepository) => void;
}) {
  const [rows, setRows] = useState(() => repositories.map((repo, key) => ({ repo, key })));
  const ready = rows.length > 0 && rows.every(({ repo }) => repo.url !== "");
  useEffect(() => {
    onReadyChange?.(ready);
  }, [ready, onReadyChange]);
  const nextKey = useRef(rows.length);
  const {
    accessURL,
    available,
    nextPage,
    discoveryError,
    loading,
    loadRepositories,
    refreshRepositories,
  } = useRepositories(active);
  const container = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<number | "add" | undefined>(undefined);
  // Move focus with the row commit. A deferred callback could otherwise run
  // after the user has moved to another field and redirect their typing.
  // Only the add and remove handlers set pendingFocus, right before they update
  // rows, so checking after every commit focuses exactly when the rows change.
  useLayoutEffect(() => {
    const target = pendingFocus.current;
    pendingFocus.current = undefined;
    if (target === "add") addButton.current?.focus();
    else if (target !== undefined) {
      container.current
        ?.querySelector(`[data-repository-key="${target}"]`)
        ?.querySelector<HTMLElement>(
          'button[aria-label="Change repository"], input[role="combobox"]',
        )
        ?.focus();
    }
  });
  function addRepository() {
    const key = nextKey.current++;
    pendingFocus.current = key;
    setRows((current) => [...current, { key, repo: blankRepository }]);
  }
  function removeRepository(key: number) {
    pendingFocus.current = rows.find((row) => row.key !== key)?.key ?? "add";
    setRows((current) => current.filter((row) => row.key !== key));
  }
  return (
    <div ref={container} className="space-y-5">
      {!loading && !discoveryError && available.length === 0 && (
        <Alert>
          No repositories available. Choose repositories in GitHub access, then retry.{" "}
          <Button
            type="button"
            variant="link"
            onClick={() => {
              void loadRepositories(1);
            }}
          >
            Retry repositories
          </Button>
        </Alert>
      )}
      {discoveryError && (
        <Alert variant="destructive">
          {discoveryError}
          <Button
            type="button"
            variant="link"
            disabled={loading}
            onClick={() => {
              void loadRepositories(nextPage || 1);
            }}
          >
            Retry repository discovery
          </Button>
        </Alert>
      )}
      {nextPage > 0 && !discoveryError && (
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={() => {
            void loadRepositories(nextPage);
          }}
        >
          {loading ? "Loading repositories…" : "Load more repositories"}
        </Button>
      )}
      {rows.map(({ repo, key }, index) => (
        <FieldSet key={key} data-repository-key={key} className="gap-4">
          <legend className="sr-only">Repository {index + 1}</legend>

          <ProjectRepositoryPicker
            loading={loading}
            accessPath={accessURL ?? "#onboarding/github"}
            onRefresh={() => {
              void refreshRepositories();
            }}
            showAccess={false}
            required
            available={available}
            url={repo.url}
            onSelect={(url) => {
              const selected = available.find((r) => r.html_url === url);
              if (index === 0 && selected) onPrimarySelect?.(selected);
              setRows((current) =>
                current.map((row) =>
                  row.key === key
                    ? {
                        ...row,
                        repo: {
                          ...row.repo,
                          url,
                          baseBranch:
                            available.find((r) => r.html_url === url)?.default_branch ?? "",
                        },
                      }
                    : row,
                ),
              );
            }}
          />

          <input type="hidden" name="repository" value={repo.url} />
          {index === 0 && repo.url !== "" && children}
          <Collapsible hidden={repo.url === "" && rows.length === 1}>
            <CollapsibleTrigger
              render={<Button type="button" variant="ghost" size="sm" className="-ml-2" />}
            >
              Repository options
              <ChevronDownIcon aria-hidden="true" />
            </CollapsibleTrigger>

            <CollapsibleContent keepMounted className="space-y-4 data-open:pt-3">
              <FieldLabel className="w-full flex-col items-start">
                Base branch
                <Input
                  name="baseBranch"
                  className="mt-2"
                  value={repo.baseBranch}
                  onChange={(event) => {
                    const baseBranch = event.currentTarget.value;
                    setRows((current) =>
                      current.map((row) =>
                        row.key === key ? { ...row, repo: { ...row.repo, baseBranch } } : row,
                      ),
                    );
                  }}
                  maxLength={255}
                  placeholder="Repository default branch"
                />
              </FieldLabel>
              <FieldLabel className="w-full flex-col items-start">
                Repository role
                <NativeSelect
                  aria-label="Repository role"
                  name="role"
                  className="mt-2"
                  defaultValue={repo.role}
                >
                  <option value="core">Core</option>
                  <option value="extra">Extra</option>
                </NativeSelect>
              </FieldLabel>
              {index === rows.length - 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  ref={addButton}
                  disabled={rows.length >= 100}
                  onClick={addRepository}
                >
                  Add repository
                </Button>
              )}
              {rows.length > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  className="max-w-full justify-start text-left whitespace-normal"
                  onClick={() => {
                    removeRepository(key);
                  }}
                >
                  Remove{" "}
                  {repo.url
                    ? repo.url.replace("https://github.com/", "").replace(/\.git$/, "")
                    : "empty repository"}
                </Button>
              )}
            </CollapsibleContent>
          </Collapsible>
        </FieldSet>
      ))}
    </div>
  );
}

/** Reads the repositories and setup command submitted during onboarding. */
function readProject(fields: FormData) {
  const branches = texts(fields, "baseBranch");
  const roles = texts(fields, "role");
  return {
    name: text(fields, "name"),
    configuration: {
      repositories: texts(fields, "repository").map((url, i) => ({
        url,
        baseBranch: branches[i],
        role: roles[i],
      })),
      setupCommand: text(fields, "setupCommand"),
    },
  };
}

export function OnboardingProject({
  active,
  onReadyChange,
  onBusyChange,
  onCreated,
  onExpired,
}: {
  active: boolean;
  onReadyChange: (ready: boolean) => void;
  onBusyChange: (busy: boolean) => void;
  onCreated: (project: Project) => Promise<void>;
  onExpired: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [repositoryChosen, setRepositoryChosen] = useState(false);
  const nameEdited = useRef(false);
  async function save(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = readProject(new FormData(event.currentTarget));
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      await onCreated(await request(projectSchema, "onboarding/project", { method: "POST", body }));
    } catch (e) {
      setError(errorMessage(e, "Could not save project. Try again."));
      if (isExpired(e)) onExpired();
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }
  const nameField = (
    <SettingsGroup>
      <SettingsRow label="Project name" htmlFor="project-name">
        <Input
          id="project-name"
          name="name"
          value={name}
          onChange={(event) => {
            nameEdited.current = true;
            setName(event.currentTarget.value);
          }}
          maxLength={200}
          required
        />
      </SettingsRow>
    </SettingsGroup>
  );
  return (
    <section aria-label="Project">
      {error && (
        <Alert variant="destructive" role="alert" className="mt-5">
          {error}
        </Alert>
      )}
      <form
        id="onboarding-project"
        className="space-y-5"
        onSubmit={(event) => {
          void save(event);
        }}
      >
        <FieldSet disabled={busy}>
          <legend className="sr-only">Project settings</legend>

          <RepositoryFields
            active={active}
            onReadyChange={onReadyChange}
            onPrimarySelect={(repository) => {
              setRepositoryChosen(true);
              if (!nameEdited.current) {
                setName(repository.full_name.split("/").at(-1) ?? "");
              }
            }}
            repositories={[blankRepository]}
          >
            {nameField}
          </RepositoryFields>
          <Collapsible hidden={!repositoryChosen}>
            <CollapsibleTrigger
              render={<Button type="button" variant="ghost" size="sm" className="-ml-2" />}
            >
              Setup command
              <ChevronDownIcon aria-hidden="true" />
            </CollapsibleTrigger>

            <CollapsibleContent keepMounted className="data-open:pt-3">
              <div className="space-y-2">
                <FieldLabel htmlFor="project-setup-command">Setup command (optional)</FieldLabel>
                <TextareaPanel className="w-full">
                  <TextareaPanelInput
                    id="project-setup-command"
                    name="setupCommand"
                    className="min-h-28 font-mono"
                    maxLength={8192}
                  />
                </TextareaPanel>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </FieldSet>
      </form>
    </section>
  );
}
