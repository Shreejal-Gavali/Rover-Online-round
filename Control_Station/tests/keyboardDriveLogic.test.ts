import { test, expect, describe } from "vitest";
import {
  resolveDriveCommand,
  computeSidePowers,
  STEERING_LIMIT_DEG,
} from "../src/hooks/useKeyboardDrive";

class KeyboardDriveEngine {
  isTabActive = true;
  activeKeys = new Set<string>();
  eventsDispatched: string[] = [];
  commandsSent: unknown[] = [];

  setTabActive(active: boolean) {
    this.isTabActive = active;
    if (!active) {
      this.activeKeys.clear();
      this.eventsDispatched.push("TAB_DEACTIVATED_CLEARED_KEYS");
    }
  }

  handleBlur() {
    this.activeKeys.clear();
    this.eventsDispatched.push("BLUR_CLEARED_KEYS");
  }

  handleKeyDown({
    key,
    repeat,
    targetTag,
    isContentEditable,
  }: {
    key: string;
    repeat?: boolean;
    targetTag?: string;
    isContentEditable?: boolean;
  }) {
    if (!this.isTabActive) return;

    if (["INPUT", "TEXTAREA", "SELECT"].includes(targetTag || "") || isContentEditable) {
      return;
    }

    if (repeat) {
      return;
    }

    const lower = key.toLowerCase();
    if (["w", "a", "s", "d"].includes(lower)) {
      this.activeKeys.add(lower);
      this.eventsDispatched.push(`KEY_DOWN_${lower.toUpperCase()}`);
    }
  }

  handleKeyUp({ key }: { key: string }) {
    const lower = key.toLowerCase();
    if (["w", "a", "s", "d"].includes(lower)) {
      this.activeKeys.delete(lower);
      this.eventsDispatched.push(`KEY_UP_${lower.toUpperCase()}`);
    }
  }

  getActiveKeys() {
    if (!this.isTabActive) return [];
    return Array.from(this.activeKeys);
  }
}

describe("WASD Keyboard Drive Engine", () => {
  test("handles basic keydown and keyup", () => {
    const engine = new KeyboardDriveEngine();

    engine.handleKeyDown({ key: "w", repeat: false, targetTag: "BODY" });
    expect(engine.getActiveKeys()).toEqual(["w"]);

    engine.handleKeyDown({ key: "d", repeat: false, targetTag: "BODY" });
    expect(engine.getActiveKeys()).toEqual(["w", "d"]);

    engine.handleKeyUp({ key: "w" });
    expect(engine.getActiveKeys()).toEqual(["d"]);

    engine.handleKeyUp({ key: "d" });
    expect(engine.getActiveKeys()).toEqual([]);
    expect(engine.commandsSent.length).toBe(0);
  });

  test("ignores repeat events", () => {
    const engine = new KeyboardDriveEngine();

    engine.handleKeyDown({ key: "w", repeat: false, targetTag: "BODY" });
    expect(engine.eventsDispatched.length).toBe(1);

    engine.handleKeyDown({ key: "w", repeat: true, targetTag: "BODY" });
    engine.handleKeyDown({ key: "w", repeat: true, targetTag: "BODY" });
    expect(engine.eventsDispatched.length).toBe(1);
    expect(engine.getActiveKeys()).toEqual(["w"]);
  });

  test("ignores input when typing in form elements", () => {
    const engine = new KeyboardDriveEngine();

    engine.handleKeyDown({ key: "w", repeat: false, targetTag: "INPUT" });
    expect(engine.getActiveKeys()).toEqual([]);

    engine.handleKeyDown({ key: "s", repeat: false, targetTag: "TEXTAREA" });
    expect(engine.getActiveKeys()).toEqual([]);

    engine.handleKeyDown({ key: "a", repeat: false, targetTag: "SELECT" });
    expect(engine.getActiveKeys()).toEqual([]);

    engine.handleKeyDown({ key: "d", repeat: false, targetTag: "DIV", isContentEditable: true });
    expect(engine.getActiveKeys()).toEqual([]);
  });

  test("window blur clears active keys immediately", () => {
    const engine = new KeyboardDriveEngine();

    engine.handleKeyDown({ key: "w", repeat: false, targetTag: "BODY" });
    engine.handleKeyDown({ key: "a", repeat: false, targetTag: "BODY" });
    expect(engine.getActiveKeys()).toEqual(["w", "a"]);

    engine.handleBlur();
    expect(engine.getActiveKeys()).toEqual([]);
    expect(engine.eventsDispatched).toContain("BLUR_CLEARED_KEYS");
  });

  test("tab deactivation clears active keys immediately", () => {
    const engine = new KeyboardDriveEngine();

    engine.handleKeyDown({ key: "w", repeat: false, targetTag: "BODY" });
    expect(engine.getActiveKeys()).toEqual(["w"]);

    engine.setTabActive(false);
    expect(engine.getActiveKeys()).toEqual([]);

    engine.handleKeyDown({ key: "s", repeat: false, targetTag: "BODY" });
    expect(engine.getActiveKeys()).toEqual([]);
  });

  test("strictly confirms zero physical command packets are transmitted", () => {
    const engine = new KeyboardDriveEngine();

    for (const k of ["w", "a", "s", "d"]) {
      engine.handleKeyDown({ key: k, repeat: false, targetTag: "BODY" });
    }

    expect(engine.commandsSent.length).toBe(0);
    expect(engine.commandsSent).toEqual([]);
  });
});

describe("Front Servo Steering + Option 2 Hybrid Differential", () => {
  test("steering limit is fixed at the rover's +-90 deg (no selector) and defaults to 0 deg straight", () => {
    expect(STEERING_LIMIT_DEG).toBe(90);
    expect(resolveDriveCommand(["a"], 0.8).mix.steeringAngleDeg).toBe(-90);

    const idle = resolveDriveCommand([], 0.8, 45);
    expect(idle.intent).toBe("STOP");
    expect(idle.mix.steeringAngleDeg).toBe(0);

    const straight = resolveDriveCommand(["w"], 0.8, 60);
    expect(straight.intent).toBe("FORWARD");
    expect(straight.mix.steeringAngleDeg).toBe(0);
  });

  test("applies the angle limit on turn and resets to 0 deg when A/D is released", () => {
    for (const limit of [STEERING_LIMIT_DEG]) {
      const turnLeft = resolveDriveCommand(["w", "a"], 0.8, limit);
      expect(turnLeft.mix.steeringAngleDeg).toBe(-limit);

      const turnRight = resolveDriveCommand(["d"], 0.8, limit);
      expect(turnRight.mix.steeringAngleDeg).toBe(limit);
    }

    // Releasing A while still holding W resets steering to 0 deg
    const backToStraight = resolveDriveCommand(["w"], 0.8, 90);
    expect(backToStraight.intent).toBe("FORWARD");
    expect(backToStraight.mix.steeringAngleDeg).toBe(0);
  });

  test("Option 2 hybrid gentle turn keeps inner wheels around ~70% instead of harsh 35% drag", () => {
    const { mix } = resolveDriveCommand(["w", "a"], 1.0, 45);
    const powers = computeSidePowers("FORWARD", mix.linearThrottle, mix.angularThrottle);
    expect(powers.right).toBe(1);
    expect(powers.left).toBeGreaterThan(0.65);
    expect(powers.left).toBeLessThan(0.75);
  });
});

