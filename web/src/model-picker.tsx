import {
  CheckIcon,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuItem,
  DropdownMenuGroup,
  Spinner,
} from "@flora/florets";

import type { Execution } from "./chat-schemas";
import { ModelIcon } from "./model-icon";
import { effortLabel } from "./model-label";
import type { ModelOption } from "./model-options";

function providerName(provider: string) {
  if (provider === "openai") return "OpenAI";
  if (provider === "anthropic") return "Anthropic";
  if (provider === "google") return "Google";
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}
const rateFormat = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 });
function rate(value: number) {
  return `$${rateFormat.format(value)}`;
}

/** Search stays visible while rows scroll, and matches names, IDs, and providers across groups. */
export function ModelPicker({
  models,
  withEffort = false,
  selected,
  loading,
  onSelect,
  inherited,
}: {
  inherited?: { label: string; selected: boolean; onSelect: () => void } | undefined;
  models: ModelOption[];
  withEffort?: boolean;
  selected: Execution | undefined;
  loading: boolean;
  onSelect: (model: ModelOption, variant: string) => void;
}) {
  const groups = new Map<string, ModelOption[]>();
  for (const model of models) {
    const key = model.provider;
    const entries = groups.get(key) ?? [];
    entries.push(model);
    groups.set(key, entries);
  }
  return loading ? (
    <DropdownMenuItem value="loading" disabled className="text-muted-foreground">
      <Spinner />
      Loading models…
    </DropdownMenuItem>
  ) : (
    <>
      {inherited && (
        <DropdownMenuGroup className="border-b border-border p-1!">
          <DropdownMenuItem
            value="inherit"
            label={inherited.label}
            data-checked={inherited.selected}
            onSelect={inherited.onSelect}
          >
            {inherited.label}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      )}
      {[...groups.entries()]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([provider, entries]) => (
          <DropdownMenuGroup
            key={provider}
            className="border-t border-border p-1! first:border-t-0"
            label={
              <span className="flex items-center gap-2">
                <ModelIcon provider={provider} model={undefined} />
                {providerName(provider)}
              </span>
            }
          >
            {entries.map((model) => {
              const { inputPrice, outputPrice } = model;
              const priced = inputPrice !== null && outputPrice !== null;
              const prices = priced ? `${rate(inputPrice)} / ${rate(outputPrice)}` : "–";
              const description = priced
                ? `Input ${rate(inputPrice)}, output ${rate(outputPrice)} per million tokens, USD.`
                : "Pricing unavailable.";
              const value = `${provider}/${model.id}`;
              const checked = selected?.provider === provider && selected.model === model.id;
              const keywords = [model.name, model.id, provider, providerName(provider)];
              const row = {
                "aria-label": model.name,
                "aria-description": description,
                "data-checked": checked,
                className: "gap-2 px-2 py-1 [&>svg:last-child]:ml-0 [&>svg:last-child]:size-3.5",
              };
              const content = (
                <>
                  <ModelIcon provider={model.provider} model={model.id} />
                  <span className="min-w-0 flex-1 truncate" title={model.name}>
                    {model.name}
                  </span>
                  <span
                    aria-hidden="true"
                    className="shrink-0 text-xs text-muted-foreground tabular-nums"
                    title={description}
                  >
                    {prices}
                  </span>
                </>
              );
              if (withEffort && model.variants.length > 0) {
                return (
                  <DropdownMenuSub key={value}>
                    <DropdownMenuSubTrigger
                      {...row}
                      data-value={value}
                      label={[value, ...keywords].join(" ")}
                    >
                      {content}
                      {checked && <CheckIcon aria-hidden="true" />}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent
                      aria-label={`Reasoning effort for ${model.name}`}
                      className="w-40!"
                    >
                      {["", ...model.variants].map((variant) => (
                        <DropdownMenuItem
                          key={variant}
                          value={`${value}/${variant || "default"}`}
                          data-checked={checked && selected.variant === variant}
                          onSelect={() => {
                            onSelect(model, variant);
                          }}
                        >
                          {effortLabel(variant)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                );
              }
              return (
                <DropdownMenuItem
                  {...row}
                  key={value}
                  value={value}
                  keywords={keywords}
                  onSelect={() => {
                    onSelect(model, "");
                  }}
                >
                  {content}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
        ))}
    </>
  );
}
