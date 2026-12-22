import { useState, useRef, useEffect } from "react";
import { toast } from "sonner";

import { Button, Card, ClockIcon, Input, Link } from "@flora/florets";

import { automationSchema, type Automation } from "./automation-schemas";
import { errorMessage, request } from "./request";

function localInput(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}`;
}

export function FollowUp({ item, inChat = false }: { item: Automation; inChat?: boolean }) {
  const [saved, setSaved] = useState<Automation>();
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);
  const [busy, setBusy] = useState(false);
  const a = saved && saved.revision > item.revision ? saved : item;
  const due = new Date(a.nextRun);
  const run = a.latestRun?.scheduledAt === a.nextRun ? a.latestRun : undefined;
  const status = a.enabled ? "Scheduled" : (run?.status ?? "Canceled");
  const stamp = due.toLocaleString(undefined, {
    timeZone: a.timeZone,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "shortOffset",
  });
  async function update(at?: string) {
    setBusy(true);
    try {
      const result = await request(automationSchema, `automations/${a.id}/follow-up`, {
        method: "PUT",
        body: { revision: a.revision, cancel: at === undefined, at, timeZone: a.timeZone },
      });
      setSaved(result);
      setEditing(false);
    } catch (error) {
      toast.error(errorMessage(error, "Could not update the follow-up."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card size="sm" className="mt-3 min-w-0 gap-2 px-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <ClockIcon aria-hidden="true" className="size-4 text-muted-foreground" />
        {inChat ? (
          <Link href={`#automations/${a.id}`}>Follow-up</Link>
        ) : (
          <Link href={`#chats/${a.publicChatID}`}>Open chat</Link>
        )}
        <span className="text-xs text-muted-foreground capitalize">{status}</span>
      </div>
      <p className="wrap-anywhere whitespace-pre-wrap">{a.instructions}</p>
      <time className="text-xs wrap-anywhere text-muted-foreground" dateTime={a.nextRun}>
        {stamp} · {a.timeZone}
      </time>
      {inChat && !a.enabled && run && run.reason !== "" && (
        <p className="text-xs text-muted-foreground">{run.reason}</p>
      )}
      {(a.enabled || status === "missed") &&
        (editing ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (field.current) void update(field.current.value);
            }}
          >
            <Input
              aria-label={`Follow-up time in ${a.timeZone}`}
              className="w-auto max-w-full"
              type="datetime-local"
              name="at"
              required
              ref={field}
              defaultValue={localInput(due, a.timeZone)}
            />
            <Button size="sm" disabled={busy} type="submit">
              Save
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              type="button"
              onClick={() => {
                setEditing(false);
              }}
            >
              Discard
            </Button>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setEditing(true);
              }}
            >
              Reschedule
            </Button>
            {a.enabled && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  void update();
                }}
              >
                Cancel follow-up
              </Button>
            )}
          </div>
        ))}
    </Card>
  );
}
