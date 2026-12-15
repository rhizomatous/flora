import { createContext, useContext, useEffect, useEffectEvent } from "react";

import { composingKey } from "./composer-autocomplete";

function section<const G extends string>(group: G) {
  return function define<const T extends string>(binding: T, title: string, ...keywords: string[]) {
    return { group, binding, title, keywords };
  };
}

const navigation = section("Chat navigation");
const workspace = section("Workspace");
const conversation = section("Conversation");
const files = section("Files");

export const shortcuts = {
  next: navigation("J", "Next chat"),
  previous: navigation("K", "Previous chat"),
  waiting: navigation("G N", "Next chat that needs you", "waiting attention question"),
  unread: navigation("G U", "Next unread chat"),
  palette: workspace("Mod+K", "Command palette"),
  sidebar: workspace("Mod+B", "Toggle sidebar"),
  newChat: workspace("Mod+Shift+O", "New chat", "start create"),
  help: workspace("?", "Keyboard shortcuts", "help keybindings hotkeys"),
  reply: conversation("R", "Focus composer", "reply message follow up"),
  diffs: conversation("D", "Review changes", "diffs"),
  navigation: conversation("Escape", "Return to chat navigation"),
  searchFiles: files("Mod+P", "Search workspace files"),
};

export type Shortcut = (typeof shortcuts)[keyof typeof shortcuts];
export type ShortcutGroup = Shortcut["group"];
export type Binding = Shortcut["binding"];
export type Command = {
  id: string;
  binding?: Binding;
  path?: string;
  disabled?: boolean;
  run?: () => void;
};

export type ReferenceTarget = { returnTo: HTMLElement | null };
export const ShortcutSettings = createContext<{
  enabled: boolean;
  change: (enabled: boolean) => void;
  reference: ReferenceTarget | null;
  setReference: (target: ReferenceTarget | null) => void;
} | null>(null);
export function useShortcutSettings() {
  const value = useContext(ShortcutSettings);
  if (!value) throw new Error("Keyboard preferences require ShortcutProvider.");
  return value;
}

export const modifier = navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl";

export function displayBinding(binding: Binding) {
  return binding.replace("Mod", modifier).replace("Escape", "Esc");
}

export function letterShortcut(binding: Binding) {
  return !binding.startsWith("Mod+") && binding !== "Escape";
}

// ARIA describes simultaneous keys. A space means alternatives, not successive keystrokes.
export function ariaShortcut(binding: Binding) {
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
  const { enabled, reference } = useShortcutSettings();
  const available = useEffectEvent(() => commands);
  useEffect(() => {
    if (reference) return;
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
        // Match the character across layouts, including Shift+/ on US keyboards.
        if ((event.shiftKey && key !== shortcuts.help.binding) || paletteOpen) return;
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
      if (paletteOpen && stroke !== shortcuts.palette.binding) return;
      const actions = available();
      const match = (shortcut: string) => actions.find((action) => action.binding === shortcut);
      const command = (pending ? match(`${pending} ${stroke}`) : undefined) ?? match(stroke);
      if (!command) {
        if (
          !event.repeat &&
          actions.some((action) => action.binding?.startsWith(`${stroke} `) === true)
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
  }, [enabled, paletteOpen, reference]);
}
