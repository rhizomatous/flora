/* oxlint-disable import/max-dependencies -- Workspace navigation shares chat groups and keyboard commands with the palette. */
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

import {
  Button,
  Text,
  FlowerMark,
  Sidebar as NavigationSidebar,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarTrigger,
  Tooltip,
  TooltipTrigger,
  SearchIcon,
  SquarePenIcon,
  ListIcon,
  GitPullRequestIcon,
  Repeat2Icon,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from "@flora/florets";

import type { Chat } from "./chat-schemas";
import { CommandPalette } from "./command-palette";
import { ConnectionIndicator } from "./connection-indicator";
import { projectSummarySchema, type ProjectSummary } from "./project-schemas";
import { errorMessage, isExpired, request } from "./request";
import { ShortcutHint, ShortcutTooltip } from "./shortcut-controls";
import { shortcuts, ariaShortcut } from "./shortcuts";
import { useSidebarChatGroups } from "./sidebar-chat-groups";
import { SidebarChats } from "./sidebar-chats";

/** Keeps project navigation beside every workspace view, using the shared live chat feed. */
export function Sidebar({
  path,
  chats,
  connectionLabel,
  chatsUnavailable,
  onExpired,
  children,
}: {
  path: string;
  chats: Chat[] | undefined;
  connectionLabel: string;
  chatsUnavailable: boolean;
  onExpired: () => void;
  children: ReactNode;
}) {
  const [searching, setSearching] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectsReady, setProjectsReady] = useState(false);
  const [error, setError] = useState("");
  const { open, isMobile, openMobile, setOpenMobile } = useSidebar();
  const sidebarVisible = isMobile ? openMobile : open;
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const openedPath = useRef<string | undefined>(undefined);
  const skipToContent = useRef(false);
  const navigationTarget = useRef<string | null>(null);
  useEffect(() => {
    if (openMobile && openedPath.current === undefined) openedPath.current = path;
  }, [openMobile, path]);
  const [retry, setRetry] = useState(0);
  const expire = useEffectEvent(onExpired);
  useEffect(() => {
    if (
      openedPath.current !== undefined &&
      new URLSearchParams(path.split("?")[1]).has("subagent")
    ) {
      navigationTarget.current =
        '.chat-main-pane .chat-subagent-tab [role="tab"][aria-selected="true"]';
    }
    setOpenMobile(false);
  }, [path, setOpenMobile]);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const rows = await request(projectSummarySchema.array(), "projects");
        if (active) {
          setProjects(rows);
          setProjectsReady(true);
          setError("");
        }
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
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Reload after project edits and explicit retries.
  }, [path, retry]);

  const list = useSidebarChatGroups(projects, projectsReady, chats);

  // The mobile sheet unmounts when closed. Keep the keyboard shortcut available on the canvas.
  const palette = (
    <CommandPalette
      visibleChats={list.visible}
      path={path}
      chats={chats}
      projects={projects}
      onExpired={onExpired}
      focusView={(selector) => {
        if (openMobile) {
          navigationTarget.current = selector;
          setOpenMobile(false);
        } else {
          requestAnimationFrame(() => {
            document.querySelector<HTMLElement>(selector)?.focus();
          });
        }
      }}
    />
  );
  return (
    <>
      {isMobile && !openMobile && palette}
      {(!isMobile || !openMobile) && (
        <Tooltip>
          <SidebarTrigger
            render={<TooltipTrigger />}
            aria-keyshortcuts={ariaShortcut(shortcuts.sidebar.binding)}
            aria-label="Menu"
            aria-expanded={isMobile ? openMobile : open}
            data-expanded={!isMobile && open}
            className="sidebar-floating-toggle"
          />
          <ShortcutTooltip shortcut={shortcuts.sidebar} />
        </Tooltip>
      )}
      {!sidebarVisible && connectionLabel && (
        <div className="sidebar-floating-connection">
          <ConnectionIndicator label={connectionLabel} />
        </div>
      )}
      <NavigationSidebar
        variant="inset"
        className="flora-navigation p-0"
        mobileInitialFocus={() => mobileToggle.current}
        mobileFinalFocus={() => {
          // A destination heading may mount while the sheet still traps focus.
          const navigated = skipToContent.current || openedPath.current !== path;
          skipToContent.current = false;
          openedPath.current = undefined;
          const selector = navigationTarget.current;
          navigationTarget.current = null;
          if (selector !== null) {
            const target = document.querySelector<HTMLElement>(selector);
            if (target) return target;
          }
          const target = navigated
            ? document.querySelector<HTMLElement>('#main-content h1[tabindex="-1"]')
            : document.querySelector<HTMLElement>('[data-slot="sidebar-trigger"]');
          return target ?? document.querySelector<HTMLElement>("#main-content");
        }}
      >
        <nav
          data-density="compact"
          aria-label="Main"
          className="flora-sidebar flex min-h-0 flex-1 flex-col"
        >
          <SidebarHeader>
            <a
              href="#main-content"
              className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:bg-surface-shell focus:p-2"
              onClick={(event) => {
                event.preventDefault();
                skipToContent.current = openMobile;
                setOpenMobile(false);
                document.querySelector<HTMLElement>("#main-content")?.focus();
              }}
            >
              Skip to content
            </a>
            <div className="sidebar-brand-row flex h-(--topbar-height) items-center pl-2">
              <a
                href="#chats/new"
                aria-label="Flora home"
                className="inline-flex rounded-md focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => {
                  setOpenMobile(false);
                }}
              >
                <FlowerMark className="-ml-0.5 text-2xl" />
              </a>
              <div className="ml-2">
                <ConnectionIndicator label={sidebarVisible ? connectionLabel : ""} />
              </div>
              <div className="sidebar-brand-actions ml-auto flex">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Search sidebar chats"
                  onClick={() => {
                    setSearching(true);
                  }}
                >
                  <SearchIcon />
                </Button>
                {isMobile ? (
                  <Tooltip>
                    <SidebarTrigger
                      ref={mobileToggle}
                      render={<TooltipTrigger />}
                      aria-keyshortcuts={ariaShortcut(shortcuts.sidebar.binding)}
                      aria-label="Toggle Sidebar"
                    />
                    <ShortcutTooltip shortcut={shortcuts.sidebar} />
                  </Tooltip>
                ) : (
                  <span className="w-[26px]" aria-hidden="true" />
                )}
              </div>
            </div>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  render={
                    <a
                      href="#chats/new"
                      aria-keyshortcuts={ariaShortcut(shortcuts.newChat.binding)}
                      aria-current={path.startsWith("chats/new") ? "page" : undefined}
                      onClick={() => {
                        setOpenMobile(false);
                      }}
                    >
                      <SquarePenIcon />
                      {shortcuts.newChat.title}
                      <ShortcutHint binding={shortcuts.newChat.binding} compact />
                    </a>
                  }
                  isActive={path.startsWith("chats/new")}
                />
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  render={
                    <a
                      href="#chats"
                      aria-current={path === "chats" ? "page" : undefined}
                      onClick={() => {
                        setOpenMobile(false);
                      }}
                    >
                      <ListIcon />
                      All chats
                    </a>
                  }
                  isActive={path === "chats"}
                />
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  render={
                    <a
                      href="#pulls"
                      aria-current={path === "pulls" ? "page" : undefined}
                      onClick={() => {
                        setOpenMobile(false);
                      }}
                    >
                      <GitPullRequestIcon />
                      Pull requests
                    </a>
                  }
                  isActive={path === "pulls"}
                />
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  isActive={path.startsWith("automations")}
                  render={
                    <a
                      href="#automations"
                      aria-label="Automations"
                      aria-current={path.startsWith("automations") ? "page" : undefined}
                      onClick={() => {
                        setOpenMobile(false);
                      }}
                    />
                  }
                >
                  <Repeat2Icon />
                  <span>Automations</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {(!isMobile || openMobile) && <SidebarMenuItem>{palette}</SidebarMenuItem>}
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent className="scroll-fade-y">
            {error !== "" && (
              <SidebarGroup>
                <Text size="xs" role="status">
                  {error}
                </Text>
                <Button
                  variant="link"
                  onClick={() => {
                    setRetry(retry + 1);
                  }}
                >
                  Retry projects
                </Button>
              </SidebarGroup>
            )}
            <SidebarChats
              projects={projects}
              list={list}
              chats={chats}
              unavailable={chatsUnavailable}
              path={path}
              close={() => {
                setOpenMobile(false);
              }}
              searching={searching}
              setSearching={setSearching}
            />
          </SidebarContent>
        </nav>
        <SidebarFooter className="sidebar-account relative p-1.5 before:pointer-events-none before:absolute before:inset-x-2 before:top-0 before:h-px before:bg-border">
          {children}
        </SidebarFooter>
      </NavigationSidebar>
    </>
  );
}
