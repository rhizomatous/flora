import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { DropdownMenuShortcut, Kbd, KbdShortcut, TooltipContent } from "@flora/florets";

import {
  ShortcutSettings,
  useShortcutSettings,
  type Shortcut,
  type ReferenceTarget,
  type Binding,
  displayBinding,
  letterShortcut,
} from "./shortcuts";

const preferenceKey = "flora:letter-shortcuts";

export function ShortcutProvider({ children }: { children: ReactNode }) {
  const [reference, setReference] = useState<ReferenceTarget | null>(null);
  const [enabled, setEnabled] = useState(() => {
    try {
      return localStorage.getItem(preferenceKey) !== "off";
    } catch {
      return true;
    }
  });
  const value = useMemo(() => {
    function change(next: boolean) {
      setEnabled(next);
      try {
        localStorage.setItem(preferenceKey, next ? "on" : "off");
      } catch {
        toast.error("Could not save keyboard preferences in this browser.");
      }
    }
    return { enabled, change, reference, setReference };
  }, [enabled, reference]);
  return <ShortcutSettings value={value}>{children}</ShortcutSettings>;
}

export function ShortcutHint({
  binding,
  compact = false,
}: {
  binding: Binding;
  compact?: boolean;
}) {
  const { enabled } = useShortcutSettings();
  if (!enabled && letterShortcut(binding)) return null;
  const value = displayBinding(binding);
  if (compact) {
    return (
      <Kbd aria-hidden="true" className="ml-auto shrink-0 bg-transparent px-0">
        {value.replaceAll("+", " ")}
      </Kbd>
    );
  }
  return (
    <DropdownMenuShortcut aria-hidden="true" className="shrink-0 tracking-normal">
      <KbdShortcut value={value} />
    </DropdownMenuShortcut>
  );
}

export function ShortcutTooltip({ shortcut }: { shortcut: Shortcut }) {
  return (
    <TooltipContent side="bottom">
      {shortcut.title}
      <KbdShortcut value={displayBinding(shortcut.binding)} />
    </TooltipContent>
  );
}
