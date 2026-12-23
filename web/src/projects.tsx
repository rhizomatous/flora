import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  Alert,
  ButtonLink,
  Item,
  ItemContent,
  ItemTitle,
  ItemActions,
  Link,
  ListGroup,
  Text,
} from "@flora/florets";

import { EnvironmentEditor } from "./environment";
import { ListPage, ListEmpty, ListFilters } from "./list-page";
import { PageTitle, PageTopbar } from "./page-frame";
import { projectSchema, type Project } from "./project-schemas";
import { ProjectSettings } from "./project-settings";
import { RepositoryDialog } from "./repository-dialog";
import { errorMessage, isExpired, request } from "./request";

type Props = { path: string; onExpired: () => void };
export function Projects({ path, onExpired }: Props) {
  const [list, setList] = useState<Project[]>();
  const [project, setProject] = useState<Project>();
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const id = path.startsWith("projects/") ? path.slice(9).replace(/\/environment$/, "") : "";
  const collection = id === "" || id === "new";
  const expire = useEffectEvent(onExpired);
  useEffect(() => {
    heading.current?.focus();
    let alive = true;
    async function load() {
      try {
        if (collection) {
          const rows = await request(projectSchema.array(), "projects");
          if (alive) setList(rows);
        } else {
          const row = await request(projectSchema, `projects/${encodeURIComponent(id)}`);
          if (alive) setProject(row);
        }
      } catch (e) {
        if (!alive) return;
        setError(errorMessage(e, "Could not load projects."));
        if (isExpired(e)) expire();
      }
    }
    void load();
    return () => {
      alive = false;
    };
  }, [id, collection]);
  if (collection) {
    return <ProjectList path={path} list={list} error={error} onExpired={onExpired} />;
  }
  const environment = path.endsWith("/environment");
  const url = `projects/${encodeURIComponent(id)}`;
  const title = project?.name ?? "Project";
  return (
    <section aria-labelledby="projects-heading">
      <PageTopbar>
        <PageTitle
          id="projects-heading"
          tabIndex={-1}
          ref={heading}
          parents={
            environment
              ? [{ label: title, href: `#${url}` }]
              : [{ label: "Projects", href: "#projects" }]
          }
        >
          {environment ? "Environment variables" : title}
        </PageTitle>
        {project && !environment && (
          <ButtonLink
            size="sm"
            variant="outline"
            href={`#chats/new?project=${encodeURIComponent(id)}`}
          >
            Start chat
          </ButtonLink>
        )}
      </PageTopbar>
      {error && (
        <Alert role="alert" variant="destructive">
          {error}
        </Alert>
      )}
      {!project && !error && <Text role="status">Loading project…</Text>}
      {project &&
        (environment ? (
          <EnvironmentEditor path={`${url}/environment`} title="Project variables" />
        ) : (
          <ProjectSettings project={project} onSaved={setProject} onExpired={onExpired} />
        ))}
    </section>
  );
}

function ProjectList({
  path,
  onExpired,
  list,
  error,
}: Props & { list: Project[] | undefined; error: string }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "multiple">("all");
  const needle = query.trim().toLowerCase();
  const visible = list?.filter(
    (p) =>
      (filter === "all" || p.configuration.repositories.length > 1) &&
      [p.name, ...p.configuration.repositories.map((r) => r.name)].some((name) =>
        name.toLowerCase().includes(needle),
      ),
  );
  return (
    <ListPage
      title="Projects"
      searchLabel="Search projects"
      searchPlaceholder="Search projects or repositories"
      closeSearchLabel="Close project search"
      query={query}
      onQueryChange={setQuery}
      actions={
        <RepositoryDialog creating initialOpen={path === "projects/new"} onExpired={onExpired} />
      }
      filters={
        list &&
        list.some((p) => p.configuration.repositories.length > 1) && (
          <ListFilters
            label="Repositories"
            options={[
              { id: "all", label: "All" },
              { id: "multiple", label: "Multiple repositories" },
            ]}
            value={filter}
            onChange={setFilter}
          >
            {null}
          </ListFilters>
        )
      }
    >
      {error && (
        <Alert role="alert" variant="destructive">
          {error}
        </Alert>
      )}
      {!list && !error && <ListEmpty>Loading projects…</ListEmpty>}
      {visible?.length === 0 && (
        <ListEmpty>
          {list && list.length > 0 ? "No matching projects" : "No projects yet"}
        </ListEmpty>
      )}
      {visible && visible.length > 0 && (
        <ListGroup label="Projects" count={visible.length} listLabel="Projects">
          {visible.map((p) => {
            const id = encodeURIComponent(p.id);
            const names = p.configuration.repositories.map((r) => r.name).join(", ");
            return (
              <Item key={p.id} size="list" render={<li />}>
                <ItemContent className="min-w-0">
                  <ItemTitle>
                    <Link href={`#projects/${id}`}>{p.name}</Link>
                  </ItemTitle>
                  <span className="truncate text-xs text-muted-foreground" title={names}>
                    {names}
                  </span>
                </ItemContent>
                <ItemActions className="shrink-0 gap-2">
                  <ButtonLink variant="ghost" size="sm" href={`#chats/new?project=${id}`}>
                    Start chat
                  </ButtonLink>
                  <ButtonLink variant="ghost" size="sm" href={`#projects/${id}`}>
                    Settings
                  </ButtonLink>
                </ItemActions>
              </Item>
            );
          })}
        </ListGroup>
      )}
    </ListPage>
  );
}
