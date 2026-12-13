import { useRef, useState, type SubmitEvent } from "react";
import { z } from "zod";

import {
  Button,
  DropdownButton,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  InboxIcon,
  KeyRoundIcon,
  PlusIcon,
  PuzzleIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
} from "@flora/florets";

import { ChatBranchPicker } from "./chat-branch-picker";
import { ChatEnvironmentPicker, type ImageChoice } from "./chat-environment-picker";
import { Composer } from "./composer";
import { EnvironmentDialog } from "./environment-dialog";
import type { EnvironmentChange } from "./environment-import";

const environmentDrafts = new Map<string, EnvironmentChange[]>();

const overridesSchema = z.record(z.string(), z.string());

/** Keep explicit choices with the draft. Discovery can finish after Send,
 * so its result must never change the identity of a retried request. */
function useChatEnvironment(projectID: string) {
  const key = `flora-image:${projectID}`;
  const [choice, setChoice] = useState<ImageChoice | null>(() => {
    try {
      const saved = sessionStorage.getItem(key);
      if (saved === "default" || saved === "devcontainer") return saved;
    } catch {
      /* Storage may be disabled. */
    }
    return null;
  });

  const [overrides, setOverrides] = useState<Record<string, string>>(() => {
    try {
      return overridesSchema.parse(
        JSON.parse(sessionStorage.getItem(`flora-branches:${projectID}`) ?? "{}"),
      );
    } catch {
      return {};
    }
  });

  function choose(value: ImageChoice | null) {
    setChoice(value);
    try {
      if (value) sessionStorage.setItem(key, value);
      else sessionStorage.removeItem(key);
    } catch {
      /* Storage may be disabled. */
    }
  }

  function saveBranches(next: Record<string, string>) {
    // The next branch may have no devcontainer. An opt-out applies to either branch.
    if (choice === "devcontainer") choose(null);
    setOverrides(next);
    try {
      sessionStorage.setItem(`flora-branches:${projectID}`, JSON.stringify(next));
    } catch {
      /* Storage may be disabled. */
    }
  }
  return { branches: overrides, saveBranches, choice, choose };
}

export type ComposerProject = { id: string; name: string };

/** Keeps project drafts and submits the first message with runtime overrides. */
export function NewChatComposer({
  projects,
  selectedProject,
  onProjectChange,
  onBranchesChange,
  busy,
  onSend,
}: {
  projects: ComposerProject[];
  selectedProject: ComposerProject | undefined;
  onProjectChange: (id: string) => void;
  onBranchesChange: () => void;
  busy: boolean;
  onSend: (event: SubmitEvent<HTMLFormElement>) => void;
}) {
  const [message, setMessage] = useState(() => {
    try {
      return sessionStorage.getItem(`flora-draft:new:${selectedProject?.id ?? ""}`) ?? "";
    } catch {
      return "";
    }
  });
  const [environmentOpen, setEnvironmentOpen] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const scope = selectedProject?.id ?? "";
  const { branches, saveBranches, choice, choose } = useChatEnvironment(scope);
  const [environment, setEnvironment] = useState<EnvironmentChange[]>(
    () => environmentDrafts.get(scope) ?? [],
  );
  function editEnvironment(changes: EnvironmentChange[]) {
    setEnvironment(changes);
    environmentDrafts.set(scope, changes);
  }
  const [search, setSearch] = useState("");
  const [projectOpen, setProjectOpen] = useState(false);
  const settingsNavigated = useRef(false);
  return (
    <form
      onSubmit={onSend}
      onReset={() => {
        setMessage("");
        setEnvironment([]);
        environmentDrafts.delete(scope);
        try {
          sessionStorage.removeItem(`flora-draft:new:${selectedProject?.id ?? ""}`);
        } catch {
          // Storage may be disabled.
        }
      }}
      className="chat-composer new-chat-composer"
    >
      <input type="hidden" name="environment" value={JSON.stringify(environment)} />
      <EnvironmentDialog
        open={environmentOpen}
        onOpenChange={setEnvironmentOpen}
        path={`projects/${encodeURIComponent(scope)}/environment/effective`}
        projectPath={`projects/${encodeURIComponent(scope)}/environment`}
        draft={environment}
        onDraft={editEnvironment}
        finalFocus={settingsButton}
      />
      <div className="composer-topbar">
        <input type="hidden" name="project" value={selectedProject?.id ?? ""} />
        <DropdownMenu
          search={{
            label: "Search projects",
            placeholder: "Search projects",
            query: search,
            onQueryChange: setSearch,
            emptyText: "No projects found.",
          }}
          open={projectOpen}
          onOpenChange={(open) => {
            setProjectOpen(open);
            if (!open) setSearch("");
          }}
        >
          <DropdownMenuTrigger
            render={
              <DropdownButton
                type="button"
                variant="tertiary"
                size="compact"
                className="composer-project max-w-[180px] min-w-0 flex-[0_1_auto] justify-start!"
                disabled={busy}
                aria-label={`Project: ${selectedProject?.name ?? ""}`}
              >
                <InboxIcon />
                <span className="florets-control-label truncate">{selectedProject?.name}</span>
              </DropdownButton>
            }
          />
          <DropdownMenuContent
            align="start"
            className="composer-menu composer-project-menu w-60! max-w-[calc(100vw-24px)] gap-0 overflow-hidden p-0!"
            aria-label="Choose project"
          >
            <DropdownMenuGroup>
              {projects.map((project) => (
                <DropdownMenuItem
                  value={project.id}
                  keywords={[project.name]}
                  key={project.id}
                  data-checked={selectedProject?.id === project.id}
                  onSelect={() => {
                    onProjectChange(project.id);
                    setProjectOpen(false);
                    setSearch("");
                  }}
                >
                  <InboxIcon />
                  <span className="min-w-0 flex-1 truncate">{project.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                value="new-project"
                keywords={["New project"]}
                onSelect={() => {
                  window.location.hash = "projects/new";
                }}
              >
                <PlusIcon />
                <span>New project</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                value="manage-projects"
                keywords={["Manage projects"]}
                onSelect={() => {
                  window.location.hash = "projects";
                }}
              >
                <Settings2Icon />
                <span>Manage projects</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {choice && <input type="hidden" name="agentImage" value={choice} />}
        <ChatBranchPicker
          projectID={scope}
          disabled={busy}
          overrides={branches}
          onChange={(next) => {
            saveBranches(next);
            onBranchesChange();
          }}
        />
        <ChatEnvironmentPicker
          key={JSON.stringify(branches)}
          projectID={scope}
          branches={branches}
          selected={choice ?? "devcontainer"}
          onChange={choose}
          disabled={busy}
        />
      </div>
      <Composer
        id="new-chat-message"
        label="Message"
        message={message}
        onChange={(value) => {
          setMessage(value);
          try {
            sessionStorage.setItem(`flora-draft:new:${selectedProject?.id ?? ""}`, value);
          } catch {
            // Storage may be disabled.
          }
        }}
        draftScope={`new:${selectedProject?.id ?? ""}`}
        projectID={selectedProject?.id ?? ""}
        disabled={busy}
        canSend={!busy}
        sendLabel={busy ? "Starting chat" : "Start chat"}
        settings={
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-compact"
                  ref={settingsButton}
                  aria-label="Chat settings"
                  disabled={busy}
                >
                  <SlidersHorizontalIcon />
                </Button>
              }
            />
            <DropdownMenuContent
              align="start"
              side="top"
              className="composer-menu w-60! max-w-[calc(100vw-24px)]"
              finalFocus={() => {
                const restore = !settingsNavigated.current;
                settingsNavigated.current = false;
                return restore;
              }}
            >
              <DropdownMenuItem
                onClick={() => {
                  setEnvironmentOpen(true);
                }}
              >
                <KeyRoundIcon />
                Environment variables
              </DropdownMenuItem>
              <DropdownMenuItem
                nativeButton={false}
                onClick={() => {
                  settingsNavigated.current = true;
                }}
                render={
                  <a href="#mcps">
                    <PuzzleIcon />
                    MCP servers
                  </a>
                }
              />
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
    </form>
  );
}
