import { useState } from "react";

import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
  Item,
  ItemContent,
  ItemTitle,
  ListGroup,
} from "@flora/florets";

import type { Part } from "./chat-schemas";
import { useSubagents, subagentLabel, subagentStatus, subagentSession } from "./subagent-state";
import { formatDuration } from "./transcript";

export function SubagentMenuItems() {
  const { agents, open } = useSubagents();
  if (agents.length === 0) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <p className="px-2 py-1 text-xs text-muted-foreground">Subagents</p>
      {agents.map((agent) => (
        <DropdownMenuItem
          key={agent.id}
          onClick={() => {
            open(agent.id);
          }}
        >
          <span className="min-w-0">
            <span className="block">{subagentLabel(agent)}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {agent.title || "Delegated task"}
            </span>
          </span>
          <span className="ml-auto text-xs text-muted-foreground">{subagentStatus(agent)}</span>
        </DropdownMenuItem>
      ))}
    </>
  );
}
export function SubagentList() {
  const { agents, open } = useSubagents();
  if (agents.length === 0) return null;
  return (
    <section aria-label="Subagents" className="mt-4">
      <ListGroup label="Subagents" count={agents.length} listLabel="Subagents">
        {agents.map((agent) => {
          const title = agent.title || "Delegated task";
          const parent = agents.find((item) => item.id === agent.parentID);
          const label = parent
            ? `${subagentLabel(parent)} › ${subagentLabel(agent)}`
            : subagentLabel(agent);
          const status = subagentStatus(agent);
          return (
            <li key={agent.id} className="min-w-0">
              <Item
                size="list"
                className="min-w-0 justify-start text-left"
                render={
                  <button
                    type="button"
                    aria-label={`${title}; ${label}; ${status}`}
                    onClick={() => {
                      open(agent.id);
                    }}
                  />
                }
              >
                <ItemContent className="w-full !flex-col !items-start !gap-0.5 text-left sm:!flex-col sm:!items-start sm:!gap-0.5">
                  <ItemTitle title={title}>{title}</ItemTitle>
                  <span className="block truncate text-xs text-muted-foreground">
                    {label}, {status}
                  </span>
                </ItemContent>
              </Item>
            </li>
          );
        })}
      </ListGroup>
    </section>
  );
}
export function SubagentLink({ part }: { part: Part }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const { agents, open } = useSubagents();
  const childID = subagentSession(part);
  const agent = agents.find(
    (item) =>
      item.id === childID && (part.sessionID === undefined || item.parentID === part.sessionID),
  );
  if (!agent) return <span>Subagent</span>;
  const time = part.state?.time;
  return (
    <HoverCard open={previewOpen} onOpenChange={setPreviewOpen}>
      <HoverCardTrigger
        onMouseEnter={() => {
          setPreviewOpen(true);
        }}
        onFocus={() => {
          setPreviewOpen(true);
        }}
        onBlur={() => {
          setPreviewOpen(false);
        }}
        render={<button type="button" aria-label={subagentLabel(agent)} />}
        className="rounded-sm text-[13px] leading-5 font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          setPreviewOpen(false);
          open(agent.id);
        }}
      >
        {subagentLabel(agent)}
      </HoverCardTrigger>
      <HoverCardContent className="w-72 space-y-2">
        <p className="text-xs text-muted-foreground">{subagentLabel(agent)}</p>
        <p className="text-sm">{agent.title || "Delegated task"}</p>
        <p className="border-t pt-2 text-xs text-muted-foreground">
          {subagentStatus(agent)}
          {agent.collection !== "complete" && ", History incomplete"}
          {time?.end !== undefined && `, ${formatDuration(Math.max(0, time.end - time.start))}`}
        </p>
      </HoverCardContent>
    </HoverCard>
  );
}
