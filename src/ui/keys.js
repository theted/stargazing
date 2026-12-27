// Which key presses belong to the sky, and which to the control that has focus.

export const ownsKey = (target, key) => {
  const tag = target?.tagName;
  if (tag === "TEXTAREA" || (tag === "INPUT" && target.type !== "range")) return true;
  // Space and Enter press a focused button; taking them would leave the panel unusable
  // without a pointer.
  return tag === "BUTTON" && (key === " " || key === "Enter");
};
