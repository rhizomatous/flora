import { useEffect, useRef, useState } from "react";
import { z } from "zod";

import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldLabel,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemTitle,
  PlusIcon,
  SettingsGroup,
  Text,
} from "@flora/florets";

import { registerPasskey, type Passkeys } from "./passkeys";
import { errorMessage, isExpired, request } from "./request";
import { text } from "./ui";

export function PasskeySettings({
  data,
  busy,
  act,
}: {
  data: Passkeys;
  busy: boolean;
  act: (task: () => Promise<void>) => void;
}) {
  const [editing, setEditing] = useState<Passkeys["passkeys"][number]>();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const removed = useRef(false);
  useEffect(() => {
    if (!busy && removed.current) {
      removed.current = false;
      add.current?.focus();
    }
  }, [busy]);
  function edit(button: HTMLButtonElement, key?: Passkeys["passkeys"][number]) {
    trigger.current = button;
    setEditing(key);
    setError("");
    setVersion((value) => value + 1);
    setOpen(true);
  }
  return (
    <>
      <SettingsGroup>
        {data.passkeys.length === 0 ? (
          <Text tone="muted" className="px-4 py-3">
            No passkeys
          </Text>
        ) : (
          <ul className="divide-y divide-border" aria-label="Passkeys">
            {data.passkeys.map((key) => (
              <Item
                key={key.id}
                render={<li />}
                size="list"
                className="flex-wrap rounded-none px-4! py-3!"
              >
                <ItemContent className="basis-36 sm:flex-col! sm:items-start!">
                  <ItemTitle className="line-clamp-none! w-full! wrap-anywhere whitespace-normal!">
                    {key.name}
                  </ItemTitle>
                  {key.origin !== data.origin && (
                    <Text tone="muted">Registered at another address</Text>
                  )}
                </ItemContent>
                <ItemActions className="ml-auto shrink-0">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !data.recent}
                    aria-label={`Rename ${key.name}`}
                    onClick={(event) => {
                      edit(event.currentTarget, key);
                    }}
                  >
                    Rename
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={
                      busy ||
                      !data.recent ||
                      (!data.passwordAvailable &&
                        key.origin === data.origin &&
                        data.passkeys.filter((item) => item.origin === data.origin).length <= 1)
                    }
                    aria-label={`Remove ${key.name}`}
                    onClick={() => {
                      act(async () => {
                        await request(
                          z.object({ saved: z.boolean() }),
                          `auth/passkeys/${encodeURIComponent(key.id)}`,
                          { method: "DELETE" },
                        );
                        removed.current = true;
                      });
                    }}
                  >
                    Remove
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ul>
        )}
        <div className="px-4 py-3">
          <Button
            ref={add}
            size="sm"
            variant="outline"
            disabled={busy || !data.recent || !data.available}
            onClick={(event) => {
              edit(event.currentTarget);
            }}
          >
            <PlusIcon />
            Add passkey
          </Button>
        </div>
      </SettingsGroup>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <DialogContent initialFocus={input} finalFocus={trigger}>
          <DialogHeader>
            <DialogTitle>{editing ? "Rename passkey" : "Add passkey"}</DialogTitle>
          </DialogHeader>
          <form
            key={version}
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const name = text(new FormData(event.currentTarget), "name");
              setError("");
              act(async () => {
                try {
                  await (editing
                    ? request(
                        z.object({ saved: z.boolean() }),
                        `auth/passkeys/${encodeURIComponent(editing.id)}`,
                        { method: "PATCH", body: { name } },
                      )
                    : registerPasskey("session", name));
                  setOpen(false);
                } catch (cause) {
                  setError(errorMessage(cause, "Could not save passkey."));
                  if (isExpired(cause)) throw cause;
                }
              });
            }}
          >
            {error && (
              <Alert role="alert" variant="destructive">
                {error}
              </Alert>
            )}
            <div className="space-y-2">
              <FieldLabel htmlFor="passkey-name">Passkey name</FieldLabel>
              <Input
                ref={input}
                id="passkey-name"
                name="name"
                required
                maxLength={100}
                autoComplete="off"
                defaultValue={editing?.name ?? ""}
                disabled={busy}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                {editing ? "Save" : "Add passkey"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
