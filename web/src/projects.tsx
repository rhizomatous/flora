import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  Alert,
  Button,
  ButtonLink,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  ChevronDownIcon,
  ChevronRightIcon,
  Heading,
  Section,
  SectionHeader,
  SectionStack,
  TextareaPanel,
  TextareaPanelInput,
  FieldLabel,
  FieldSet,
  Input,
  Link,
  NativeSelect,
  SettingsGroup,
  SettingsRow,
  Text,
} from "@flora/florets";

import { EnvironmentEditor } from "./environment";
import { connectionSchema, repositoryPageSchema, type GitHubRepository } from "./github-schemas";
import { PageTitle, PageTopbar } from "./page-frame";
import { ProjectRepositoryPicker } from "./project-repository-picker";
import { projectSchema, type Project, type Repository } from "./project-schemas";
import { errorMessage, isExpired, request } from "./request";
import { text, texts } from "./ui";

const blankRepository: Repository = { name: "", url: "", baseBranch: "", role: "core" };

function RepositoryFields({
  repositories,
  compact = false,
  onPrimarySelect,
  onReadyChange,
  children,
  active = true,
}: {
  active?: boolean;
  children?: ReactNode;
  onReadyChange?: (ready: boolean) => void;
  repositories: Repository[];
  compact?: boolean;
  onPrimarySelect?: (repository: GitHubRepository) => void;
}) {
  const [rows, setRows] = useState(() => repositories.map((repo, key) => ({ repo, key })));
  const ready = rows.length > 0 && rows.every(({ repo }) => repo.url !== "");
  useEffect(() => {
    onReadyChange?.(ready);
  }, [ready, onReadyChange]);
  const nextKey = useRef(rows.length);
  const [accessURL, setAccessURL] = useState<string>();
  const [available, setAvailable] = useState<GitHubRepository[]>([]);
  const [nextPage, setNextPage] = useState(1);
  const [discoveryError, setDiscoveryError] = useState("");
  const [loading, setLoading] = useState(true);
  async function loadRepositories(page: number) {
    setLoading(true);
    try {
      const result = await request(repositoryPageSchema, `github/repositories?page=${page}`);
      setAvailable((current) =>
        page === 1 ? result.repositories : [...current, ...result.repositories],
      );
      setNextPage(result.nextPage);
      setDiscoveryError("");
    } catch (e) {
      setDiscoveryError(errorMessage(e, "Could not load repositories."));
    } finally {
      setLoading(false);
    }
  }
  async function loadAccess() {
    try {
      const connection = await request(connectionSchema, "github/connection");
      const installation = connection.installations.find(
        (item) => item.id === connection.installationID,
      );
      setAccessURL(
        installation?.html_url ??
          (connection.slug
            ? `https://github.com/apps/${encodeURIComponent(connection.slug)}/installations/new`
            : undefined),
      );
    } catch {
      setAccessURL(undefined);
    }
  }
  async function refreshRepositories() {
    await Promise.all([loadRepositories(1), loadAccess()]);
  }
  const discover = useEffectEvent(refreshRepositories);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Repository state updates after the discovery request resolves.
    if (active) void discover();
  }, [active]);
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
          compact
            ? 'button[aria-label="Change repository"], input[role="combobox"]'
            : 'input[name="repository"]',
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
    pendingFocus.current = compact ? (rows.find((row) => row.key !== key)?.key ?? "add") : "add";
    setRows((current) => current.filter((row) => row.key !== key));
  }
  return (
    <div ref={container} className="space-y-5">
      {compact && !loading && !discoveryError && available.length === 0 && (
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
              setLoading(true);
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
            setLoading(true);
            void loadRepositories(nextPage);
          }}
        >
          {loading ? "Loading repositories…" : "Load more repositories"}
        </Button>
      )}
      {rows.map(({ repo, key }, index) => (
        <FieldSet
          key={key}
          data-repository-key={key}
          className={compact ? "gap-4" : "space-y-4 rounded-md border border-border p-4"}
        >
          <legend className={compact ? "sr-only" : "px-1 text-sm font-medium"}>
            Repository {index + 1}
          </legend>
          {(compact || available.length > 0) && (
            <ProjectRepositoryPicker
              loading={loading}
              accessPath={accessURL ?? (compact ? "#onboarding/github" : "#connections/github")}
              onRefresh={() => {
                void refreshRepositories();
              }}
              showAccess={!compact}
              required={compact}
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
          )}
          {compact ? (
            <input type="hidden" name="repository" value={repo.url} />
          ) : (
            <FieldLabel className="w-full flex-col items-start">
              GitHub repository
              <Input
                name="repository"
                className="mt-2"
                value={repo.url}
                onChange={(event) => {
                  const { value } = event.currentTarget;
                  setRows((current) =>
                    current.map((row) =>
                      row.key === key ? { ...row, repo: { ...row.repo, url: value } } : row,
                    ),
                  );
                }}
                placeholder="owner/repository"
                required
                maxLength={300}
              />
            </FieldLabel>
          )}
          {index === 0 && repo.url !== "" && children}
          <Collapsible
            defaultOpen={!compact}
            hidden={compact && repo.url === "" && rows.length === 1}
          >
            {compact && (
              <CollapsibleTrigger
                render={<Button type="button" variant="ghost" size="sm" className="-ml-2" />}
              >
                Repository options
                <ChevronDownIcon aria-hidden="true" />
              </CollapsibleTrigger>
            )}
            <CollapsibleContent
              keepMounted
              className={compact ? "space-y-4 data-open:pt-3" : "space-y-4"}
            >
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
              {compact && index === rows.length - 1 && (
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
      {!compact && (
        <Button
          variant="link"
          size="sm"
          type="button"
          ref={addButton}
          data-add-repository
          className="text-sm text-foreground"
          disabled={rows.length >= 100}
          onClick={addRepository}
        >
          Add repository
        </Button>
      )}
    </div>
  );
}

/** Reads the project payload that the create and update endpoints accept. */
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

// The parent keys this component by path, so state starts empty for each route.
export function Projects({
  path,
  onExpired,
  embedded = false,
  onCreated,
  onBusyChange,
  onReadyChange,
  active = true,
}: {
  active?: boolean;
  path: string;
  onExpired: () => void;
  embedded?: boolean;
  onCreated?: (project: Project) => Promise<void>;
  onBusyChange?: (busy: boolean) => void;
  onReadyChange?: (ready: boolean) => void;
}) {
  const [list, setList] = useState<Project[]>();
  const [project, setProject] = useState<Project>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const [name, setName] = useState("");
  const [repositoryChosen, setRepositoryChosen] = useState(false);
  const nameEdited = useRef(false);
  const environmentPage = path.endsWith("/environment");
  const id = path.startsWith("projects/") ? path.slice(9).replace(/\/environment$/, "") : "";
  const creating = id === "new";
  const expire = useEffectEvent(onExpired);

  useEffect(() => {
    if (!embedded) heading.current?.focus();
    if (creating) return;
    let alive = true;
    const load = async () => {
      try {
        if (id === "") {
          const projects = await request(projectSchema.array(), "projects");
          if (alive) setList(projects);
        } else {
          const loaded = await request(projectSchema, `projects/${encodeURIComponent(id)}`);
          if (alive) setProject(loaded);
        }
      } catch (e) {
        if (!alive) return;
        setError(errorMessage(e, "Could not load projects. Try again."));
        if (isExpired(e)) expire();
      }
    };
    void load();
    return () => {
      alive = false;
    };
  }, [id, creating, embedded]);

  async function save(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = readProject(new FormData(event.currentTarget));
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    setNotice("");
    try {
      let savePath = `projects/${encodeURIComponent(id)}`;
      if (creating) savePath = embedded ? "onboarding/project" : "projects";
      const saved = await request(projectSchema, savePath, {
        method: creating ? "POST" : "PUT",
        body: payload,
      });
      setProject(saved);
      setRevision((value) => value + 1);
      if (creating && onCreated) await onCreated(saved);
      else if (creating) window.location.hash = `projects/${saved.id}`;
      else setNotice("Project saved.");
    } catch (e) {
      setError(errorMessage(e, "Could not save project. Try again."));
      if (isExpired(e)) onExpired();
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  let title = "Project settings";
  if (creating) title = "Connect project";
  else if (id !== "") title = project?.name ?? "Project";
  let submitLabel = creating ? "Validate and connect" : "Validate and save";
  if (busy) submitLabel = "Validating…";

  const nameField = (
    <SettingsGroup>
      <SettingsRow label="Project name" htmlFor="project-name">
        <Input
          id="project-name"
          name="name"
          value={creating ? name : undefined}
          defaultValue={creating ? undefined : project?.name}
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
  if (environmentPage) {
    return (
      <section aria-labelledby="projects-heading">
        <PageTopbar>
          <PageTitle
            parents={[
              { label: project?.name ?? "Project", href: `#projects/${encodeURIComponent(id)}` },
            ]}
            id="projects-heading"
            ref={heading}
            tabIndex={-1}
          >
            Environment variables
          </PageTitle>
        </PageTopbar>
        <SectionStack>
          {error && (
            <Alert variant="destructive" role="alert">
              {error}
            </Alert>
          )}
          {project && (
            <EnvironmentEditor
              path={`projects/${encodeURIComponent(project.id)}/environment`}
              title="Project variables"
            />
          )}
          {!project && !error && <Text role="status">Loading project…</Text>}
        </SectionStack>
      </section>
    );
  }
  return (
    <section
      aria-labelledby={embedded ? undefined : "projects-heading"}
      aria-label={embedded ? "Project" : undefined}
    >
      {!embedded && (
        <PageTopbar>
          <PageTitle
            parents={id === "" ? [] : [{ label: "Projects", href: "#projects" }]}
            id="projects-heading"
            ref={heading}
            tabIndex={-1}
          >
            {title}
          </PageTitle>
          {id === "" && (
            <ButtonLink href="#projects/new" size="sm" className="shrink-0">
              Connect project
            </ButtonLink>
          )}
        </PageTopbar>
      )}
      {id === "" && (
        <Text tone="muted" className="mt-2">
          Manage each project’s GitHub repositories and setup command.
        </Text>
      )}
      {project && (
        <Link
          className="mt-4 inline-block text-sm"
          href={`#chats/new?project=${encodeURIComponent(project.id)}`}
        >
          Start chat
        </Link>
      )}
      {error !== "" && (
        <Alert variant="destructive" role="alert" className="mt-5">
          {error}
        </Alert>
      )}
      {notice !== "" && (
        <Alert role="status" className="mt-5">
          {notice}
        </Alert>
      )}
      {list &&
        (list.length > 0 ? (
          <SettingsGroup className="mt-5">
            <ul className="divide-y divide-border">
              {list.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0">
                    <Link className="text-sm font-medium" href={`#projects/${p.id}`}>
                      {p.name}
                    </Link>
                    <ul className="mt-0.5 space-y-0.5 text-xs break-words text-muted-foreground">
                      {p.configuration.repositories.map((repo) => (
                        <li key={repo.name}>
                          {repo.url.replace("https://github.com/", "")}, Branch: {repo.baseBranch},{" "}
                          {repo.role === "core" ? "Available at startup" : "Fetched on demand"}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex shrink-0 items-center gap-3 text-xs">
                    <Link href={`#chats/new?project=${encodeURIComponent(p.id)}`}>Start chat</Link>
                    <Link href={`#projects/${p.id}`}>Edit settings</Link>
                  </div>
                </li>
              ))}
            </ul>
          </SettingsGroup>
        ) : (
          <Text tone="muted" className="mt-6">
            No projects yet. Connect a GitHub repository to get started.
          </Text>
        ))}
      {!creating && !project && !list && error === "" && (
        <Text tone="muted" role="status" className="mt-6">
          Loading…
        </Text>
      )}
      {(creating || project) && (
        <form
          key={`${project?.id ?? "new"}-${revision}`}
          id={embedded ? "onboarding-project" : undefined}
          className={embedded ? "space-y-5" : "mt-8 space-y-6"}
          onSubmit={(event) => {
            void save(event);
          }}
        >
          <FieldSet disabled={busy}>
            <legend className="sr-only">Project settings</legend>
            {!embedded && nameField}
            <RepositoryFields
              compact={embedded}
              active={active}
              {...(onReadyChange ? { onReadyChange } : {})}
              onPrimarySelect={(repository) => {
                setRepositoryChosen(true);
                if (creating && !nameEdited.current) {
                  setName(repository.full_name.split("/").at(-1) ?? "");
                }
              }}
              repositories={project?.configuration.repositories ?? [blankRepository]}
            >
              {embedded && nameField}
            </RepositoryFields>
            <Collapsible defaultOpen={!embedded} hidden={embedded && !repositoryChosen}>
              {embedded && (
                <CollapsibleTrigger
                  render={<Button type="button" variant="ghost" size="sm" className="-ml-2" />}
                >
                  Setup command
                  <ChevronDownIcon aria-hidden="true" />
                </CollapsibleTrigger>
              )}
              <CollapsibleContent keepMounted className={embedded ? "data-open:pt-3" : undefined}>
                <div className="space-y-2">
                  <FieldLabel htmlFor="project-setup-command">Setup command (optional)</FieldLabel>
                  <TextareaPanel className="w-full">
                    <TextareaPanelInput
                      id="project-setup-command"
                      name="setupCommand"
                      className="min-h-28 font-mono"
                      defaultValue={project?.configuration.setupCommand}
                      maxLength={8192}
                      aria-describedby={embedded ? undefined : "setup-help"}
                    />
                  </TextareaPanel>
                </div>
              </CollapsibleContent>
            </Collapsible>
            {!embedded && (
              <Text tone="muted" id="setup-help">
                Each setup attempt uses the current command, including retries in existing chats.
              </Text>
            )}
          </FieldSet>
          {!embedded && (
            <Button type="submit" disabled={busy}>
              {submitLabel}
            </Button>
          )}
        </form>
      )}
      {project && (
        <SectionStack className="mt-10 sm:mt-12">
          <Section>
            <SectionHeader inset>
              <Heading level={2}>Context</Heading>
            </SectionHeader>
            <SettingsGroup>
              <a
                href={`#projects/${encodeURIComponent(project.id)}/environment`}
                className="flex min-h-12 items-center justify-between gap-4 px-4 py-3 text-sm hover:bg-control-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                Environment variables
                <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground" />
              </a>
            </SettingsGroup>
          </Section>
        </SectionStack>
      )}
    </section>
  );
}
