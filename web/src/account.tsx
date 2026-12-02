import { useEffect, useRef } from "react";

import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  FieldLabel,
  Heading,
  FlowerMark,
  KeyRoundIcon,
  Input,
  Text,
} from "@flora/florets";

import { authenticatedSchema, type Status } from "./auth-schemas";
import { registerPasskey, signInWithPasskey } from "./passkeys";
import { request } from "./request";
import { text } from "./ui";

export function Account({
  status,
  busy,
  run,
  onLogin,
}: {
  status: Status;
  busy: boolean;
  run: (task: () => Promise<void>, fallback: string) => Promise<void>;
  onLogin: () => Promise<void>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const recovery = status.recoveryAuthorized;
  if (status.setupRequired && !status.setupAuthorized) {
    return (
      <section aria-labelledby="account-heading" className="first-run-account text-center">
        <div className="mb-6 flex justify-center">
          <FlowerMark className="text-5xl" />
        </div>
        <Heading level={1} ref={heading} tabIndex={-1} id="account-heading">
          Open your setup link
        </Heading>
        <Text tone="muted" className="mt-3">
          Use the Flora setup URL from your installer terminal or ask the host owner for a new link.
        </Text>
      </section>
    );
  }
  const enrolling = status.setupRequired || recovery;
  let action = status.setupRequired ? "Create administrator" : "Log in";
  let endpoint = status.setupRequired ? "bootstrap" : "login";
  if (recovery) {
    action = "Recover account";
    endpoint = "recover-password";
  }
  const passwordAvailable = enrolling || status.passwordAvailable;
  return (
    <section aria-labelledby="account-heading" className="first-run-account mx-auto max-w-sm">
      <div className="mb-6 flex justify-center">
        <FlowerMark className="text-5xl" />
      </div>
      <Heading level={1} ref={heading} tabIndex={-1} id="account-heading" className="text-center">
        {action}
      </Heading>
      {status.passkeysAvailable &&
        (enrolling ? (
          <form
            className="mt-8 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const name = text(new FormData(event.currentTarget), "name");
              void run(async () => {
                await registerPasskey(recovery ? "recovery" : "setup", name);
                await onLogin();
              }, "Could not register passkey. Try again.");
            }}
          >
            <FieldLabel className="w-full flex-col items-start">
              Passkey name
              <Input
                name="name"
                className="mt-2"
                autoComplete="off"
                required
                maxLength={100}
                disabled={busy}
              />
            </FieldLabel>
            <Button className="w-full" type="submit" disabled={busy}>
              {recovery ? "Recover with passkey" : "Create administrator with passkey"}
            </Button>
          </form>
        ) : (
          <Button
            className="mt-8 w-full"
            variant="outline"
            disabled={busy}
            onClick={() => {
              void run(async () => {
                await signInWithPasskey();
                await onLogin();
              }, "Could not sign in with passkey. Try again.");
            }}
          >
            <KeyRoundIcon aria-hidden="true" />
            Sign in with passkey
          </Button>
        ))}
      {!passwordAvailable && !status.passkeysAvailable && status.passkeyError && (
        <Text className="mt-4">{status.passkeyError}</Text>
      )}
      {recovery && (
        <Text className="mt-4" tone="muted">
          Recovery replaces your password and passkeys and signs out every browser
        </Text>
      )}
      {passwordAvailable && (
        <form
          className={`mt-8 space-y-5 ${status.passkeysAvailable ? "border-t border-border pt-6" : ""}`}
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const password = text(new FormData(form), "password");
            void run(async () => {
              await request(authenticatedSchema, `auth/${endpoint}`, {
                method: "POST",
                body: { password },
              });
              form.reset();
              await onLogin();
            }, "Request failed. Try again.");
          }}
        >
          <FieldLabel className="w-full flex-col items-start">
            {recovery ? "New password" : "Password"}
            <Input
              className="mt-2"
              type="password"
              name="password"
              autoComplete={enrolling ? "new-password" : "current-password"}
              minLength={enrolling ? 12 : undefined}
              maxLength={1024}
              required
              disabled={busy}
            />
          </FieldLabel>
          <Button className="w-full" type="submit" disabled={busy}>
            {recovery ? "Recover with password" : action}
          </Button>
        </form>
      )}
      {!enrolling && (
        <Collapsible className="mt-6 text-center">
          <CollapsibleTrigger render={<Button variant="link" className="p-0" />}>
            Recover account
          </CollapsibleTrigger>
          <CollapsibleContent>
            <Text tone="muted" className="mt-3">
              Ask the host owner for a recovery link. If you manage the host, run the installed
              Flora binary in an interactive terminal with <code>-recover-account</code>, using the
              service’s <code>-data-dir</code>, <code>-public-url</code>, and credential key
              options. Open the printed link to set a new password or register a replacement
              passkey.
            </Text>
            <a
              className="mt-3 inline-block text-sm underline underline-offset-4"
              href="https://github.com/rhizomatous/flora#account-recovery"
              target="_blank"
              rel="noreferrer"
            >
              Account recovery documentation
            </a>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  );
}
