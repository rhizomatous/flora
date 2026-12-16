import { Fragment, useRef, type ReactElement } from "react";

import {
  Button,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EllipsisIcon,
} from "@flora/florets";

import type { WorkspaceAction } from "./workspace-actions";

const menuClass = "w-56 max-w-[calc(100vw-24px)] pointer-coarse:[&_[role=menuitem]]:min-h-9!";

type Props = {
  label: string;
  groups: WorkspaceAction[][];
  trigger?: ReactElement;
  className?: string;
};

/** Pass a trigger for the context menu, or omit it for the matching actions button. */
export function WorkspaceActionMenu({ label, groups, trigger, className }: Props) {
  const target = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const navigating = useRef(false);
  const Item = trigger ? ContextMenuItem : DropdownMenuItem;
  const Separator = trigger ? ContextMenuSeparator : DropdownMenuSeparator;
  const items = groups.map((group, index) => (
    <Fragment key={group[0]?.label}>
      {index > 0 && <Separator />}
      {group.map(({ label: name, disabled, run, movesFocus }) => (
        <Item
          key={name}
          disabled={disabled}
          onClick={() => {
            navigating.current = movesFocus === true;
            run();
          }}
        >
          {name}
        </Item>
      ))}
    </Fragment>
  ));
  function onOpenChange(open: boolean) {
    if (open) navigating.current = false;
  }
  function finalFocus() {
    if (navigating.current) return false;
    // A second menu can take focus while the first one is animating out.
    const active = document.activeElement;
    if (active !== document.body && popup.current?.contains(active) !== true) return false;
    return trigger ? target.current : true;
  }
  if (trigger) {
    return (
      <ContextMenu onOpenChange={onOpenChange}>
        <ContextMenuTrigger ref={target} render={trigger} />
        <ContextMenuContent
          ref={popup}
          className={menuClass}
          aria-label={label}
          finalFocus={finalFocus}
        >
          {items}
        </ContextMenuContent>
      </ContextMenu>
    );
  }
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            className={
              className ?? "relative text-muted-foreground max-sm:size-8 pointer-coarse:size-8"
            }
            aria-label={label}
          >
            <EllipsisIcon className="size-4" />
          </Button>
        }
      />
      <DropdownMenuContent ref={popup} align="end" className={menuClass} finalFocus={finalFocus}>
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
