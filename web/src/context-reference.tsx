import { useContext } from "react";

import {
  FileTypeIcon,
  MessageSquareIcon,
  GitPullRequestIcon,
  GitPullRequestDraftIcon,
  GitPullRequestClosedIcon,
  GitMergeIcon,
} from "@flora/florets";

import { ChatDirectoryContext, ChatIdentityContext } from "./chat-identity";
import { openWorkspaceFile, useChatPanelState } from "./chat-panel-state";
import { type ContextReference, referenceLocation, referenceKey } from "./context-schema";
import { fileLabel } from "./file-label";
import { pullTones } from "./pull-appearance";
import { referencePullURL, useLinkedPull } from "./pull-context";
import { openPull, usePullNavigation } from "./pull-navigation";

const pulls = {
  open: { Icon: GitPullRequestIcon, color: pullTones.success },
  draft: { Icon: GitPullRequestDraftIcon, color: pullTones.neutral },
  closed: { Icon: GitPullRequestClosedIcon, color: pullTones.failure },
  merged: { Icon: GitMergeIcon, color: pullTones.merged },
  unknown: { Icon: GitPullRequestIcon, color: pullTones.neutral },
};

export function ContextReferenceIcon({ reference }: { reference: ContextReference }) {
  if (reference.kind === "file") return <FileTypeIcon path={reference.path} />;
  if (reference.kind === "chat") {
    return (
      <MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    );
  }
  const status = reference.status ?? "unknown";
  const { Icon, color } = pulls[status];
  return (
    <span
      role="img"
      aria-label={`${status} pull request`}
      className={`inline-flex shrink-0 ${color}`}
    >
      <Icon className="size-4" aria-hidden="true" />
    </span>
  );
}

type ReferenceProps<Kind extends ContextReference["kind"] = ContextReference["kind"]> = {
  reference: Extract<ContextReference, { kind: Kind }>;
  references: ContextReference[];
};

function ReferenceLabel({ reference, references }: ReferenceProps) {
  const label =
    reference.kind === "file"
      ? fileLabel(
          reference,
          references.filter((peer) => peer.kind === "file"),
        )
      : reference.label;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5" title={referenceLocation(reference)}>
      <ContextReferenceIcon reference={reference} />
      <span className="truncate">{label}</span>
    </span>
  );
}

const inline =
  "inline-reference inline-flex max-w-full items-center rounded-sm font-medium text-blue-700 dark:text-blue-400";
const interactive = `${inline} cursor-pointer hover:underline focus-visible:outline-2 focus-visible:outline-ring`;

export function InlineReference(props: ReferenceProps) {
  return (
    <span className={inline}>
      <ReferenceLabel {...props} />
    </span>
  );
}

function FileReference({ reference, references }: ReferenceProps<"file">) {
  const chat = useContext(ChatIdentityContext);
  const [, update] = useChatPanelState(chat?.ID ?? "");
  if (!chat) return <InlineReference reference={reference} references={references} />;
  return (
    <button
      type="button"
      className={interactive}
      onClick={() => {
        update((state) => openWorkspaceFile(state, reference));
      }}
    >
      <ReferenceLabel reference={reference} references={references} />
    </button>
  );
}

function PullReference({ reference, references }: ReferenceProps<"pr">) {
  const href = referencePullURL(reference);
  const linked = useLinkedPull(href);
  const navigation = usePullNavigation();
  return (
    <a
      className={interactive}
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(event) => {
        openPull(event, linked ?? { url: href }, navigation);
      }}
    >
      <ReferenceLabel reference={reference} references={references} />
    </a>
  );
}

function ChatReference({ reference, references }: ReferenceProps<"chat">) {
  const chats = useContext(ChatDirectoryContext);
  // Older messages stored the internal chat ID before chat URLs used public IDs.
  const target = /^[A-Z]+-[1-9]\d*$/u.test(reference.chatID)
    ? reference.chatID
    : chats.find((chat) => chat.ID === reference.chatID)?.PublicID;
  if (target === undefined) {
    return <InlineReference reference={reference} references={references} />;
  }
  return (
    <a className={interactive} href={`#chats/${encodeURIComponent(target)}`}>
      <ReferenceLabel reference={reference} references={references} />
    </a>
  );
}

export function SentReference({ reference, references }: ReferenceProps) {
  if (reference.kind === "file") {
    return <FileReference reference={reference} references={references} />;
  }
  if (reference.kind === "pr") {
    return <PullReference reference={reference} references={references} />;
  }
  return <ChatReference reference={reference} references={references} />;
}

export function SentContextReferences({
  separate,
  references,
}: {
  separate: ContextReference[];
  references: ContextReference[];
}) {
  return (
    <div
      data-slot="message-context"
      className="flex max-w-full flex-wrap justify-end gap-x-3 gap-y-1 text-sm"
      aria-label="Sent context"
    >
      {separate.map((reference) => (
        <SentReference
          key={referenceKey(reference)}
          reference={reference}
          references={references}
        />
      ))}
    </div>
  );
}
