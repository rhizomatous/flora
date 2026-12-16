import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import {
  Alert,
  Button,
  Calendar,
  CalendarIcon,
  ChevronRightIcon,
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  ToggleGroup,
  ToggleGroupItem,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  Card,
  CardContent,
  LoadingStatus,
  Empty,
  Heading,
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@flora/florets";
import { useIsMobile } from "@flora/florets/hooks/use-mobile";

import { PageTitle, PageTopbar } from "./page-frame";
import { errorMessage, isExpired, request } from "./request";
import { usageReportSchema, type UsageReport, type UsageGroup } from "./usage-schemas";

type Metric = "cost" | "tokens";
const presets = [
  { id: "24h", days: 1 },
  { id: "7d", days: 7 },
  { id: "30d", days: 30 },
];
const dateLabel = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
function money(value: number | null) {
  if (value === null) return "Unknown";
  if (value > 0 && value < 0.01) return "<$0.01";
  return `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
const count = (value: number) => value.toLocaleString();
const amount = (row: UsageGroup, metric: Metric) =>
  metric === "cost" ? (row.costUSD ?? 0) : row.tokens;

function MetricButtons({ value, onChange }: { value: Metric; onChange: (metric: Metric) => void }) {
  return (
    <ToggleGroup
      aria-label="Usage metric"
      size="sm"
      value={[value]}
      onValueChange={(values) => {
        const selected = values[0];
        if (selected === "cost" || selected === "tokens") onChange(selected);
      }}
    >
      {(["cost", "tokens"] as const).map((metric) => (
        <ToggleGroupItem key={metric} value={metric}>
          {metric === "cost" ? "Cost" : "Tokens"}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function UsageChart({ report, metric }: { report: UsageReport; metric: Metric }) {
  const maximum = Math.max(1, ...report.series.map((row) => amount(row, metric)));
  return (
    <div className="mt-6" aria-label={`${metric === "cost" ? "Cost" : "Tokens"} over time`}>
      <div className="mb-2 text-xs text-muted-foreground">
        {metric === "cost" ? money(maximum) : count(maximum)}
      </div>
      <div className="flex h-44 items-end gap-1 border-b border-border">
        {report.series.map((row) => (
          <Tooltip key={row.id}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={`${new Date(row.id).toLocaleString(undefined, { timeZone: "UTC" })} UTC: ${metric === "cost" ? money(row.costUSD) : count(row.tokens)}`}
                  className="group flex h-full min-w-0 flex-1 items-end rounded-t-sm focus-visible:outline-2 focus-visible:outline-ring"
                />
              }
            >
              <span
                className="block w-full rounded-t-sm bg-foreground/65 group-hover:bg-foreground"
                style={{
                  height: `${Math.max(amount(row, metric) > 0 ? 1 : 0, (amount(row, metric) / maximum) * 100)}%`,
                }}
              />
            </TooltipTrigger>
            <TooltipContent>
              {new Date(row.id).toLocaleString(undefined, { timeZone: "UTC" })} UTC
              <br />
              {metric === "cost" ? money(row.costUSD) : `${count(row.tokens)} tokens`}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted-foreground">
        <span>{dateLabel(report.from)}</span>
        <span>UTC, {report.bucket === "hour" ? "Hourly" : "Daily"}</span>
        <span>{dateLabel(new Date(new Date(report.to).getTime() - 1).toISOString())}</span>
      </div>
    </div>
  );
}

function Breakdown({ report, metric }: { report: UsageReport; metric: Metric }) {
  const [group, setGroup] = useState("projects");
  const rows = (group === "projects" ? report.projects : report.models).toSorted(
    (a, b) => amount(b, metric) - amount(a, metric),
  );
  const maximum = Math.max(1, ...rows.map((row) => amount(row, metric)));
  return (
    <section aria-labelledby="breakdown-heading" className="min-w-0">
      <div className="mb-3 flex items-center justify-between gap-4">
        <Heading level={2} id="breakdown-heading" className="text-base">
          Breakdown
        </Heading>
        <Select
          items={[
            { value: "projects", label: "By project" },
            { value: "models", label: "By model" },
          ]}
          value={group}
          onValueChange={(value) => {
            if (value !== null) setGroup(value);
          }}
        >
          <SelectTrigger aria-label="Group usage by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false}>
            <SelectItem value="projects">By project</SelectItem>
            <SelectItem value="models">By model</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.id}>
            <div className="mb-1.5 flex justify-between gap-4 text-sm">
              <span className="truncate" title={row.label}>
                {row.label}
              </span>
              <span className="shrink-0 tabular-nums">
                {metric === "cost" ? money(row.costUSD) : count(row.tokens)}
              </span>
            </div>
            <div className="h-1 rounded-full bg-muted">
              <div
                className="h-1 rounded-full bg-foreground/60"
                style={{ width: `${(amount(row, metric) / maximum) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const chatsPerPage = 25;

function chatPages(page: number, last: number) {
  if (last <= 5) return Array.from({ length: last }, (_, index) => index + 1);
  if (page <= 3) return [1, 2, 3, "more", last];
  if (page >= last - 2) return [1, "earlier", last - 2, last - 1, last];
  return [1, "earlier", page, "more", last];
}

function History({ rows }: { rows: UsageReport["chats"] }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [sort, setSort] = useState("cost");
  const [selectedPage, setSelectedPage] = useState(1);
  const sorted = useMemo(() => {
    if (sort === "activity") {
      return rows.toSorted((a, b) => b.lastActivity.localeCompare(a.lastActivity));
    }
    const metric = sort === "tokens" ? "tokens" : "cost";
    return rows.toSorted((a, b) => amount(b, metric) - amount(a, metric));
  }, [rows, sort]);
  const lastPage = Math.max(1, Math.ceil(rows.length / chatsPerPage));
  const page = Math.min(selectedPage, lastPage);
  const start = (page - 1) * chatsPerPage;

  function goToPage(target: number) {
    if (target === page) return;
    setSelectedPage(target);
    // Wait for the new rows so the heading can reach the top even after a short last page.
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView();
    });
  }

  return (
    <section aria-labelledby="history-heading" className="mt-7">
      <div className="mb-3 flex items-center justify-between">
        <Heading
          level={2}
          id="history-heading"
          ref={heading}
          tabIndex={-1}
          className="scroll-mt-6 rounded-sm text-base focus-visible:outline-2 focus-visible:outline-ring"
        >
          Chats
        </Heading>
        <Select
          items={[
            { value: "cost", label: "Highest cost" },
            { value: "tokens", label: "Most tokens" },
            { value: "activity", label: "Last usage" },
          ]}
          value={sort}
          onValueChange={(value) => {
            if (value !== null) {
              setSort(value);
              setSelectedPage(1);
            }
          }}
        >
          <SelectTrigger aria-label="Sort chats">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" alignItemWithTrigger={false}>
            <SelectItem value="cost">Highest cost</SelectItem>
            <SelectItem value="tokens">Most tokens</SelectItem>
            <SelectItem value="activity">Last usage</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <Table>
        <TableHeader className="border-b text-xs text-muted-foreground">
          <TableRow>
            <TableHead className="py-2 font-medium">Chat</TableHead>
            <TableHead className="px-4 font-medium">Project</TableHead>
            <TableHead className="px-4 text-right font-medium">Est. cost</TableHead>
            <TableHead className="px-4 text-right font-medium">Tokens</TableHead>
            <TableHead className="text-right font-medium">Last usage</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.slice(start, start + chatsPerPage).map((row) => (
            <TableRow key={row.id} className="border-b border-border">
              <TableCell className="min-w-48 py-2.5">
                <a
                  href={`#chats/${encodeURIComponent(row.publicChatID)}`}
                  className="rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {row.label}
                </a>
              </TableCell>
              <TableCell className="px-4 text-muted-foreground">{row.project}</TableCell>
              <TableCell className="px-4 text-right tabular-nums">{money(row.costUSD)}</TableCell>
              <TableCell className="px-4 text-right tabular-nums">{count(row.tokens)}</TableCell>
              <TableCell className="text-right whitespace-nowrap text-muted-foreground">
                {dateLabel(row.lastActivity)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {lastPage > 1 && (
        <Pagination aria-label="Chat pages" className="mt-4">
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                as="button"
                disabled={page === 1}
                onClick={() => {
                  goToPage(page - 1);
                }}
              />
            </PaginationItem>
            {chatPages(page, lastPage).map((item) => (
              <PaginationItem key={item}>
                {typeof item === "number" ? (
                  <PaginationLink
                    as="button"
                    aria-label={`Page ${item}`}
                    isActive={item === page}
                    onClick={() => {
                      goToPage(item);
                    }}
                  >
                    {item}
                  </PaginationLink>
                ) : (
                  <PaginationEllipsis />
                )}
              </PaginationItem>
            ))}
            <PaginationItem>
              <PaginationNext
                as="button"
                disabled={page === lastPage}
                onClick={() => {
                  goToPage(page + 1);
                }}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </section>
  );
}

function UsageResults({
  from,
  to,
  onExpired,
}: {
  from: string;
  to: string;
  onExpired: () => void;
}) {
  const [report, setReport] = useState<UsageReport>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [metric, setMetric] = useState<Metric>("cost");
  const expired = useEffectEvent(onExpired);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const next = await request(usageReportSchema, `usage?${new URLSearchParams({ from, to })}`);
        if (active) {
          setReport(next);
          setError("");
        }
      } catch (e) {
        if (active) {
          setError(errorMessage(e, "Could not load usage."));
          if (isExpired(e)) expired();
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- An explicit retry must repeat the same request.
  }, [from, to, attempt]);
  if (error !== "") {
    return (
      <Alert className="mt-6" variant="destructive">
        {error}
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setAttempt(attempt + 1);
          }}
        >
          Retry
        </Button>
      </Alert>
    );
  }
  if (report === undefined) {
    return <LoadingStatus className="py-12">Loading usage…</LoadingStatus>;
  }
  if (report.total.steps === 0) {
    return (
      <Empty role="status" className="py-16 text-sm text-muted-foreground">
        No usage in this period.
      </Empty>
    );
  }
  return (
    <>
      <div className="mt-5 grid gap-5 lg:grid-cols-[2fr_1fr]">
        <Card role="region" aria-label="Usage over time" className="min-w-0">
          <CardContent>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-3xl font-semibold tabular-nums">
                  {metric === "cost" ? money(report.total.costUSD) : count(report.total.tokens)}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {metric === "cost" ? "Estimated model cost" : "Tokens"}
                </p>
              </div>
              <MetricButtons value={metric} onChange={setMetric} />
            </div>
            <UsageChart report={report} metric={metric} />
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <Breakdown report={report} metric={metric} />
          </CardContent>
        </Card>
      </div>
      <Collapsible className="mt-4 text-sm text-muted-foreground">
        <CollapsibleTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              className="group/disclosure -ml-2 h-auto max-w-full justify-start text-left font-normal whitespace-normal text-muted-foreground"
            />
          }
        >
          <ChevronRightIcon
            aria-hidden="true"
            className="size-3.5 transition-transform group-aria-expanded/disclosure:rotate-90"
          />
          <span>Token breakdown ({count(report.total.tokens)} tokens)</span>
        </CollapsibleTrigger>
        <CollapsibleContent keepMounted>
          <dl className="mt-3 grid max-w-md grid-cols-2 gap-2">
            {[
              ["Input", report.total.input],
              ["Output", report.total.output],
              ["Reasoning", report.total.reasoning],
              ["Cache read", report.total.cacheRead],
              ["Cache write", report.total.cacheWrite],
            ].map(([label, value]) => (
              <div key={label} className="contents">
                <dt>{label}</dt>
                <dd className="text-right tabular-nums">{value?.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs">
            Total includes input, output, and cache tokens. Reasoning is shown separately because it
            may already be included in output.
          </p>
        </CollapsibleContent>
      </Collapsible>
      <History rows={report.chats} />
    </>
  );
}

const dayMs = 86_400_000;
const rangeLabel = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
type UsageRange = { from: Date; to: Date };

function CustomRangePicker({
  range,
  onChange,
}: {
  range: UsageRange;
  onChange: (range: UsageRange) => void;
}) {
  const mobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<Date>();
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setStart(undefined);
      }}
    >
      <PopoverTrigger
        render={
          <Button variant="outline" size="sm" className="font-normal max-sm:order-last">
            <CalendarIcon data-icon="inline-start" />
            <span className="sr-only">Custom date range </span>
            {rangeLabel.formatRange(range.from, range.to)}
          </Button>
        }
      />
      <PopoverContent
        aria-label="Custom date range"
        align="start"
        className="max-h-(--available-height) w-auto overflow-y-auto p-0"
        initialFocus={false}
      >
        <Calendar
          mode="range"
          required
          resetOnSelect
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- Opening the picker moves focus to the selected day for arrow navigation.
          autoFocus
          className="[--cell-size:--spacing(9)]"
          timeZone="UTC"
          defaultMonth={range.from}
          numberOfMonths={mobile ? 1 : 2}
          showOutsideDays={false}
          selected={start === undefined ? range : { from: start }}
          disabled={(day) =>
            start !== undefined && Math.abs(day.getTime() - start.getTime()) > 365 * dayMs
          }
          onSelect={({ from, to }) => {
            if (from === undefined || to === undefined) {
              setStart(from);
              return;
            }
            onChange({ from, to });
            setStart(undefined);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function UsagePage({ onExpired }: { onExpired: () => void }) {
  const [preset, setPreset] = useState("7d");
  const [now, setNow] = useState(() => new Date());
  const [range, setRange] = useState(() => {
    const to = new Date(now);
    to.setUTCHours(0, 0, 0, 0);
    return { from: new Date(to.getTime() - 7 * dayMs), to };
  });
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const days = presets.find((option) => option.id === preset)?.days ?? 7;
  const from = new Date(
    preset === "custom" ? range.from.getTime() : now.getTime() - days * dayMs,
  ).toISOString();
  // Reports exclude the upper bound. Include the entire last UTC day selected in Calendar.
  const to = new Date(
    preset === "custom" ? range.to.getTime() + dayMs : now.getTime(),
  ).toISOString();
  return (
    <section aria-labelledby="usage-heading">
      <PageTopbar>
        <PageTitle id="usage-heading" ref={heading} tabIndex={-1}>
          Usage
        </PageTitle>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setNow(new Date());
          }}
        >
          Refresh
        </Button>
      </PageTopbar>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label="Date range"
          size="sm"
          value={[preset]}
          className="flex-wrap"
          onValueChange={(values) => {
            const selected = values[0];
            if (typeof selected === "string") {
              setPreset(selected);
              setNow(new Date());
            }
          }}
        >
          {[...presets.map((option) => option.id), "custom"].map((id) => (
            <ToggleGroupItem key={id} value={id}>
              {id === "custom" ? "Custom" : id}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {preset === "custom" && <CustomRangePicker range={range} onChange={setRange} />}
        <span className="ml-auto text-xs text-muted-foreground">UTC</span>
      </div>
      <UsageResults
        key={`${from}/${to}/${now.toISOString()}`}
        from={from}
        to={to}
        onExpired={onExpired}
      />
    </section>
  );
}
