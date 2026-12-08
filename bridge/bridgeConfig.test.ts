import { describe, expect, it } from "vitest";
import { DEFAULT_BRIDGE_CONFIG, parseBridgeConfig } from "./bridgeConfig";

describe("parseBridgeConfig", () => {
  it("defaults to loopback VMC on 39539", () => {
    expect(parseBridgeConfig([], {})).toEqual(DEFAULT_BRIDGE_CONFIG);
  });

  it("prefers flags over environment variables", () => {
    const config = parseBridgeConfig(["--vmc-host", "192.168.1.20", "--vmc-port=39540"], {
      MOTIONLAB_VMC_HOST: "10.0.0.1",
      MOTIONLAB_BRIDGE_ORIGINS: "http://localhost:4173, http://localhost:5173",
    });
    expect(config).toMatchObject({
      vmcHost: "192.168.1.20",
      vmcPort: 39540,
      allowedOrigins: ["http://localhost:4173", "http://localhost:5173"],
    });
  });

  it.each([
    [["--vmc-port", "70000"]],
    [["--port", "abc"]],
    [["--vmc-host"]],
    [["--vmc-host", " "]],
    [["--unknown", "1"]],
  ])("rejects %j", (argv) => {
    expect(() => parseBridgeConfig(argv, {})).toThrow();
  });
});
