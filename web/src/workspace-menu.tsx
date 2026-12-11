import { useRef } from "react";

import {
  SidebarMenuButton,
  FlowerMark,
  WifiOffIcon,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  Link2Icon,
  GearIcon,
  ExitIcon,
  ChevronUpIcon,
  ClockIcon,
  FolderIcon,
  SparklesIcon,
} from "@flora/florets";

export function WorkspaceMenu({
  busy,
  disconnected,
  onLogout,
}: {
  busy: boolean;
  disconnected: boolean;
  onLogout: () => void;
}) {
  const navigated = useRef(false);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          <SidebarMenuButton
            aria-label="Workspace menu"
            aria-describedby={disconnected ? "connection-status-message" : undefined}
          >
            <span className="flex size-6 shrink-0 items-center justify-center">
              {disconnected ? (
                <WifiOffIcon aria-hidden="true" className="size-4" />
              ) : (
                <FlowerMark className="text-xl" />
              )}
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate">
                {disconnected ? "Live updates unavailable" : "Flora"}
              </span>
            </span>
            <ChevronUpIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          </SidebarMenuButton>
        }
      />
      <DropdownMenuContent
        side="top"
        align="start"
        className="w-[var(--anchor-width)]"
        finalFocus={() => {
          const restore = !navigated.current;
          navigated.current = false;
          return restore;
        }}
      >
        <DropdownMenuItem
          render={
            <a href="#settings">
              <GearIcon aria-hidden="true" />
              Settings
            </a>
          }
          nativeButton={false}
          onClick={() => {
            navigated.current = window.location.hash !== "#settings";
          }}
        />
        <DropdownMenuItem
          render={
            <a href="#connections">
              <Link2Icon aria-hidden="true" />
              Connections
            </a>
          }
          nativeButton={false}
          onClick={() => {
            navigated.current = window.location.hash !== "#connections";
          }}
        />
        <DropdownMenuItem
          render={
            <a href="#models">
              <SparklesIcon aria-hidden="true" />
              Models
            </a>
          }
          nativeButton={false}
          onClick={() => {
            navigated.current = window.location.hash !== "#models";
          }}
        />
        <DropdownMenuItem
          render={
            <a href="#projects">
              <FolderIcon aria-hidden="true" />
              Project settings
            </a>
          }
          nativeButton={false}
          onClick={() => {
            navigated.current = window.location.hash !== "#projects";
          }}
        />
        <DropdownMenuItem
          render={
            <a href="#mcps">
              <GearIcon aria-hidden="true" />
              MCP servers
            </a>
          }
          nativeButton={false}
          onClick={() => {
            navigated.current = window.location.hash !== "#mcps";
          }}
        />
        <DropdownMenuItem
          render={
            <a href="#usage">
              <ClockIcon />
              Usage
            </a>
          }
          nativeButton={false}
          onClick={() => {
            navigated.current = window.location.hash !== "#usage";
          }}
        />
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" disabled={busy} onClick={onLogout}>
          <ExitIcon aria-hidden="true" />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
