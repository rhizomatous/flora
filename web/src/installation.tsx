import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  Alert,
  Button,
  ChevronRightIcon,
  Heading,
  Section,
  SectionHeader,
  SectionStack,
  SettingsGroup,
  Text,
} from "@flora/florets";

import { AccountSettings } from "./account-settings";
import {
  NotificationSettings,
  type NotificationAudio,
  type SystemNotifications,
} from "./notification-settings";
import { PageTitle, PageTopbar } from "./page-frame";
import type { EditablePreferences } from "./preferences";
import { errorMessage, isExpired, request } from "./request";
import { PreferenceFields } from "./settings";
import {
  settingsSchema,
  diagnosticSchema,
  type Settings,
  type Diagnostic,
} from "./settings-schemas";

const pages = [
  {
    label: "Preferences",
    entries: [
      { title: "Notifications", path: "settings/notifications" },
      { title: "Security", path: "settings/security" },
    ],
  },
  {
    label: "Workspace",
    entries: [
      { title: "Chat defaults", path: "settings/chats" },
      { title: "Connections", path: "connections" },
      { title: "Models", path: "models" },
      { title: "MCP servers", path: "mcps" },
      { title: "Projects", path: "projects" },
    ],
  },
  { label: "Administration", entries: [{ title: "System", path: "settings/system" }] },
];

function SettingsDirectory() {
  return (
    <nav aria-label="Settings pages">
      <SectionStack>
        {pages.map((group) => (
          <Section key={group.label}>
            <SectionHeader inset>
              <Heading level={2}>{group.label}</Heading>
            </SectionHeader>
            <SettingsGroup>
              {group.entries.map((entry) => (
                <a
                  key={entry.path}
                  href={`#${entry.path}`}
                  className="flex min-h-12 items-center justify-between gap-4 px-4 py-3 text-sm hover:bg-control-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  {entry.title}
                  <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                </a>
              ))}
            </SettingsGroup>
          </Section>
        ))}
      </SectionStack>
    </nav>
  );
}

function Diagnostics({ onExpired }: { onExpired: () => void }) {
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function diagnose() {
    setBusy(true);
    setError("");
    try {
      setDiagnostics(
        await request(diagnosticSchema.array(), "settings/diagnostics", {
          method: "POST",
          body: {},
        }),
      );
    } catch (cause) {
      setError(errorMessage(cause, "Could not check dependencies."));
      if (isExpired(cause)) onExpired();
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section>
      <SectionHeader inset className="flex-row flex-wrap items-center justify-between gap-3">
        <Heading level={2}>Dependency checks</Heading>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            void diagnose();
          }}
        >
          {busy ? "Checking…" : "Check dependencies"}
        </Button>
      </SectionHeader>
      {error && (
        <Alert role="alert" variant="destructive">
          {error}
        </Alert>
      )}
      <div aria-live="polite" aria-busy={busy}>
        {diagnostics && (
          <SettingsGroup>
            {diagnostics.map((item) => (
              <div key={item.name} className="space-y-1 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">{item.name}</span>
                  <span className={item.ok ? "text-muted-foreground" : "text-destructive"}>
                    {item.ok ? "OK" : "Needs attention"}
                  </span>
                </div>
                {!item.ok && <Text tone="muted">{item.message}</Text>}
              </div>
            ))}
          </SettingsGroup>
        )}
      </div>
    </Section>
  );
}

export function Installation({
  path,
  settings,
  audio,
  systemNotifications,
  busy,
  run,
  onSaved,
  onExpired,
}: {
  path: string;
  settings: Settings;
  audio: NotificationAudio;
  systemNotifications: SystemNotifications;
  busy: boolean;
  run: (task: () => Promise<void>, fallback: string) => Promise<void>;
  onSaved: (settings: Settings) => void;
  onExpired: () => void;
}) {
  const entry = pages.flatMap((group) => group.entries).find((item) => item.path === path);
  const title = entry?.title ?? "Settings";
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<{
    [K in keyof EditablePreferences]?: EditablePreferences[K] | undefined;
  }>({});
  const [baseline, setBaseline] = useState(settings.preferences);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const page = path.slice("settings/".length);
  const editable =
    page === "notifications" || page === "security" || page === "chats" || page === "system";
  useEffect(() => {
    heading.current?.focus();
  }, []);
  function change<K extends keyof EditablePreferences>(name: K, value: EditablePreferences[K]) {
    setDraft((previous) => ({ ...previous, [name]: value === baseline[name] ? undefined : value }));
  }
  const dirty = Object.values(draft).some((value) => value !== undefined);

  async function save() {
    setSaving(true);
    setError("");
    try {
      const next = await request(settingsSchema, "settings/preferences", {
        method: "PATCH",
        body: draft,
      });
      onSaved(next);
      setBaseline(next.preferences);
      setDraft({});
      setRevision((value) => value + 1);
      toast.success("Settings saved", { toasterId: "chat-organization" });
    } catch (cause) {
      setError(errorMessage(cause, "Could not save settings."));
      if (isExpired(cause)) onExpired();
    } finally {
      setSaving(false);
    }
  }
  return (
    <section aria-labelledby="settings-heading">
      <PageTopbar>
        <PageTitle
          ref={heading}
          tabIndex={-1}
          id="settings-heading"
          parents={entry ? [{ label: "Settings", href: "#settings" }] : []}
        >
          {title}
        </PageTitle>
        {editable && (
          <Button type="submit" form="settings-form" size="sm" disabled={saving || busy || !dirty}>
            {saving ? "Saving…" : "Save"}
          </Button>
        )}
      </PageTopbar>
      <SectionStack>
        {!entry && <SettingsDirectory />}
        {page === "security" && <AccountSettings busy={busy} run={run} />}
        {editable && (
          <form
            id="settings-form"
            aria-label={`${title} settings`}
            onSubmit={(event) => {
              event.preventDefault();
              if (!saving && dirty) void save();
            }}
          >
            {error && (
              <Alert role="alert" variant="destructive" className="mb-4">
                {error}
              </Alert>
            )}
            {page === "notifications" ? (
              <NotificationSettings
                sound={draft.sound ?? baseline.sound}
                busy={busy || saving}
                onSoundChange={(sound) => {
                  change("sound", sound);
                }}
                audio={audio}
                system={systemNotifications}
              />
            ) : (
              <PreferenceFields
                key={revision}
                page={page}
                value={baseline}
                busy={busy || saving}
                override={settings.maxRunningOverride}
                onChange={change}
              />
            )}
          </form>
        )}
        {page === "system" && <Diagnostics onExpired={onExpired} />}
      </SectionStack>
    </section>
  );
}
