import { SparklesIcon } from "@flora/florets";

import claude from "./assets/model-icons/claude.svg";
import gemini from "./assets/model-icons/gemini.svg";
import google from "./assets/model-icons/google.svg";
import openai from "./assets/model-icons/openai.svg";

// Brand marks are bundled from @lobehub/icons-static-svg 1.103.0 under the
// adjacent MIT license. Masks inherit the control's color in both themes.
export function ModelIcon({
  provider,
  model,
  className = "size-3.5",
}: {
  provider: string | undefined;
  model: string | undefined;
  className?: string;
}) {
  let icon: string;
  if (provider === "anthropic") {
    icon = claude;
  } else if (provider === "google") {
    icon = model?.startsWith("gemini-") === true ? gemini : google;
  } else if (provider === "openai") {
    icon = openai;
  } else {
    return <SparklesIcon aria-hidden="true" className={`shrink-0 ${className}`} />;
  }
  return (
    <span
      aria-hidden="true"
      data-slot="model-icon"
      className={`inline-block shrink-0 bg-current ${className}`}
      style={{
        maskImage: `url("${icon}")`,
        maskPosition: "center",
        maskRepeat: "no-repeat",
        maskSize: "contain",
      }}
    />
  );
}
