import type { ComponentProps } from "react";
import { defaultComponents } from "streamdown";

import { cn } from "@flora/florets";
import { Markdown } from "@flora/florets/ai";

import { useLinkedPull } from "./pull-context";
import { InlinePullLink } from "./pull-links";

export function ReplyLink(props: ComponentProps<typeof defaultComponents.a>) {
  const pull = useLinkedPull(props.href);
  if (pull && props.href !== undefined) {
    return (
      <InlinePullLink pull={pull} href={props.href}>
        {props.children}
      </InlinePullLink>
    );
  }
  const DefaultLink = defaultComponents.a;
  return (
    <DefaultLink
      {...props}
      className={cn(
        "text-blue-700 underline-offset-2 data-[incomplete=false]:cursor-pointer dark:text-blue-400",
        props.className,
      )}
    />
  );
}

const components = { a: ReplyLink };

export function ReplyMarkdown({ children }: { children: string }) {
  return <Markdown components={components}>{children}</Markdown>;
}
