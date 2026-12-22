import { useState, useRef } from "react";
import { toast } from "sonner";

import {
  Button,
  Calendar,
  ChevronDownIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleSlashIcon,
  ClockIcon,
  Heading,
  Input,
  Link,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  Section,
  SectionHeader,
  SettingsGroup,
  Text,
  TraceLine,
  TraceIcon,
  TraceTitle,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
  EllipsisIcon,
  ExternalLinkIcon,
  cn,
} from "@flora/florets";

import { automationSchema, type Automation } from "./automation-schemas";
import { followUpTime, localInput } from "./follow-up-time";
import { errorMessage, request } from "./request";

function Editor({
  item,
  busy,
  save,
  dismiss,
}: {
  item: Automation;
  busy: boolean;
  save: (at: string) => void;
  dismiss: () => void;
}) {
  const [dates, setDates] = useState(() => {
    const today = new Date();
    const due = new Date(item.nextRun);
    return { today, day: due < today ? today : due };
  });
  const { today, day } = dates;
  const [date] = localInput(day, item.timeZone).split("T");
  const time = useRef<HTMLInputElement>(null);
  return (
    <>
      <PopoverTitle className="sr-only">Reschedule follow-up</PopoverTitle>
      <Calendar
        mode="single"
        required
        timeZone={item.timeZone}
        selected={day}
        defaultMonth={day}
        onSelect={(selected) => {
          setDates({ today, day: selected });
        }}
        disabled={{ before: today }}
        className="mx-auto text-foreground [--cell-size:2.25rem]"
        classNames={{ week: "mt-0.5 flex w-full", month: "flex w-full flex-col gap-2" }}
      />
      <form
        className="flex flex-col gap-3 border-t p-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (time.current) save(`${date}T${time.current.value}`);
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <Input
            aria-label={`Follow-up time in ${item.timeZone}`}
            className="w-auto shrink-0 tabular-nums [&::-webkit-calendar-picker-indicator]:hidden"
            type="time"
            required
            ref={time}
            defaultValue={localInput(new Date(item.nextRun), item.timeZone).slice(11)}
          />
          <Text size="xs" tone="muted" className="min-w-0 wrap-anywhere">
            {item.timeZone.split("/").at(-1)?.replaceAll("_", " ")}
          </Text>
        </div>
        <div className="flex items-center gap-2 *:flex-1">
          <Button size="sm" variant="outline" disabled={busy} type="button" onClick={dismiss}>
            Cancel
          </Button>
          <Button size="sm" disabled={busy} type="submit">
            Save
          </Button>
        </div>
      </form>
    </>
  );
}

export function FollowUp({ item, inChat = false }: { item: Automation; inChat?: boolean }) {
  const [saved, setSaved] = useState<Automation>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const a = saved && saved.revision > item.revision ? saved : item;
  const run = a.latestRun?.scheduledAt === a.nextRun ? a.latestRun : undefined;
  const status = a.enabled ? "scheduled" : (run?.status ?? "canceled");
  const missed = status === "missed";
  const failed = status === "failed" || missed;
  const done = status === "completed";
  let Icon = ClockIcon;
  if (done) Icon = CircleCheckIcon;
  else if (failed) Icon = CircleAlertIcon;
  else if (status === "canceled" || status === "stopped") Icon = CircleSlashIcon;
  const icon = (
    <Icon
      aria-hidden="true"
      className={cn(
        "size-4 shrink-0 text-muted-foreground",
        done && "text-green-700 dark:text-green-400",
        failed && "text-destructive",
      )}
    />
  );
  const label = followUpTime(a.nextRun, a.timeZone);
  const time = (
    <time dateTime={a.nextRun} title={`${label} · ${a.timeZone}`}>
      {inChat ? followUpTime(a.nextRun, a.timeZone, true) : label}
    </time>
  );
  async function update(at?: string) {
    setBusy(true);
    try {
      const result = await request(automationSchema, `automations/${a.id}/follow-up`, {
        method: "PUT",
        body: { revision: a.revision, cancel: at === undefined, at, timeZone: a.timeZone },
      });
      setSaved(result);
      setOpen(false);
    } catch (error) {
      toast.error(errorMessage(error, "Could not update the follow-up."));
    } finally {
      setBusy(false);
    }
  }
  const edit = (a.enabled || missed) && (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size={inChat ? "xs" : "sm"}
            className={
              inChat
                ? "h-auto min-h-6 min-w-0 shrink px-1.5 font-normal whitespace-normal text-foreground/85"
                : ""
            }
            aria-label={`Reschedule follow-up, ${label}`}
            disabled={busy}
          />
        }
      >
        {inChat && a.enabled ? time : "Reschedule"}
        <ChevronDownIcon aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        align={inChat ? "start" : "end"}
        className="max-h-(--available-height) w-fit max-w-[calc(100vw-1rem)] gap-0 overflow-auto p-0"
      >
        <Editor
          item={a}
          busy={busy}
          save={(at) => {
            void update(at);
          }}
          dismiss={() => {
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
  const cancel = !inChat && a.enabled && (
    <Button
      size="sm"
      variant="ghost"
      aria-label="Cancel follow-up"
      disabled={busy}
      onClick={() => {
        void update();
      }}
    >
      Cancel follow-up
    </Button>
  );
  const reason = run?.reason;
  const note = reason !== undefined && reason !== "" && (
    <Text tone="muted" size="sm" className="wrap-anywhere">
      {reason}
    </Text>
  );
  if (inChat) {
    return (
      <div data-slot="follow-up" className="flex min-w-0 flex-col gap-1">
        <TraceLine className={a.enabled ? "gap-1" : "flex-wrap"}>
          <Link
            href={`#automations/${a.id}`}
            className="mr-0.5 flex shrink-0 items-center gap-1.5 rounded-sm font-medium text-foreground/85 no-underline hover:underline"
          >
            <TraceIcon>{icon}</TraceIcon>
            <TraceTitle>Follow-up</TraceTitle>
          </Link>
          {!a.enabled && (
            <>
              <span className="capitalize">{status}</span>
              {!missed && <span className="text-xs">{time}</span>}
            </>
          )}
          {edit}
          {a.enabled && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Follow-up options"
                    disabled={busy}
                  />
                }
              >
                <EllipsisIcon className="size-4" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-44" align="end">
                <DropdownMenuItem
                  nativeButton={false}
                  render={
                    <a href={`#automations/${a.id}`}>
                      <ExternalLinkIcon aria-hidden="true" />
                      View details
                    </a>
                  }
                />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => {
                    void update();
                  }}
                >
                  <CircleSlashIcon aria-hidden="true" />
                  Cancel follow-up
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </TraceLine>
        <div className="ml-5 text-[13px] text-muted-foreground">
          <p className="line-clamp-2 wrap-anywhere">{a.instructions}</p>
          {note}
        </div>
      </div>
    );
  }
  const started =
    run?.startedAt === undefined ? undefined : followUpTime(run.startedAt, a.timeZone);
  const delayed = started !== undefined && started !== label;
  return (
    <Section>
      <SectionHeader inset>
        <Heading
          level={2}
          className={cn(
            "wrap-anywhere whitespace-pre-wrap",
            a.instructions.length < 160 ? "text-lg tracking-tight" : "text-sm font-normal",
          )}
        >
          {a.instructions}
        </Heading>
      </SectionHeader>
      <SettingsGroup>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="mt-0.5">{icon}</span>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="font-medium capitalize">{status}</span>
              <Text size="sm" tone="muted">
                {delayed && "Scheduled for "}
                {time}
              </Text>
              {delayed && (
                <Text size="sm" tone="muted">
                  Started {started}
                </Text>
              )}
              {note}
            </div>
          </div>
          {(a.enabled || missed) && (
            <div className="flex flex-wrap items-center gap-2">
              {edit}
              {cancel}
            </div>
          )}
        </div>
      </SettingsGroup>
    </Section>
  );
}
