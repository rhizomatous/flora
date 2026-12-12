import { Tooltip, TooltipTrigger, TooltipContent, WifiOffIcon } from "@flora/florets";

/** Reserves space for connection status without turning navigation controls into status controls. */
export function ConnectionIndicator({ label }: { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        disabled={!label}
        role={label ? "img" : undefined}
        aria-label={label || undefined}
        aria-hidden={!label || undefined}
        tabIndex={label ? 0 : -1}
        className="flex size-[26px] shrink-0 cursor-default items-center justify-center rounded-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {label && <WifiOffIcon aria-hidden="true" className="size-3.5" />}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}
