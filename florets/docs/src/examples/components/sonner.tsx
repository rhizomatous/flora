"use client";

import { toast } from "sonner";

import { Button } from "@flora/florets/components/button";

import { Example, ExampleWrapper } from "../example";

export function Preview() {
  return (
    <ExampleWrapper>
      <Example title="Feedback" className="flex-wrap items-center justify-center">
        <Button
          onClick={() => {
            toast.success("Settings saved");
          }}
          variant="outline"
        >
          Success
        </Button>
        <Button
          onClick={() => {
            toast.error("Could not save settings");
          }}
          variant="outline"
        >
          Error
        </Button>
        <Button
          onClick={() => {
            const id = toast.loading("Saving settings…");
            setTimeout(() => {
              toast.error("Could not save settings", { id });
            }, 1500);
          }}
          variant="outline"
        >
          Loading
        </Button>
      </Example>
      <Example title="With action" className="items-center justify-center">
        <Button
          onClick={() => {
            toast.success("Chat archived", {
              action: {
                label: "Undo",
                onClick: () => {
                  toast.success("Chat restored");
                },
              },
            });
          }}
          variant="outline"
        >
          Archive chat
        </Button>
      </Example>
      <Example title="Persistent action" className="items-center justify-center">
        <Button
          onClick={() => {
            toast.error("Upload failed", {
              description: "The server could not be reached",
              duration: Infinity,
              closeButton: true,
              action: {
                label: "Retry",
                onClick: () => {
                  toast.success("File uploaded");
                },
              },
            });
          }}
          variant="outline"
        >
          Upload file
        </Button>
      </Example>
    </ExampleWrapper>
  );
}
