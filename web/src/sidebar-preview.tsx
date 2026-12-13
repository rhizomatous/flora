import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { Button, FlowerMark } from "@flora/florets";

import "./styles.css";

const variants = [
  { name: "peek", label: "44px edge" },
  { name: "full", label: "Full width" },
] as const;

export function SidebarPreview() {
  const container = useRef<HTMLElement>(null);
  const [selected, setSelected] = useState("peek");
  const [pinned, setPinned] = useState(false);
  const [slow, setSlow] = useState(false);

  function frames() {
    return [...(container.current?.querySelectorAll("iframe") ?? [])];
  }

  function toggle() {
    const previews = frames().map((frame) => ({
      visible: frame.offsetWidth > 0,
      trigger: frame.contentDocument?.querySelector<HTMLButtonElement>(
        '[data-slot="sidebar-trigger"]',
      ),
      open: !!frame.contentDocument?.querySelector(
        '[data-sidebar="sidebar"][data-mobile][data-open]',
      ),
    }));
    const shouldOpen = previews.some(({ visible, open }) => visible && !open);
    for (const { trigger, open } of previews) {
      if (shouldOpen !== open) trigger?.click();
    }
  }

  return (
    <main ref={container} className="mx-auto flex h-dvh max-w-[852px] flex-col md:px-6 md:py-5">
      <header className="flex flex-wrap items-center justify-between gap-2 px-2 py-2 max-[410px]:justify-center md:px-0 md:pb-4">
        <h1 className="hidden items-center gap-2 text-sm font-medium md:flex">
          <FlowerMark className="text-xl" /> Mobile sidebar
        </h1>
        <div className="flex gap-1 md:hidden">
          {variants.map(({ name, label }) => (
            <Button
              key={name}
              size="xs"
              variant={selected === name ? "secondary" : "ghost"}
              aria-pressed={selected === name}
              onClick={() => {
                setSelected(name);
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={pinned ? "default" : "outline"}
            aria-pressed={pinned}
            onClick={() => {
              for (const frame of frames()) {
                frame.contentDocument?.body.toggleAttribute("data-pin-toggle", !pinned);
              }
              setPinned(!pinned);
            }}
          >
            Pin icon
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-pressed={slow}
            title="Slow motion"
            onClick={() => {
              for (const frame of frames()) {
                frame.contentDocument?.body.style.setProperty(
                  "--preview-duration",
                  slow ? "300ms" : "900ms",
                );
              }
              setSlow(!slow);
            }}
          >
            {slow ? "⅓ speed" : "1× speed"}
          </Button>
          <Button size="sm" variant="primary" onClick={toggle}>
            Toggle
          </Button>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 gap-6 md:grid-cols-2">
        {variants.map(({ name, label }) => (
          <section
            key={name}
            className={`min-h-0 flex-col gap-2 md:flex ${selected === name ? "flex" : "hidden"}`}
          >
            <h2 className="hidden text-xs font-medium text-muted-foreground md:block">{label}</h2>
            {/* The controls need same-origin access to both local previews. */}
            {/* oxlint-disable-next-line react/iframe-missing-sandbox */}
            <iframe
              title={label}
              src={`/?sidebar=${name}`}
              className="min-h-0 w-full flex-1 border-t border-border md:rounded-2xl md:border"
            />
          </section>
        ))}
      </div>
    </main>
  );
}

const root = document.querySelector("#root");
if (root) createRoot(root).render(<SidebarPreview />);
