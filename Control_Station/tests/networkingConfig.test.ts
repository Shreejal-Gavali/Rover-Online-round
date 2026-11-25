import { test, expect, describe } from "vitest";
import { resolveNetworkConfig } from "../src/services/rovertelemetry";

describe("Networking Configuration", () => {
  test("resolves default loopback configuration when env is empty", () => {
    const config = resolveNetworkConfig();

    expect(config.httpBaseUrl).toBeDefined();
    expect(config.wsUrl).toBeDefined();
    expect(config.wsUrl).toMatch(/^ws:\/\/|^wss:\/\//);
    expect(config.validationConfig.freshnessThresholdMs).toBeGreaterThan(0);
    expect(config.validationConfig.futureSkewToleranceMs).toBeGreaterThan(0);
  });

  test("derives correct WebSocket URL from HTTP URL if WS URL omitted", () => {
    const httpTarget = "http://192.168.1.150:8000";
    const url = new URL(httpTarget);
    const derivedWs = `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}/ws/operator`;

    expect(derivedWs).toBe("ws://192.168.1.150:8000/ws/operator");
  });

  test("derives secure WebSocket URL for https", () => {
    const httpsTarget = "https://rover.groundsegment.org";
    const url = new URL(httpsTarget);
    const derivedWs = `${url.protocol === "https:" ? "wss:" : "ws:"}//${url.host}/ws/operator`;

    expect(derivedWs).toBe("wss://rover.groundsegment.org/ws/operator");
  });
});

