import { useEffect, useState } from "react";

import { pinnedChats } from "./chat-organization";
import type { Chat } from "./chat-schemas";
import { chatStatus, chatStatuses } from "./chat-status";
import { useFolders } from "./folder-state";
import { useSidebarPreferences } from "./sidebar-preferences";
import { isChatSeen } from "./sidebar-status";

type Project = { id: string; name: string };

/** The sidebar and keyboard navigation share filters, sorting and collapsed groups. */
export function useSidebarChatGroups(
  projects: Project[],
  projectsReady: boolean,
  chats: Chat[] | undefined,
) {
  const [query, setQuery] = useState("");
  const [preferences, update] = useSidebarPreferences();
  const { collapsed, grouping, status, project: selectedProject, unread } = preferences;
  const { folders } = useFolders();
  const filter = query.trim().toLowerCase();
  const projectFilter =
    projectsReady && !projects.some((p) => p.id === selectedProject) ? "" : selectedProject;
  const activeFilters = status !== "all" || projectFilter !== "" || unread;
  useEffect(() => {
    if (!projectsReady || folders === undefined) return;
    const valid = new Set([
      "pinned",
      "all",
      ...projects.map((p) => p.id),
      ...folders.map((f) => `folder:${f.id}`),
      ...chatStatuses.map((s) => `status:${s.id}`),
    ]);
    const kept = collapsed.filter((id) => valid.has(id));
    if (kept.length !== collapsed.length || projectFilter !== selectedProject) {
      update({ collapsed: kept, project: projectFilter });
    }
  }, [projectsReady, projects, folders, collapsed, projectFilter, selectedProject, update]);
  const matches = (chat: Chat) =>
    chat.Archived !== true &&
    (status === "all" || chatStatus(chat).id === status) &&
    (!projectFilter || chat.ProjectID === projectFilter) &&
    (!unread || !isChatSeen(chat));
  const available = (chats ?? []).filter((chat) => matches(chat));
  const folderGroups = (folders ?? [])
    .map((folder) => ({
      project: { id: `folder:${folder.id}`, name: folder.name },
      folder,
      rows: available
        .filter(
          (chat) =>
            chat.Archived !== true &&
            (chat.PinnedAt ?? "") === "" &&
            chat.FolderID === folder.id &&
            (!filter ||
              `${chat.Title} ${chat.PublicID} ${folder.name} ${projects.find((p) => p.id === chat.ProjectID)?.name ?? ""}`
                .toLowerCase()
                .includes(filter)),
        )
        .toSorted((a, b) => b.UpdatedAt.localeCompare(a.UpdatedAt)),
    }))
    .filter(({ rows }) => (!filter && !activeFilters) || rows.length > 0);
  const projectGroups = projects
    .map((project) => ({
      project,
      rows: available
        .filter(
          (chat) =>
            chat.Archived !== true &&
            (chat.PinnedAt ?? "") === "" &&
            chat.ProjectID === project.id &&
            ((chat.FolderID ?? "") === "" ||
              folders?.some((folder) => folder.id === chat.FolderID) !== true) &&
            (!filter ||
              `${chat.Title} ${project.name} ${chat.PublicID}`.toLowerCase().includes(filter)),
        )
        .toSorted((a, b) => b.UpdatedAt.localeCompare(a.UpdatedAt)),
    }))
    .filter(({ rows }) => (!filter && !activeFilters) || rows.length > 0);
  const organizedGroups = [
    ...folderGroups,
    ...projectGroups.map((group) => ({ ...group, folder: undefined })),
  ];
  const unfiled = projectGroups
    .flatMap((group) => group.rows)
    .toSorted((a, b) => b.UpdatedAt.localeCompare(a.UpdatedAt));
  const groups =
    grouping === "project"
      ? organizedGroups
      : [
          ...folderGroups,
          ...(grouping === "none"
            ? [{ project: { id: "all", name: "All chats" }, rows: unfiled, folder: undefined }]
            : chatStatuses.map((s) => ({
                project: { id: `status:${s.id}`, name: s.label },
                rows: unfiled.filter((chat) => chatStatus(chat).id === s.id),
                folder: undefined,
              }))),
        ].filter(
          (group) =>
            group.rows.length > 0 || (!filter && !activeFilters && group.folder !== undefined),
        );
  const pinned = pinnedChats(available)
    .filter(
      (chat) =>
        !filter ||
        `${chat.Title} ${chat.PublicID} ${folders?.find((f) => f.id === chat.FolderID)?.name ?? ""} ${projects.find((project) => project.id === chat.ProjectID)?.name ?? ""}`
          .toLowerCase()
          .includes(filter),
    )
    .toSorted((a, b) => b.UpdatedAt.localeCompare(a.UpdatedAt));

  const expanded = (id: string) => !!filter || !collapsed.includes(id);
  const visible = [
    ...(expanded("pinned") ? pinned : []),
    ...groups.flatMap(({ project, rows }) => (expanded(project.id) ? rows : [])),
  ];
  return {
    query,
    setQuery,
    preferences,
    update,
    filter,
    projectFilter,
    activeFilters,
    pinned,
    groups,
    expanded,
    visible,
  };
}
