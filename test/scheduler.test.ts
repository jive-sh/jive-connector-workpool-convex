import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { MAX_WARM_KEYS } from "jive-resource-provider-workpool";
import {
  matchesRequirements,
  normalizeWarmKeys,
  prioritizeQueuedTasksForMachine,
  selectBestMachine,
  type MachineCandidate,
  type Requirements,
} from "../src/component/scheduler";

const baseCapabilities = {
  workflows: ["skill-refinement@1.0.0", "build-check@1.0.0"],
  models: [
    { provider: "anthropic", model: "claude-opus-4-6" },
    { provider: "google", model: "gemini-4-neon", tier: "high" },
  ],
  tools: ["bun", "git", "docker"],
  labels: { arch: "arm64", region: "us-east" },
};

const baseCandidate: MachineCandidate = {
  deviceId: "device-a",
  ownerHolder: "user:alex",
  status: "online",
  maxConcurrent: 2,
  activeCount: 0,
  assignedCount: 0,
  capabilities: baseCapabilities,
  warmKeys: [],
  lastHeartbeatAt: 10_000,
  expiresAt: 190_000,
  lastAssignedAt: 0,
};

describe("normalizeWarmKeys", () => {
  test("deduplicates non-empty keys in order and caps at MAX_WARM_KEYS", () => {
    const raw = ["", "repo:a", "repo:b", "repo:a", "", ...Array.from({ length: 40 }, (_, i) => `repo:${i}`)];
    const normalized = normalizeWarmKeys(raw);
    expect(normalized.length).toBe(MAX_WARM_KEYS);
    expect(normalized.slice(0, 4)).toEqual(["repo:a", "repo:b", "repo:0", "repo:1"]);
    expect(new Set(normalized).size).toBe(MAX_WARM_KEYS);
    expect(normalized.includes("")).toBe(false);
  });
});

describe("matchesRequirements", () => {
  test("matches empty requirements and exact workflow, model, tools, and labels", () => {
    expect(matchesRequirements(baseCapabilities, {})).toBe(true);
    expect(
      matchesRequirements(baseCapabilities, {
        workflow: "skill-refinement@1.0.0",
        model: { provider: "google", model: "gemini-4-neon" },
        tools: ["bun", "git"],
        labels: { arch: "arm64" },
      }),
    ).toBe(true);
  });

  test("supports wildcard workflow capability", () => {
    expect(matchesRequirements({ ...baseCapabilities, workflows: ["*"] }, { workflow: "any-workflow@2.0.0" })).toBe(true);
  });

  const invalidCases: ReadonlyArray<{ readonly name: string; readonly req: Requirements }> = [
    { name: "missing workflow", req: { workflow: "unknown@1.0.0" } },
    { name: "missing model", req: { model: { provider: "openai", model: "gpt-5" } } },
    { name: "missing tool", req: { tools: ["bun", "cuda"] } },
    { name: "mismatched label", req: { labels: { arch: "x86_64" } } },
  ];

  test.each(invalidCases)("refuses $name", ({ req }) => {
    expect(matchesRequirements(baseCapabilities, req)).toBe(false);
  });
});

describe("selectBestMachine", () => {
  const now = 50_000;

  test("excludes offline, draining, expired, full, and non-matching machines", () => {
    const candidates: ReadonlyArray<MachineCandidate> = [
      { ...baseCandidate, deviceId: "offline", status: "offline" },
      { ...baseCandidate, deviceId: "draining", status: "draining" },
      { ...baseCandidate, deviceId: "expired", expiresAt: now },
      { ...baseCandidate, deviceId: "full", activeCount: 1, assignedCount: 1, maxConcurrent: 2 },
      { ...baseCandidate, deviceId: "wrong-tool", capabilities: { ...baseCapabilities, tools: ["git"] } },
      { ...baseCandidate, deviceId: "eligible" },
    ];

    const maybeSelected = selectBestMachine(candidates, { tools: ["bun"] }, now);
    expect(Option.map(maybeSelected, (m) => m.deviceId)).toEqual(Option.some("eligible"));
  });

  test("prefers lowest load ratio, then oldest lastAssignedAt, then freshest heartbeat", () => {
    const busyHalf: MachineCandidate = { ...baseCandidate, deviceId: "busy-half", maxConcurrent: 2, activeCount: 1, lastAssignedAt: 1_000 };
    const idleOld: MachineCandidate = {
      ...baseCandidate,
      deviceId: "idle-old",
      maxConcurrent: 2,
      activeCount: 0,
      lastAssignedAt: 2_000,
      lastHeartbeatAt: 40_000,
    };
    const idleFresh: MachineCandidate = {
      ...baseCandidate,
      deviceId: "idle-fresh",
      maxConcurrent: 2,
      activeCount: 0,
      lastAssignedAt: 2_000,
      lastHeartbeatAt: 49_000,
    };
    const idleRecentAssign: MachineCandidate = {
      ...baseCandidate,
      deviceId: "idle-recent",
      maxConcurrent: 2,
      activeCount: 0,
      lastAssignedAt: 9_000,
      lastHeartbeatAt: 50_000,
    };

    const maybeFirst = selectBestMachine([busyHalf, idleOld, idleFresh, idleRecentAssign], {}, now);
    expect(Option.map(maybeFirst, (m) => m.deviceId)).toEqual(Option.some("idle-fresh"));
  });

  test("prefers a free eligible warm machine over a colder less-loaded peer, and falls back when warm machine is busy, offline, or incompatible", () => {
    const coldIdle: MachineCandidate = {
      ...baseCandidate,
      deviceId: "cold-idle",
      maxConcurrent: 4,
      activeCount: 0,
      lastAssignedAt: 1_000,
      warmKeys: [],
    };
    const warmHalfBusy: MachineCandidate = {
      ...baseCandidate,
      deviceId: "warm-half-busy",
      maxConcurrent: 2,
      activeCount: 1,
      lastAssignedAt: 9_000,
      warmKeys: ["repo:chaine"],
    };

    const maybeWarm = selectBestMachine([coldIdle, warmHalfBusy], { tools: ["bun"] }, now, Option.some("repo:chaine"));
    expect(Option.map(maybeWarm, (m) => m.deviceId)).toEqual(Option.some("warm-half-busy"));

    // Falls back to cold machine when warm machine is full or offline.
    const warmFull: MachineCandidate = { ...warmHalfBusy, activeCount: 2 };
    const maybeFallbackBusy = selectBestMachine([coldIdle, warmFull], { tools: ["bun"] }, now, Option.some("repo:chaine"));
    expect(Option.map(maybeFallbackBusy, (m) => m.deviceId)).toEqual(Option.some("cold-idle"));

    const warmOffline: MachineCandidate = { ...warmHalfBusy, status: "offline" };
    const maybeFallbackOffline = selectBestMachine([coldIdle, warmOffline], { tools: ["bun"] }, now, Option.some("repo:chaine"));
    expect(Option.map(maybeFallbackOffline, (m) => m.deviceId)).toEqual(Option.some("cold-idle"));

    // Hard capabilities always win over soft affinity.
    const warmWithoutDocker: MachineCandidate = {
      ...warmHalfBusy,
      capabilities: { ...baseCapabilities, tools: ["bun"] },
    };
    const maybeHardCapability = selectBestMachine([coldIdle, warmWithoutDocker], { tools: ["docker"] }, now, Option.some("repo:chaine"));
    expect(Option.map(maybeHardCapability, (m) => m.deviceId)).toEqual(Option.some("cold-idle"));
  });
});

describe("prioritizeQueuedTasksForMachine", () => {
  test("places warm-affinity tasks ahead of cold tasks while preserving FIFO and hard capability filtering", () => {
    const queued = [
      { id: "cold-1", requirements: { tools: ["bun"] }, maybeAffinityKey: Option.none<string>() },
      { id: "incompat-warm", requirements: { tools: ["cuda"] }, maybeAffinityKey: Option.some("repo:chaine") },
      { id: "warm-1", requirements: { tools: ["bun"] }, maybeAffinityKey: Option.some("repo:chaine") },
      { id: "cold-2", requirements: {}, maybeAffinityKey: Option.some("repo:other") },
      { id: "warm-2", requirements: {}, maybeAffinityKey: Option.some("repo:chaine") },
    ];
    const ordered = prioritizeQueuedTasksForMachine(queued, baseCapabilities, ["repo:chaine"], (task) => task.maybeAffinityKey);
    expect(ordered.map((t) => t.id)).toEqual(["warm-1", "warm-2", "cold-1", "cold-2"]);
  });
});
