import { useState } from "react";
import { toast } from "sonner";

import {
  Alert,
  Button,
  Heading,
  Section,
  SectionHeader,
  SettingsGroup,
  SettingsRow,
  Switch,
  Text,
} from "@flora/florets";

import type { NotificationAudio } from "./sound";
import type { SystemNotifications } from "./system-notifications";

export function NotificationSettings({
  sound,
  busy,
  onSoundChange,
  audio,
  system,
}: {
  sound: boolean;
  busy: boolean;
  onSoundChange: (sound: boolean) => void;
  audio: NotificationAudio;
  system: SystemNotifications;
}) {
  const [error, setError] = useState("");
  const [testing, setTesting] = useState(false);
  async function preview() {
    setError("");
    if (!(await audio.preview())) {
      setError("Allow sound in your browser’s site settings, then try again.");
    }
  }
  async function test() {
    setTesting(true);
    setError("");
    // Start audio before awaiting browser work so activation retains the click gesture.
    const heard = sound ? audio.preview() : Promise.resolve(true);
    toast.success("Test notification", { toasterId: "chat-organization" });
    try {
      await system.show({
        title: "Flora",
        body: "Test notification",
        tag: "flora-test",
        href: "/#chats",
      });
      if (!(await heard)) setError("Allow sound in your browser’s site settings, then try again.");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not send a system notification. Try again.",
      );
    } finally {
      setTesting(false);
    }
  }
  return (
    <Section>
      <SectionHeader inset>
        <Heading level={2}>Delivery</Heading>
      </SectionHeader>
      <SettingsGroup>
        <SettingsRow
          label="System notifications"
          htmlFor="system-notifications"
          description="When a chat finishes or needs you"
          descriptionId="system-notifications-help"
        >
          <div className="flex items-center gap-3">
            {!system.supported && <Text tone="muted">Unavailable</Text>}
            {system.supported && system.permission === "denied" && (
              <Text tone="muted">Blocked</Text>
            )}
            <Switch
              id="system-notifications"
              aria-describedby="system-notifications-help"
              checked={system.enabled}
              disabled={!system.supported || system.busy}
              onCheckedChange={(checked) => {
                void system.change(checked);
              }}
            />
          </div>
        </SettingsRow>
        <SettingsRow label="Notification sound" htmlFor="notification-sound">
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                void preview();
              }}
            >
              Preview sound
            </Button>
            <Switch
              id="notification-sound"
              checked={sound}
              disabled={busy}
              onCheckedChange={(checked) => {
                onSoundChange(checked);
                if (checked) void audio.enable();
              }}
            />
          </div>
        </SettingsRow>
        <SettingsRow label="Test notification" htmlFor="test-notification">
          <Button
            type="button"
            variant="outline"
            size="sm"
            id="test-notification"
            aria-label="Send test notification"
            disabled={testing}
            onClick={() => {
              void test();
            }}
          >
            Send test notification
          </Button>
        </SettingsRow>
      </SettingsGroup>
      {(error || system.error) && (
        <Alert variant="destructive" role="alert">
          {error || system.error}
        </Alert>
      )}
    </Section>
  );
}

export type { NotificationAudio } from "./sound";
export type { SystemNotifications } from "./system-notifications";
