// oxlint-disable-next-line import/no-unassigned-import -- Loads the virtual module declaration for consumers of this shared component.
import "../file-icons";
import manifest, { icons } from "virtual:flora-file-icons";

import { fileIcon } from "../lib/file-icon";
import { cn } from "../lib/utils";

export function FileTypeIcon({ path, className }: { path: string; className?: string }) {
  const dark = icons[fileIcon(path, manifest)];
  const light = icons[fileIcon(path, manifest, true)];
  return (
    <span aria-hidden="true" className={cn("inline-flex size-3.5 shrink-0", className)}>
      <img src={light} alt="" className="size-full dark:hidden" loading="lazy" />
      <img src={dark} alt="" className="hidden size-full dark:block" loading="lazy" />
    </span>
  );
}
