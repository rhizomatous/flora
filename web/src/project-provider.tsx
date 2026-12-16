import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";

import { projectSummarySchema, type ProjectSummary } from "./project-schemas";
import { ProjectContext } from "./project-state";
import { errorMessage, isExpired, request } from "./request";

/** Keep the last project names visible across navigation, including while edits refresh. */
export function ProjectProvider({
  path,
  onExpired,
  children,
}: {
  path: string;
  onExpired: () => void;
  children: ReactNode;
}) {
  const [loaded, setLoaded] = useState<{ path: string; projects: ProjectSummary[] }>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const expire = useEffectEvent(onExpired);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const rows = await request(projectSummarySchema.array(), "projects");
        if (!active) return;
        setLoaded({ path, projects: rows });
        setError("");
      } catch (reason) {
        if (!active) return;
        setError(errorMessage(reason, "Could not load projects."));
        if (isExpired(reason)) expire();
      }
    }
    void load();
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Reload on explicit retries.
  }, [path, attempt]);

  const value = useMemo(
    () => ({
      projects: loaded?.projects,
      current: loaded?.path === path,
      error,
      retry: () => {
        setAttempt((current) => current + 1);
      },
    }),
    [loaded, path, error],
  );
  return <ProjectContext value={value}>{children}</ProjectContext>;
}
