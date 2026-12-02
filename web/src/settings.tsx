import { useState } from "react";

import {
  Button,
  ChevronDownIcon,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Heading,
  Input,
  NativeSelect,
  Section,
  SectionHeader,
  SectionStack,
  SettingsGroup,
  SettingsRow,
  Switch,
} from "@flora/florets";

import {
  preferenceFields,
  preferenceUnit,
  type EditablePreferences,
  type PreferencePage,
} from "./preferences";

type Change = <K extends keyof EditablePreferences>(name: K, value: EditablePreferences[K]) => void;

type Props = {
  page: PreferencePage;
  value: EditablePreferences;
  busy: boolean;
  override: number | undefined;
  onChange: Change;
};

function NumberSetting({
  field,
  value,
  busy,
  override,
  onChange,
}: Omit<Props, "page"> & {
  field: (typeof preferenceFields)[number];
}) {
  const overridden = field.name === "maxRunning" && override !== undefined;
  const initial = overridden ? override : value[field.name];
  const [unit, setUnit] = useState(() => preferenceUnit(field, initial));
  const [input, setInput] = useState(() => String(initial / unit.factor));
  let description: string | undefined;
  if (overridden) description = "Set by host";

  return (
    <SettingsRow
      label={field.label}
      htmlFor={field.name}
      description={description}
      {...(description === undefined ? {} : { descriptionId: `${field.name}-help` })}
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Input
          id={field.name}
          name={field.name}
          type="number"
          required
          className="w-16 max-w-full"
          min={field.min / unit.factor}
          max={field.max / unit.factor}
          step={field.units ? "any" : (field.step ?? 1)}
          value={input}
          aria-describedby={description === undefined ? undefined : `${field.name}-help`}
          disabled={busy || overridden}
          onChange={(event) => {
            setInput(event.target.value);
            const number = event.target.valueAsNumber * unit.factor;
            onChange(field.name, field.units ? Math.round(number) : number);
          }}
        />
        {field.units && (
          <NativeSelect
            width="content"
            aria-label={`${field.label} unit`}
            value={unit.factor}
            disabled={busy}
            onChange={(event) => {
              const next = field.units?.find((item) => item.factor === Number(event.target.value));
              if (!next) return;
              if (input !== "") setInput(String((Number(input) * unit.factor) / next.factor));
              setUnit(next);
            }}
          >
            {field.units.map((item) => (
              <option key={item.factor} value={item.factor}>
                {item.label}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
    </SettingsRow>
  );
}

export function PreferenceFields(props: Props) {
  const { page, value, busy, onChange } = props;
  const [advanced, setAdvanced] = useState(false);
  const fields = preferenceFields.filter(
    (field) => field.page === page && field.name !== "pidsLimit",
  );
  const processLimit = preferenceFields.find((field) => field.name === "pidsLimit");
  const titles = {
    general: "Notifications",
    security: "Sessions",
    chats: "Resources",
    system: "Execution",
  };
  return (
    <SectionStack>
      <Section>
        <SectionHeader inset>
          <Heading level={2}>{titles[page]}</Heading>
        </SectionHeader>
        <SettingsGroup>
          {fields.map((field) => (
            <NumberSetting key={field.name} {...props} field={field} />
          ))}
          {page === "general" && (
            <SettingsRow label="Play a sound when a chat finishes work" htmlFor="sound">
              <Switch
                id="sound"
                name="sound"
                defaultChecked={value.sound}
                disabled={busy}
                onCheckedChange={(checked) => {
                  onChange("sound", checked);
                }}
              />
            </SettingsRow>
          )}
        </SettingsGroup>
      </Section>
      {page === "chats" && (
        <>
          <Section>
            <SectionHeader inset>
              <Heading level={2}>Git author</Heading>
            </SectionHeader>
            <SettingsGroup>
              <SettingsRow label="Name" htmlFor="authorName">
                <Input
                  id="authorName"
                  name="authorName"
                  aria-label="Git author name"
                  required
                  maxLength={200}
                  defaultValue={value.authorName}
                  disabled={busy}
                  onChange={(event) => {
                    onChange("authorName", event.target.value);
                  }}
                />
              </SettingsRow>
              <SettingsRow label="Email" htmlFor="authorEmail">
                <Input
                  id="authorEmail"
                  name="authorEmail"
                  aria-label="Git author email"
                  type="email"
                  required
                  maxLength={254}
                  defaultValue={value.authorEmail}
                  disabled={busy}
                  onChange={(event) => {
                    onChange("authorEmail", event.target.value);
                  }}
                />
              </SettingsRow>
            </SettingsGroup>
          </Section>
          <Collapsible open={advanced} onOpenChange={setAdvanced}>
            <CollapsibleTrigger render={<Button variant="ghost" className="mx-px mb-3 px-4" />}>
              Advanced <ChevronDownIcon className={advanced ? "rotate-180" : ""} />
            </CollapsibleTrigger>
            <CollapsibleContent
              keepMounted
              onInvalid={() => {
                setAdvanced(true);
              }}
            >
              <SettingsGroup>
                {processLimit && <NumberSetting {...props} field={processLimit} />}
              </SettingsGroup>
            </CollapsibleContent>
          </Collapsible>
        </>
      )}
    </SectionStack>
  );
}
