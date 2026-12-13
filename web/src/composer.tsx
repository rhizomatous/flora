import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  Button,
  SquareIcon,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  TextareaPanel,
  TextareaPanelFooter,
  ArrowUpIcon,
  GitPullRequestIcon,
  PaperclipIcon,
  PlusIcon,
  FilesIcon,
  MessageSquareIcon,
} from "@flora/florets";

import { AttachmentPreview } from "./attachment-preview";
import {
  attachmentAccept,
  attachmentDetails,
  useAttachments,
  type AttachmentPolicy,
} from "./attachments";
import type { Execution } from "./chat-schemas";
import type { serializeDraft } from "./composer-document";
import { ComposerEditor } from "./composer-editor";
import type { ContextPickerHandle } from "./context-picker";
import { ModelControls } from "./model-controls";

export function Composer({
  id,
  label,
  disabled,
  canSend,
  sendLabel,
  onInterrupt,
  preparing = false,
  settings,
  draftScope,
  projectID,
  execution,
  executionRevision,
  activeTurn = false,
}: {
  id: string;
  label: string;
  disabled: boolean;
  canSend: boolean;
  sendLabel: string;
  preparing?: boolean;
  onInterrupt?: (() => void) | undefined;
  settings?: ReactNode;
  draftScope: string;
  projectID: string;
  execution?: Execution | undefined;
  executionRevision?: number | undefined;
  activeTurn?: boolean;
}) {
  const [modelSaving, setModelSaving] = useState(false);
  const [modelPolicy, setModelPolicy] = useState<AttachmentPolicy>();
  const attachments = useAttachments(draftScope, projectID, modelPolicy);
  const context = useRef<ContextPickerHandle>(null);
  const [draft, setDraft] = useState<ReturnType<typeof serializeDraft>>({
    text: "",
    references: [],
  });
  const [adding, setAdding] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const hasInput = draft.text.trim() !== "" || attachments.items.length > 0;
  const ready = !adding && !modelSaving && canSend && attachments.ready && hasInput;
  useEffect(() => {
    const form = root.current?.closest("form");
    const reset = () => {
      attachments.clear();
    };
    form?.addEventListener("reset", reset);
    return () => {
      form?.removeEventListener("reset", reset);
    };
  });
  const action = onInterrupt ? (
    <Button
      variant="primary"
      size="icon-sm"
      className="composer-send ml-auto size-7! rounded-lg! p-0! [&_svg]:size-[15px]!"
      type="button"
      disabled={disabled}
      onClick={onInterrupt}
      aria-label={preparing ? "Stop preparation" : "Interrupt"}
      title={preparing ? "Stop preparation" : "Interrupt work and keep the machine running"}
    >
      <SquareIcon />
    </Button>
  ) : (
    <Button
      variant="primary"
      size="icon-sm"
      className="composer-send ml-auto size-7! rounded-lg! p-0! [&_svg]:size-[15px]!"
      type="submit"
      disabled={!ready}
      aria-label={sendLabel}
      title={sendLabel}
    >
      <ArrowUpIcon />
    </Button>
  );
  return (
    <TextareaPanel
      ref={root}
      className={`composer-box relative ${dragging ? "ring-2 ring-ring" : ""}`}
      onDragOver={(event) => {
        if (!disabled && event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (
          !(
            event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
          )
        ) {
          setDragging(false);
        }
      }}
      onDropCapture={(event) => {
        if (event.dataTransfer.files.length > 0) {
          event.preventDefault();
          setDragging(false);
          if (!disabled) attachments.add([...event.dataTransfer.files]);
        }
      }}
      onPasteCapture={(event) => {
        if (!disabled && event.clipboardData.files.length > 0) {
          event.preventDefault();
          attachments.add([...event.clipboardData.files]);
        }
      }}
    >
      <input
        ref={picker}
        type="file"
        multiple
        accept={attachmentAccept}
        hidden
        tabIndex={-1}
        aria-label="Choose attachments"
        disabled={disabled}
        onChange={(event) => {
          attachments.add([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      {attachments.items.map((file) => (
        <input key={file.id} type="hidden" name="attachments" value={file.id} />
      ))}
      <input type="hidden" name="text" value={draft.text} />
      {draft.references.map((reference) => (
        <input
          type="hidden"
          key={reference.offsets[0]}
          name="references"
          value={JSON.stringify(reference)}
        />
      ))}
      <ComposerEditor
        context={context}
        scope={draftScope}
        projectID={projectID}
        activeTurn={activeTurn}
        id={id}
        label={label}
        disabled={disabled}
        ready={ready}
        onChange={setDraft}
        references={draft.references}
        adding={adding}
        onAdding={setAdding}
      />
      <ComposerAttachments attachments={attachments} disabled={disabled} />
      <TextareaPanelFooter className="composer-bottom-bar text-muted-foreground">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-compact"
                aria-label="Add attachments and context"
                disabled={disabled}
              >
                <PlusIcon />
              </Button>
            }
          />
          <DropdownMenuContent
            className="composer-menu w-60! max-w-[calc(100vw-24px)]"
            align="start"
            side="top"
          >
            <DropdownMenuItem
              disabled={attachments.items.length >= 5 || projectID === ""}
              onClick={() => {
                picker.current?.click();
              }}
            >
              <PaperclipIcon />
              <span className="florets-control-label">Upload attachment</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={projectID === ""}
              onClick={() => {
                context.current?.open("chat");
              }}
            >
              <MessageSquareIcon />
              Chats
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={projectID === ""}
              onClick={() => {
                context.current?.open("pr");
              }}
            >
              <GitPullRequestIcon />
              Pull requests
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={projectID === ""}
              onClick={() => {
                context.current?.open("file");
              }}
            >
              <FilesIcon />
              Files
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {settings}
        <ModelControls
          key={draftScope}
          scope={draftScope}
          saved={execution}
          savedRevision={executionRevision}
          onSaving={setModelSaving}
          onPolicy={setModelPolicy}
          disabled={disabled || activeTurn}
        />
        {action}
      </TextareaPanelFooter>
    </TextareaPanel>
  );
}

function ComposerAttachments({
  attachments,
  disabled,
}: {
  attachments: ReturnType<typeof useAttachments>;
  disabled: boolean;
}) {
  const issues = attachments.items.filter(
    (file) => file.state !== "uploading" && attachments.issue(file) !== "",
  );
  return (
    <>
      {attachments.items.length > 0 && (
        <div
          className="composer-attachments flex w-full min-w-0 flex-wrap gap-1.5"
          aria-label="Draft attachments"
        >
          {attachments.items.map((file) => (
            <AttachmentPreview
              key={file.id}
              file={file}
              state={file.state}
              disabled={disabled}
              description={
                file.state === "uploading"
                  ? "Uploading…"
                  : attachments.issue(file) || attachmentDetails(file)
              }
              onRemove={() => {
                void attachments.remove(file.id);
              }}
              onRetry={
                file.state === "error" && attachments.canRetry(file.id)
                  ? () => {
                      void attachments.retry(file.id);
                    }
                  : undefined
              }
            />
          ))}
        </div>
      )}
      {attachments.error !== "" && (
        <p className="w-full px-3 pt-2 text-xs text-destructive" role="alert">
          {attachments.error}
        </p>
      )}
      {issues.length > 0 && (
        <div className="w-full px-3 pt-2 text-xs" role="alert">
          {issues.map((file) => (
            <p key={file.id}>
              {file.name}: {attachments.issue(file)}
            </p>
          ))}
          {issues.some((file) => file.state === "done") && (
            <Button
              type="button"
              variant="ghost"
              size="compact"
              onClick={() => {
                void attachments.checkPolicy();
              }}
            >
              Retry model check
            </Button>
          )}
        </div>
      )}
    </>
  );
}
