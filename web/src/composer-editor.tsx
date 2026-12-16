// oxlint-disable import/max-dependencies -- The editor connects ProseMirror to the scroll area and both autocomplete pickers.
import type { Node } from "prosemirror-model";
import { EditorView } from "prosemirror-view";
import { useState, useLayoutEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";

import { ScrollArea } from "@flora/florets";

import { CommandPicker, type CommandPickerHandle } from "./command-picker";
import { composingKey, type AutocompleteState } from "./composer-autocomplete";
import {
  editorState,
  referenceKeydown,
  loadDraft,
  nodeReference,
  schema,
  serializeDraft,
  saveDraft,
} from "./composer-document";
import { ContextPicker, type ContextPickerHandle } from "./context-picker";
import { InlineReference } from "./context-reference";
import type { ContextReference } from "./context-schema";

type Mention = { id: number; dom: HTMLElement; reference: ContextReference };

function detect(
  view: EditorView,
  command: CommandPickerHandle | null,
  context: ContextPickerHandle | null,
) {
  if (view.composing) return;
  const { selection, doc } = view.state;
  // Use one character per atom so picker ranges use editor coordinates.
  const value = doc.textBetween(0, doc.content.size, "", "\uFFFC");
  const caret = selection.empty ? selection.from : 0;
  command?.detect(value, caret);
  context?.detect(value, caret);
}

export function ComposerEditor({
  references,
  projectID,
  activeTurn,
  adding,
  onAdding,
  context,
  id,
  label,
  scope,
  disabled,
  ready,
  onChange,
}: {
  references: ContextReference[];
  projectID: string;
  activeTurn: boolean;
  adding: boolean;
  onAdding: (adding: boolean) => void;
  context: RefObject<ContextPickerHandle | null>;
  id: string;
  label: string;
  scope: string;
  disabled: boolean;
  ready: boolean;
  onChange: (draft: ReturnType<typeof serializeDraft>) => void;
}) {
  const [mentions, setMentions] = useState<Mention[]>([]);
  const nextID = useRef(0);
  const editor = useRef<EditorView>(null);
  const command = useRef<CommandPickerHandle>(null);
  const idle = { open: false, listID: "", activeID: undefined };
  const [commandActive, setCommandActive] = useState<AutocompleteState>(idle);
  const [contextActive, setContextActive] = useState<AutocompleteState>(idle);
  const autocomplete = commandActive.open ? commandActive : contextActive;
  const composing = useRef(false);
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!host.current) return;
    const update = (doc: Node) => {
      const draft = serializeDraft(doc);
      saveDraft(scope, draft);
      onChange(draft);
    };
    const initial = loadDraft(scope);
    onChange(serializeDraft(initial));
    const view = new EditorView(host.current, {
      state: editorState(initial),
      nodeViews: {
        // ProseMirror owns each atom. React keeps its label in sync with other mentions.
        reference(node) {
          const dom = document.createElement("span");
          dom.className = "composer-reference";
          const mention = { id: nextID.current++, dom, reference: nodeReference(node) };
          setMentions((current) => [...current, mention]);
          return {
            dom,
            destroy() {
              setMentions((current) => current.filter((entry) => entry !== mention));
            },
          };
        },
      },
      dispatchTransaction(transaction) {
        view.updateState(view.state.apply(transaction));
        if (transaction.docChanged) update(view.state.doc);
        if (!composing.current && (transaction.docChanged || transaction.selectionSet)) {
          detect(view, command.current, context.current);
        }
      },
      handleDOMEvents: {
        compositionstart() {
          composing.current = true;
          command.current?.close();
          context.current?.close();
          return false;
        },
        compositionend() {
          composing.current = false;
          queueMicrotask(() => {
            if (!view.isDestroyed) detect(view, command.current, context.current);
          });
          return false;
        },
      },
    });
    editor.current = view;
    const form = view.dom.closest("form");
    const reset = () => {
      view.updateState(editorState(schema.node("doc")));
      update(view.state.doc);
      command.current?.close();
      context.current?.close();
    };
    form?.addEventListener("reset", reset);
    return () => {
      form?.removeEventListener("reset", reset);
      editor.current = null;
      view.destroy();
    };
  }, [context, scope, onChange]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (!view) return;
    view.setProps({
      editable: () => !disabled,
      attributes: (state) => ({
        id,
        role: "combobox",
        "aria-label": label,
        "aria-disabled": String(disabled),
        "aria-autocomplete": "list",
        "aria-haspopup": "listbox",
        "aria-expanded": String(autocomplete.open),
        ...(autocomplete.open && { "aria-controls": autocomplete.listID }),
        ...(autocomplete.open &&
          autocomplete.activeID !== undefined && {
            "aria-activedescendant": autocomplete.activeID,
          }),
        class: "composer-textarea",
        ...(state.doc.content.size === 0 && {
          "data-placeholder":
            label === "Follow-up"
              ? "Ask a follow-up, / for commands, @ for context…"
              : "Describe a task, / for commands, @ for context…",
        }),
      }),
      handleKeyDown(current, event) {
        if (composing.current || composingKey(event)) return false;
        if (command.current?.keydown(event) === true || context.current?.keydown(event) === true) {
          return true;
        }
        if (event.key !== "Enter") return referenceKeydown(current, event);
        if (event.shiftKey) current.dispatch(current.state.tr.insertText("\n").scrollIntoView());
        else if (ready) current.dom.closest("form")?.requestSubmit();
        return true;
      },
    });
  }, [disabled, id, label, autocomplete, context, ready]);
  return (
    <>
      <ScrollArea viewport={<div tabIndex={-1} />} viewportClassName="composer-scroll">
        <div ref={host} />
      </ScrollArea>
      {mentions.map(({ id: key, dom, reference }) =>
        createPortal(<InlineReference reference={reference} references={references} />, dom, key),
      )}
      <CommandPicker
        key={`commands:${scope}`}
        ref={command}
        scope={scope}
        editor={editor}
        disabled={disabled}
        activeTurn={activeTurn}
        onActive={setCommandActive}
      />
      <ContextPicker
        key={scope}
        ref={context}
        scope={scope}
        projectID={projectID}
        editor={editor}
        disabled={disabled}
        references={references}
        adding={adding}
        onAdding={onAdding}
        onActive={setContextActive}
      />
    </>
  );
}
