import { useEffect, useState } from "react";
import { z } from "zod";

import { errorMessage, request } from "./request";

const branchesSchema = z.object({ branches: z.array(z.string()), nextPage: z.number().int() });

export function useRepositoryBranches(projectID: string | undefined, name: string) {
  const [branches, setBranches] = useState<string[]>([]);
  const [nextPage, setNextPage] = useState(projectID === undefined ? 0 : 1);
  const [loading, setLoading] = useState(projectID !== undefined);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(1);
  useEffect(() => {
    // GitHub branch discovery only accepts repositories saved in the project.
    if (projectID === undefined) return;
    const abort = new AbortController();
    async function load(id: string) {
      setLoading(true);
      setError("");
      try {
        const result = await request(
          branchesSchema,
          `projects/${encodeURIComponent(id)}/branches?repository=${encodeURIComponent(name)}&page=${page}`,
          { signal: abort.signal },
        );
        if (abort.signal.aborted) return;
        setBranches((previous) => [
          ...new Set([...(page === 1 ? [] : previous), ...result.branches]),
        ]);
        setNextPage(result.nextPage);
      } catch (e) {
        if (!abort.signal.aborted) setError(errorMessage(e, "Could not load branches. Try again."));
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }
    void load(projectID);
    return () => {
      abort.abort();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Revision explicitly retries a failed request.
  }, [projectID, name, page, revision]);
  return { branches, nextPage, loading, error, setRevision, setPage };
}
