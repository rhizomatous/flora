import type { EditorView } from "prosemirror-view";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
  type RefObject,
} from "react";
import { z } from "zod";

import {
  ScrollArea,
  Button,
  FilesIcon,
  MessageSquareIcon,
  GitPullRequestIcon,
  XIcon,
  SearchIcon,
  Input,
  NativeSelect,
  Popover,
  PopoverTrigger,
  PopoverContent,
  ToggleGroup,
  ToggleGroupItem,
} from "@flora/florets";

import { autocompleteKey, type AutocompleteState } from "./composer-autocomplete";
import { insertReference } from "./composer-document";
import { ContextReferenceIcon } from "./context-reference";
import { referenceSchema, referenceKey } from "./context-schema";
import { request, errorMessage } from "./request";

const resultsSchema = z.object({
  items: z.array(referenceSchema),
  note: z.string(),
  repositories: z.array(z.string()),
});

type Source = z.infer<typeof referenceSchema>;
type Kind = Source["kind"];
const kinds: { kind: Kind; label: string; icon: typeof FilesIcon }[] = [
  { kind: "file", label: "Files", icon: FilesIcon },
  { kind: "chat", label: "Chats", icon: MessageSquareIcon },
  { kind: "pr", label: "Pull requests", icon: GitPullRequestIcon },
];
export type ContextPickerHandle = {
  open: (kind: Kind) => void;
  detect: (value: string, caret: number) => void;
  keydown: (event: KeyboardEvent) => boolean;
  close: () => void;
};
export function ContextPicker({
  ref,
  scope,
  projectID,
  editor,
  references,
  disabled,
  adding,
  onAdding,
  onActive,
}: {
  ref: Ref<ContextPickerHandle>;
  scope: string;
  projectID: string;
  editor: RefObject<EditorView | null>;
  references: Source[];
  disabled: boolean;
  adding: boolean;
  onAdding: (adding: boolean) => void;
  onActive: (state: AutocompleteState) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind | "all">("all");
  const [query, setQuery] = useState("");
  const [repository, setRepository] = useState("");
  const [repositories, setRepositories] = useState<string[]>([]);
  const [mention, setMention] = useState<{ start: number; end: number } | null>(null);
  const [response, setResponse] = useState<{
    key: string;
    data?: z.infer<typeof resultsSchema>;
    error: string;
  }>();
  const [error, setError] = useState("");
  const [active, setActive] = useState(0);
  const [revision, setRevision] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  const selectionRequest = useRef<AbortController | null>(null);
  const chatID = scope.startsWith("chat:") ? scope.slice(5) : "";
  const listID = `context-options-${scope.replaceAll(":", "-")}`;
  const lookup = `${kind}:${query}:${repository}:${revision}`;
  const result = response?.key === lookup ? response.data : undefined;
  const loading = open && response?.key !== lookup;
  const loadError = response?.key === lookup ? response.error : "";
  useEffect(() => {
    onActive({
      open: open && mention !== null,
      listID,
      activeID: result?.items[active] ? `${listID}-${active}` : undefined,
    });
  }, [open, mention, listID, result, active, onActive]);
  const endpoint = `projects/${encodeURIComponent(projectID)}/context`;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      selectionRequest.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (open && mention === null) search.current?.focus();
  }, [open, mention]);
  useEffect(() => {
    if (!open || projectID === "") return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        setError("");
        setActive(0);
        try {
          const load = (source: Kind) =>
            request(
              resultsSchema,
              `${endpoint}?${new URLSearchParams({ kind: source, query, chat: chatID, repository, revision: lookup })}`,
              { signal: controller.signal },
            );
          // Workspace files and chats are local. Only search GitHub for explicit PR queries.
          const sources: Kind[] = kind === "all" ? (chatID ? ["file", "chat"] : ["chat"]) : [kind];
          const results = await Promise.all(sources.map((source) => load(source)));
          const next = {
            items: results.flatMap((list) => list.items),
            repositories: results[0]?.repositories ?? [],
            note: results
              .map((list) => list.note)
              .filter(Boolean)
              .join(" "),
          };
          if (!controller.signal.aborted) {
            setResponse({ key: lookup, data: next, error: "" });
            setRepositories(next.repositories);
          }
        } catch (e) {
          if (!controller.signal.aborted) {
            setResponse({ key: lookup, error: errorMessage(e, "Could not load context.") });
          }
        }
      })();
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, kind, query, chatID, endpoint, projectID, lookup, repository]);
  useEffect(() => {
    panel.current
      ?.querySelector(`#${CSS.escape(listID)}-${active}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, listID]);
  function close() {
    selectionRequest.current?.abort();
    setOpen(false);
    setMention(null);
  }
  async function select(source: Source) {
    if (adding || disabled) return;
    if (
      references.length >= 5 &&
      !references.some((item) => referenceKey(item) === referenceKey(source))
    ) {
      setError("Use at most 5 context references. Remove one to add another.");
      return;
    }
    onAdding(true);
    setError("");
    const controller = new AbortController();
    selectionRequest.current = controller;
    const range = mention;
    const original = editor.current?.state;
    try {
      const reference = await request(referenceSchema, endpoint, {
        method: "POST",
        body: { chatID, source },
        signal: controller.signal,
      });
      if (!mounted.current || controller.signal.aborted) return;
      const view = editor.current;
      if (view && view.editable && view.state === original) {
        insertReference(view, reference, range);
        view.focus();
      }
      close();
    } catch (e) {
      if (mounted.current && !controller.signal.aborted) {
        setError(errorMessage(e, "Could not add this reference. Try again."));
      }
    } finally {
      if (mounted.current) {
        onAdding(false);
      }
    }
  }
  function keydown(event: KeyboardEvent) {
    if (!open || event.isComposing) return false;
    return autocompleteKey(event, {
      close() {
        close();
        editor.current?.focus();
      },
      closeOnTab: event.target === editor.current?.dom,
      move(delta) {
        const count = result?.items.length ?? 0;
        setActive((current) => (count ? (current + delta + count) % count : 0));
      },
      ...(event.target === editor.current?.dom || event.target === search.current
        ? {
            select() {
              const source = result?.items[active];
              if (source && !loading && !adding) void select(source);
            },
          }
        : {}),
    });
  }

  useImperativeHandle(ref, () => ({
    open(next) {
      setKind(next);
      setRepository("");
      setQuery("");
      setMention(null);
      setOpen(true);
    },
    close,
    keydown,
    detect(value, caret) {
      if (disabled || projectID === "") return;
      selectionRequest.current?.abort();
      const match = /(?:^|\s)@([^\s@]*)$/u.exec(value.slice(0, caret));
      if (!match) {
        setOpen(false);
        setMention(null);
        return;
      }
      if (!mention || kind === "all" || query.startsWith("#")) {
        setKind(match[1]?.startsWith("#") === true ? "pr" : "all");
        setRepository("");
      }
      setMention({ start: caret - (match[1] ?? "").length - 1, end: caret });
      setQuery(match[1] ?? "");
      setOpen(true);
    },
  }));
  function handlePanelKeydown(event: ReactKeyboardEvent<HTMLElement>) {
    keydown(event.nativeEvent);
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          selectionRequest.current?.abort();
          setMention(null);
        }
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 h-0 w-full"
          />
        }
      />
      <PopoverContent
        ref={panel}
        side="top"
        align="start"
        sideOffset={8}
        initialFocus={() => (mention === null ? search.current : false)}
        finalFocus={false}
        className="context-picker max-h-[min(420px,var(--available-height))] w-[400px]! max-w-[calc(100vw-24px)]! gap-0 overflow-hidden p-0! transition-none"
        role="dialog"
        tabIndex={-1}
        aria-label="Add context"
      >
        <div className="flex items-center gap-1 border-b border-border p-2">
          <ToggleGroup
            aria-label="Context sources"
            size="sm"
            spacing={1}
            className="flex-wrap"
            disabled={adding}
            value={kind === "all" ? [] : [kind]}
            onKeyDown={handlePanelKeydown}
            onValueChange={(values) => {
              const selected = kinds.find((source) => source.kind === values[0]);
              if (selected) setKind(selected.kind);
              setActive(0);
              if (mention) editor.current?.focus();
              else search.current?.focus();
            }}
          >
            {kinds.map(({ kind: next, label, icon: Icon }) => (
              <ToggleGroupItem key={next} value={next}>
                <Icon data-icon="inline-start" />
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button
            type="button"
            variant="ghost"
            size="icon-compact"
            className="ml-auto"
            onKeyDown={handlePanelKeydown}
            aria-label="Close context picker"
            onClick={() => {
              close();
              editor.current?.focus();
            }}
          >
            <XIcon />
          </Button>
        </div>
        {mention === null ? (
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
            <Input
              ref={search}
              onKeyDown={handlePanelKeydown}
              className="border-0 bg-transparent shadow-none"
              placeholder="Search context"
              aria-label="Search context"
              role="combobox"
              aria-expanded="true"
              aria-controls={listID}
              aria-activedescendant={result?.items[active] ? `${listID}-${active}` : undefined}
              value={query}
              disabled={adding}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
          </div>
        ) : (
          <p className="px-3 pt-2 text-xs text-muted-foreground">
            {query ? `Results for “${query}”` : "Choose context, or keep typing to search"}
          </p>
        )}
        {kind !== "all" && kind !== "chat" && repositories.length > 1 && (
          <div className="border-b border-border px-3 py-2">
            <NativeSelect
              aria-label="Context repository"
              className="w-full"
              value={repository}
              disabled={adding}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  close();
                  editor.current?.focus();
                }
              }}
              onChange={(event) => {
                setRepository(event.target.value);
                setActive(0);
              }}
            >
              <option value="">All repositories</option>
              {repositories.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
        <ScrollArea
          viewport={
            <div
              id={listID}
              role="listbox"
              tabIndex={-1}
              aria-label="Context results"
              aria-busy={loading || adding}
            />
          }
          contentClassName="p-1.5"
        >
          {loading ? (
            <p className="px-2 py-4 text-muted-foreground" role="status">
              Loading context…
            </p>
          ) : (
            result?.items.map((source, index) => {
              return (
                <button
                  key={referenceKey(source)}
                  id={`${listID}-${index}`}
                  type="button"
                  role="option"
                  aria-selected={active === index}
                  tabIndex={-1}
                  disabled={adding || disabled}
                  onPointerMove={() => {
                    setActive(index);
                  }}
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    void select(source);
                  }}
                  className="flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-selected:bg-control-hover"
                >
                  <ContextReferenceIcon reference={source} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{source.label}</span>
                    {source.kind !== "chat" && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {source.repository}
                        {source.kind === "file" ? `/${source.path}` : ""}
                      </span>
                    )}
                  </span>
                </button>
              );
            })
          )}
          {!loading && result?.items.length === 0 && (
            <p className="px-2 py-4 text-muted-foreground">
              No {(kinds.find((k) => k.kind === kind)?.label ?? "sources").toLowerCase()} found
            </p>
          )}
        </ScrollArea>
        {(adding || error !== "" || loadError !== "" || (result?.note ?? "") !== "") && (
          <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
            {adding && <p role="status">Adding reference…</p>}
            {!adding && (error !== "" || loadError !== "") && (
              <div role="alert">
                <p className="text-destructive">{error || loadError}</p>
                <Button
                  type="button"
                  variant="ghost"
                  size="compact"
                  onClick={() => {
                    setRevision((value) => value + 1);
                  }}
                >
                  Retry
                </Button>
              </div>
            )}
            {!adding && error === "" && loadError === "" && <p>{result?.note}</p>}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
