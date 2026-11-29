import {
  Heading,
  Input,
  Section,
  SectionHeader,
  SectionStack,
  SettingsGroup,
  SettingsRow,
  Switch,
} from "@flora/florets";

import { preferenceFields } from "./preferences";
import type { Preferences } from "./settings-schemas";

export function PreferenceFields({
  value,
  busy,
  override,
}: {
  value: Preferences;
  busy: boolean;
  override: number | undefined;
}) {
  return (
    <SectionStack>
      <Section>
        <SectionHeader inset>
          <Heading level={2}>Defaults and limits</Heading>
        </SectionHeader>
        <SettingsGroup>
          {preferenceFields.map((field) => {
            const overrideDescription =
              field.name === "maxRunning" && override !== undefined
                ? {
                    description: `Active limit: ${override}`,
                    descriptionId: `${field.name}-help`,
                  }
                : {};
            return (
              <SettingsRow
                key={field.name}
                label={field.label}
                htmlFor={field.name}
                {...overrideDescription}
              >
                <Input
                  id={field.name}
                  key={String(value[field.name])}
                  className="w-full"
                  name={field.name}
                  type="number"
                  required
                  min={field.min}
                  max={field.max}
                  step={field.step ?? 1}
                  defaultValue={value[field.name]}
                  aria-describedby={
                    "descriptionId" in overrideDescription
                      ? overrideDescription.descriptionId
                      : undefined
                  }
                  disabled={busy}
                />
              </SettingsRow>
            );
          })}
        </SettingsGroup>
      </Section>
      <Section>
        <SectionHeader inset>
          <Heading level={2}>Git author</Heading>
        </SectionHeader>
        <SettingsGroup>
          <SettingsRow label="Git author name" htmlFor="authorName">
            <Input
              id="authorName"
              key={value.authorName}
              className="w-full"
              name="authorName"
              required
              maxLength={200}
              defaultValue={value.authorName}
              disabled={busy}
            />
          </SettingsRow>
          <SettingsRow label="Git author email" htmlFor="authorEmail">
            <Input
              id="authorEmail"
              key={value.authorEmail}
              className="w-full"
              name="authorEmail"
              type="email"
              required
              maxLength={254}
              defaultValue={value.authorEmail}
              disabled={busy}
            />
          </SettingsRow>
        </SettingsGroup>
      </Section>
      <Section>
        <SectionHeader inset>
          <Heading level={2}>Notifications</Heading>
        </SectionHeader>
        <SettingsGroup>
          <SettingsRow label="Play a sound when a chat finishes work" htmlFor="sound">
            <Switch
              id="sound"
              name="sound"
              value="true"
              key={String(value.sound)}
              defaultChecked={value.sound}
              disabled={busy}
            />
          </SettingsRow>
        </SettingsGroup>
      </Section>
    </SectionStack>
  );
}
