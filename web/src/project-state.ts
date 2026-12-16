import { createContext, useContext } from "react";

import type { ProjectSummary } from "./project-schemas";

export const ProjectContext = createContext<{
  projects: ProjectSummary[] | undefined;
  current: boolean;
  error: string;
  retry: () => void;
} | null>(null);

export function useProjects() {
  const value = useContext(ProjectContext);
  if (!value) throw new Error("Project summaries require ProjectProvider.");
  return value;
}
