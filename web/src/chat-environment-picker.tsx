import { useEffect, useState } from "react";
import { z } from "zod";

import {
  BoxIcon,
  DropdownButton,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@flora/florets";

import { request } from "./request";

const availability = z.object({ available: z.boolean() });
const labels = { devcontainer: "Devcontainer", default: "Flora default" };

export type ImageChoice = keyof typeof labels;

export function ChatEnvironmentPicker({
  projectID,
  branches,
  selected,
  onChange,
  disabled,
}: {
  projectID: string;
  branches: Record<string, string>;
  selected: ImageChoice;
  onChange: (choice: ImageChoice) => void;
  disabled: boolean;
}) {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    async function check() {
      try {
        const result = await request(
          availability,
          `projects/${encodeURIComponent(projectID)}/devcontainer`,
          {
            method: "POST",
            body: { branches },
            signal: abort.signal,
          },
        );
        if (!abort.signal.aborted) setAvailable(result.available);
      } catch {
        // Discovery runs again during preparation, where errors can be retried.
      }
    }
    void check();
    return () => {
      abort.abort();
    };
  }, [projectID, branches]);

  if (!available) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <DropdownButton
            variant="tertiary"
            size="compact"
            className="composer-environment"
            disabled={disabled}
            aria-label={`Environment: ${labels[selected]}`}
          >
            <BoxIcon />
            <span className="florets-control-label">{labels[selected]}</span>
          </DropdownButton>
        }
      />
      <DropdownMenuContent align="end" aria-label="Choose environment">
        <DropdownMenuRadioGroup value={selected}>
          <DropdownMenuRadioItem
            value="devcontainer"
            closeOnClick
            onClick={() => {
              onChange("devcontainer");
            }}
          >
            {labels.devcontainer}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem
            value="default"
            closeOnClick
            onClick={() => {
              onChange("default");
            }}
          >
            {labels.default}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
