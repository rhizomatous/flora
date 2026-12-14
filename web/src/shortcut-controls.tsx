import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { DropdownMenuShortcut, Kbd, KbdGroup } from "@flora/florets";

import {
  LetterShortcuts,
  useLetterShortcuts,
  type Shortcut,
  modifier,
  letterShortcut,
} from "./shortcuts";

const preferenceKey = "flora:letter-shortcuts";

export function ShortcutProvider({ children }: { children: ReactNode }) {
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
    return { enabled, change };
  }, [enabled]);
  return <LetterShortcuts value={value}>{children}</LetterShortcuts>;
}

export function ShortcutHint({
  binding,
  compact = false,
}: {
  binding: Shortcut;
  compact?: boolean;
}) {
  const { enabled } = useLetterShortcuts();
  if (!enabled && letterShortcut(binding)) return null;
  const keys = binding.replace("Mod", modifier).replace("Escape", "Esc").split(/[+ ]/u);
  if (compact) {
    return (
      <Kbd aria-hidden="true" className="ml-auto shrink-0 bg-transparent px-0">
        {keys.join(" ")}
      </Kbd>
    );
  }
  return (
    <DropdownMenuShortcut aria-hidden="true" className="shrink-0 tracking-normal">
      <KbdGroup>
        {keys.map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
      </KbdGroup>
    </DropdownMenuShortcut>
  );
}
