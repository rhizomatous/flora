import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { ChartContainer, ChartTooltipContent } from "./chart";

it("passes every tooltip entry to each value formatter", () => {
  const payload = [
    { name: "desktop", value: 120, graphicalItemId: "desktop", payload: { desktop: 120 } },
    { name: "mobile", value: 80, graphicalItemId: "mobile", payload: { mobile: 80 } },
  ];
  const formatter = vi.fn(String);

  const markup = renderToStaticMarkup(
    <ChartContainer config={{ desktop: { label: "Desktop" }, mobile: { label: "Mobile" } }}>
      <ChartTooltipContent active payload={payload} formatter={formatter} />
    </ChartContainer>,
  );

  expect(markup).toContain("120");
  expect(markup).toContain("80");
  expect(formatter).toHaveBeenCalledTimes(2);
  expect(formatter).toHaveBeenNthCalledWith(1, 120, "desktop", payload[0], 0, payload);
  expect(formatter).toHaveBeenNthCalledWith(2, 80, "mobile", payload[1], 1, payload);
});
