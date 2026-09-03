import { describe, it, expect } from "vitest";
import { buildTimeline, STAGE_LABEL } from "../../src/lib/timeline.js";

const ids = (steps: ReturnType<typeof buildTimeline>) => steps.map((s) => `${s.id}:${s.state}`);

describe("buildTimeline", () => {
  it("has six ordered steps", () => {
    expect(buildTimeline({ stage: "finalized" }).map((s) => s.id)).toEqual([
      "initiated", "provable", "proved", "challenge", "finalizable", "finalized",
    ]);
  });
  it("marks exactly one active step for in-flight stages", () => {
    expect(ids(buildTimeline({ stage: "waiting-to-prove", secondsRemaining: 3600 }))).toEqual([
      "initiated:done", "provable:active", "proved:pending", "challenge:pending", "finalizable:pending", "finalized:pending",
    ]);
    expect(ids(buildTimeline({ stage: "ready-to-prove" }))).toEqual([
      "initiated:done", "provable:done", "proved:active", "challenge:pending", "finalizable:pending", "finalized:pending",
    ]);
    expect(ids(buildTimeline({ stage: "waiting-to-finalize", secondsRemaining: 86400 * 6 + 3600 }))).toEqual([
      "initiated:done", "provable:done", "proved:done", "challenge:active", "finalizable:pending", "finalized:pending",
    ]);
    expect(ids(buildTimeline({ stage: "ready-to-finalize" }))).toEqual([
      "initiated:done", "provable:done", "proved:done", "challenge:done", "finalizable:active", "finalized:pending",
    ]);
  });
  it("marks everything done when finalized", () => {
    expect(buildTimeline({ stage: "finalized" }).every((s) => s.state === "done")).toBe(true);
  });
  it("puts the countdown in the active step detail", () => {
    const t = buildTimeline({ stage: "waiting-to-finalize", secondsRemaining: 86400 * 6 + 3600 });
    expect(t[3]!.detail).toMatch(/6d 1h remaining/);
    const p = buildTimeline({ stage: "waiting-to-prove", secondsRemaining: 90 * 60 });
    expect(p[1]!.detail).toMatch(/1h 30m/);
    expect(buildTimeline({ stage: "ready-to-prove" })[2]!.detail).toMatch(/Submit the proof/);
    expect(buildTimeline({ stage: "ready-to-finalize" })[4]!.detail).toMatch(/Finalize on Ethereum/);
  });
  it("labels every stage", () => {
    expect(Object.keys(STAGE_LABEL)).toHaveLength(5);
  });
});
