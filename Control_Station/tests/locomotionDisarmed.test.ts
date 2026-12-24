import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { LocomotionControl } from "../src/components/driving/LocomotionControl";
import { resolveDriveCommand } from "../src/hooks/useKeyboardDrive";

// Holding W while DISARMED: the backend refuses the command, so the panel
// must not show the wheels driving (user report 2026-12-24).
function render(isArmed: boolean): string {
  const { mix } = resolveDriveCommand(["w"], 0.8, 90);
  return renderToStaticMarkup(
    createElement(LocomotionControl, {
      activeKeys: ["w"],
      activeMix: mix,
      isArmed,
      esp32LocomotionStatus: "CONNECTED",
    })
  );
}

const bank = (html: string, side: "LEFT" | "RIGHT") =>
  html.match(new RegExp(`${side} BANK \\(3\\)</span><span style="color:([^"]+)">(\\d+)%`));

describe("drive panel while DISARMED", () => {
  test("armed: W shows both banks driving, in green", () => {
    const html = render(true);
    for (const side of ["LEFT", "RIGHT"] as const) {
      const m = bank(html, side);
      expect(m?.[1]).toBe("#22c55e");
      expect(Number(m?.[2])).toBeGreaterThan(0);
    }
  });

  test("disarmed: W shows 0 % and no green on either bank or motor row", () => {
    const html = render(false);
    for (const side of ["LEFT", "RIGHT"] as const) {
      const m = bank(html, side);
      expect(m?.[1]).toBe("var(--text-secondary)");
      expect(m?.[2]).toBe("0");
    }
    expect(html).not.toMatch(/FWD \d+%/);
  });
});
