import { createContext, useContext, useEffect, useEffectEvent } from "react";

import { composingKey } from "./composer-autocomplete";

export const shortcuts = {
  palette: "Mod+K",
  sidebar: "Mod+B",
  newChat: "Mod+Shift+O",
  searchFiles: "Mod+P",
  next: "J",
  previous: "K",
  waiting: "G N",
  unread: "G U",
  reply: "R",
  diffs: "D",
  navigation: "Escape",
} as const;

export type Shortcut = (typeof shortcuts)[keyof typeof shortcuts];
export type Command = {
  id: string;
  shortcut?: Shortcut;
  path?: string;
  disabled?: boolean;
  run?: () => void;
};

export const LetterShortcuts = createContext<{
  enabled: boolean;
  change: (enabled: boolean) => void;
} | null>(null);
export function useLetterShortcuts() {
  const value = useContext(LetterShortcuts);
  if (!value) throw new Error("Keyboard preferences require ShortcutProvider.");
  return value;
}

export const modifier = navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl";

export function letterShortcut(binding: Shortcut) {
  return !binding.startsWith("Mod+") && binding !== "Escape";
}

// ARIA describes simultaneous keys. A space means alternatives, not successive keystrokes.
export function ariaShortcut(binding: Shortcut) {
  if (binding.includes(" ")) return;
  return binding.startsWith("Mod+")
    ? `${binding.replace("Mod", "Meta")} ${binding.replace("Mod", "Control")}`
    : binding;
}

const composer = ':is(#new-chat-message, #follow-up-message)[aria-expanded="false"]';
const overlay =
  '.xterm, [role="dialog"]:not([data-sidebar]), [role="alertdialog"], [role="menu"], [data-slot="dropdown-menu-content"], [role="listbox"]';
const editing =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"], [role="tree"], [role="grid"]';

/** A sequence belongs to the current route and focus. Local controls get first refusal. */
export function useShortcuts(commands: Command[], paletteOpen: boolean) {
  const { enabled } = useLetterShortcuts();
  const available = useEffectEvent(() => commands);
  useEffect(() => {
    let prefix = "";
    let expires = 0;
    function reset() {
      prefix = "";
    }
    // ProseMirror consumes Escape and some modifier keys, and the palette stops
    // propagation. Leave Escape to the composer picker while it is expanded.
    function capture(event: KeyboardEvent) {
      // A popup can consume Escape before the event bubbles to the workspace.
      if (event.key === "Escape" || composingKey(event)) reset();
      if (
        event.metaKey ||
        event.ctrlKey ||
        (event.key === "Escape" &&
          event.target instanceof Element &&
          event.target.matches(composer))
      ) {
        keydown(event);
      }
    }
    function keydown(event: KeyboardEvent) {
      const pending = event.timeStamp < expires ? prefix : "";
      reset();
      const { target } = event;
      if (
        !(target instanceof Element) ||
        event.defaultPrevented ||
        composingKey(event) ||
        event.altKey ||
        (event.metaKey && event.ctrlKey) ||
        (!paletteOpen && target.closest(overlay))
      ) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key === "Escape" ? "Escape" : event.key.toUpperCase();
      if (!mod) {
        if (event.shiftKey || paletteOpen) return;
        if (key === "Escape") {
          if (
            !target.matches(composer) &&
            !target.matches('.chat-main-pane [role="tab"][aria-selected="true"]')
          ) {
            return;
          }
        } else if (!enabled || target.closest(editing)) return;
      }

      const stroke = mod ? `Mod+${event.shiftKey ? "Shift+" : ""}${key}` : key;
      if (paletteOpen && stroke !== shortcuts.palette) return;
      const actions = available();
      const match = (shortcut: string) => actions.find((action) => action.shortcut === shortcut);
      const command = (pending ? match(`${pending} ${stroke}`) : undefined) ?? match(stroke);
      if (!command) {
        if (
          !event.repeat &&
          actions.some((action) => action.shortcut?.startsWith(`${stroke} `) === true)
        ) {
          prefix = stroke;
          expires = event.timeStamp + 1500;
        }
        return;
      }
      if (command.disabled === true) return;
      event.preventDefault();
      if (event.repeat) return;
      if (command.run) command.run();
      else window.location.hash = command.path ?? command.id;
    }

    window.addEventListener("keydown", capture, true);
    window.addEventListener("keydown", keydown);
    window.addEventListener("hashchange", reset);
    window.addEventListener("blur", reset);
    window.addEventListener("focusin", reset);
    return () => {
      window.removeEventListener("keydown", capture, true);
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("hashchange", reset);
      window.removeEventListener("blur", reset);
      window.removeEventListener("focusin", reset);
    };
  }, [enabled, paletteOpen]);
}
