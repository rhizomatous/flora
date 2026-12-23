import { useState, useEffect, useEffectEvent } from "react";

import { connectionSchema, repositoryPageSchema, type GitHubRepository } from "./github-schemas";
import { errorMessage, request } from "./request";

export function useRepositories(active = true) {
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
  return {
    accessURL,
    available,
    nextPage,
    discoveryError,
    loading,
    loadRepositories,
    refreshRepositories,
  };
}
