import { describe, expect, it } from "vitest";

import { ownsKey } from "./keys.js";

describe("keyboard", () => {
  it("lets a focused button be pressed", () => {
    expect(ownsKey({ tagName: "BUTTON" }, " ")).toBe(true);
    expect(ownsKey({ tagName: "BUTTON" }, "Enter")).toBe(true);
    expect(ownsKey({ tagName: "BUTTON" }, "h")).toBe(false);
  });

  it("keeps sky shortcuts working from the slider and the page", () => {
    expect(ownsKey({ tagName: "INPUT", type: "range" }, " ")).toBe(false);
    expect(ownsKey({ tagName: "BODY" }, " ")).toBe(false);
    expect(ownsKey({ tagName: "INPUT", type: "text" }, "m")).toBe(true);
  });
});
