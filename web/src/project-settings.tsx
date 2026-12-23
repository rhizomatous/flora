import { useRef, useState } from "react";

import {
  Alert,
  Button,
  ChevronRightIcon,
  EditableText,
  FieldLabel,
  Heading,
  NativeSelect,
  Section,
  SectionHeader,
  SectionStack,
  SettingsGroup,
  SettingsRow,
  Text,
  TextareaPanel,
  TextareaPanelInput,
  XIcon,
} from "@flora/florets";

import { PageTopbar } from "./page-frame";
import { ProjectBranch } from "./project-branch";
import { projectSchema, type Project, type Repository } from "./project-schemas";
import { useProjects } from "./project-state";
import { RepositoryDialog } from "./repository-dialog";
import { errorMessage, isExpired, request } from "./request";
import { text } from "./ui";

export function ProjectSettings({
  project,
  onSaved,
  onExpired,
}: {
  project: Project;
  onSaved: (p: Project) => void;
  onExpired: () => void;
}) {
  const [repositories, setRepositories] = useState(project.configuration.repositories);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const { retry } = useProjects();
  const path = `projects/${encodeURIComponent(project.id)}`;
  const group = useRef<HTMLDivElement>(null);
  function update(rows: Repository[]) {
    setRepositories(rows);
    setSaved(false);
  }
  async function save(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const result = await request(projectSchema, path, {
        method: "PUT",
        body: {
          name: text(fields, "name"),
          configuration: { repositories, setupCommand: text(fields, "setupCommand") },
        },
      });
      setRepositories(result.configuration.repositories);
      onSaved(result);
      retry();
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e, "Could not save project."));
      if (isExpired(e)) onExpired();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTopbar>
        <Button size="sm" type="submit" form="project-settings" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
      </PageTopbar>
      <form
        id="project-settings"
        onSubmit={(event) => {
          void save(event);
        }}
        onChange={() => {
          setSaved(false);
        }}
      >
        <fieldset disabled={busy} className="min-w-0">
          <SectionStack>
            <Section>
              <EditableText
                label="Project name"
                name="name"
                variant="title"
                defaultValue={project.name}
                required
                maxLength={200}
              />
              {error && (
                <Alert role="alert" variant="destructive">
                  {error}
                </Alert>
              )}
              {saved && <Text role="status">Project saved.</Text>}
            </Section>
            <Section>
              <SectionHeader inset>
                <div ref={group} className="flex flex-wrap items-center justify-between gap-2">
                  <Heading level={2}>Repositories</Heading>
                  <RepositoryDialog
                    creating={false}
                    repositories={repositories}
                    onExpired={onExpired}
                    onAdd={(rows) => {
                      update([...repositories, ...rows]);
                    }}
                  />
                </div>
              </SectionHeader>
              <SettingsGroup>
                {repositories.map((repo, index) => {
                  function change(patch: Partial<Repository>) {
                    update(repositories.map((r) => (r === repo ? { ...r, ...patch } : r)));
                  }
                  const configured = project.configuration.repositories.some(
                    (r) => r.name === repo.name,
                  );
                  return (
                    <SettingsRow
                      key={repo.name}
                      label={<span className="break-all">{repo.name}</span>}
                      htmlFor={`role-${index}`}
                      className="flex-wrap gap-2 [&>div:first-child]:basis-28 [&>div:last-child]:max-w-full"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <ProjectBranch
                          projectID={configured ? project.id : undefined}
                          repo={repo}
                          onChange={(baseBranch) => {
                            change({ baseBranch });
                          }}
                        />
                        <NativeSelect
                          id={`role-${index}`}
                          width="content"
                          aria-label={`Role for ${repo.name}`}
                          value={repo.role}
                          onChange={(e) => {
                            change({ role: e.target.value === "extra" ? "extra" : "core" });
                          }}
                        >
                          <option value="core">Core</option>
                          <option value="extra">Extra</option>
                        </NativeSelect>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={`Remove ${repo.name}`}
                          disabled={repositories.length === 1}
                          onClick={() => {
                            update(repositories.filter((r) => r !== repo));
                            group.current?.querySelector("button")?.focus();
                          }}
                        >
                          <XIcon />
                        </Button>
                      </div>
                    </SettingsRow>
                  );
                })}
              </SettingsGroup>
            </Section>
            <Section>
              <SectionHeader inset>
                <FieldLabel htmlFor="project-setup-command">Setup command</FieldLabel>
              </SectionHeader>
              <TextareaPanel>
                <TextareaPanelInput
                  id="project-setup-command"
                  name="setupCommand"
                  className="min-h-28 font-mono"
                  defaultValue={project.configuration.setupCommand}
                  maxLength={8192}
                />
              </TextareaPanel>
            </Section>
            <Section>
              <SettingsGroup>
                <a
                  href={`#${path}/environment`}
                  className="flex min-h-12 items-center justify-between gap-4 px-4 py-3 text-sm hover:bg-control-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  Environment variables
                  <ChevronRightIcon className="size-4 text-muted-foreground" />
                </a>
              </SettingsGroup>
            </Section>
          </SectionStack>
        </fieldset>
      </form>
    </>
  );
}
