import type { Infer } from "convex/values";
import { Array as Arr, Option, Record } from "effect";
import {
  AFFINITY_STARVATION_GUARD_MS,
  isValidAffinityKey,
  MAX_WARM_KEYS,
  type machineCapabilities,
  type machineStatus,
  type taskRequirements,
} from "jive-resource-provider-workpool";

export type Capabilities = Infer<typeof machineCapabilities>;
export type Requirements = Infer<typeof taskRequirements>;
export type MachineStatus = Infer<typeof machineStatus>;

/** Machine snapshot evaluated by the deterministic scheduler. */
export interface MachineCandidate {
  readonly deviceId: string;
  readonly ownerHolder: string;
  readonly status: MachineStatus;
  readonly maxConcurrent: number;
  readonly activeCount: number;
  readonly assignedCount: number;
  readonly capabilities: Capabilities;
  readonly warmKeys: ReadonlyArray<string>;
  readonly lastHeartbeatAt: number;
  readonly expiresAt: number;
  readonly lastAssignedAt: number;
}

/** Validates an optional soft affinity key against `AFFINITY_KEY_PATTERN` (`[A-Za-z0-9._:/#-]{1,128}`). */
export function validateAffinityKey(maybeKey: Option.Option<string>): Option.Option<string> {
  const maybeNonEmpty = Option.filter(maybeKey, (value) => value.length > 0);
  if (Option.isSome(maybeNonEmpty) && !isValidAffinityKey(maybeNonEmpty.value)) {
    throw new Error(`Invalid affinityKey "${maybeNonEmpty.value}": must match [A-Za-z0-9._:/#-]{1,128}.`);
  }
  return maybeNonEmpty;
}

/** Validates, deduplicates non-empty affinity keys in order, and caps them at MAX_WARM_KEYS. */
export function normalizeWarmKeys(keys: ReadonlyArray<string>): Array<string> {
  const unique = new Set<string>();
  for (const key of keys) {
    if (key.length === 0) continue;
    if (!isValidAffinityKey(key)) {
      throw new Error(`Invalid warmKey "${key}": must match [A-Za-z0-9._:/#-]{1,128}.`);
    }
    unique.add(key);
    if (unique.size >= MAX_WARM_KEYS) break;
  }
  return [...unique];
}

/** Whether two warm-key arrays contain the exact same set of keys (used to avoid fan-out index writes). */
export function sameWarmKeySet(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  for (const key of b) {
    if (!setA.has(key)) return false;
  }
  return true;
}

/** Whether a machine advertises the task's optional soft affinity key in its bounded `warmKeys` set. */
export function hasWarmAffinity(warmKeys: ReadonlyArray<string>, maybeAffinityKey: Option.Option<string>): boolean {
  return Option.exists(maybeAffinityKey, (key) => key.length > 0 && warmKeys.includes(key));
}

/** Checks whether a machine's advertised capabilities satisfy every hard requirement of a queued task. */
export function matchesRequirements(capabilities: Capabilities, requirements: Requirements): boolean {
  const maybeWorkflow = Option.fromUndefinedOr(requirements.workflow);
  if (Option.isSome(maybeWorkflow)) {
    const supportsWorkflow = capabilities.workflows.includes("*") || capabilities.workflows.includes(maybeWorkflow.value);
    if (!supportsWorkflow) return false;
  }

  const maybeModel = Option.fromUndefinedOr(requirements.model);
  if (Option.isSome(maybeModel)) {
    const requiredModel = maybeModel.value;
    const supportsModel = capabilities.models.some((offer) => offer.provider === requiredModel.provider && offer.model === requiredModel.model);
    if (!supportsModel) return false;
  }

  const maybeTools = Option.fromUndefinedOr(requirements.tools);
  if (Option.isSome(maybeTools)) {
    for (const tool of maybeTools.value) {
      if (!capabilities.tools.includes(tool)) return false;
    }
  }

  const maybeLabels = Option.fromUndefinedOr(requirements.labels);
  if (Option.isSome(maybeLabels)) {
    for (const [key, expected] of Object.entries(maybeLabels.value)) {
      if (!Option.exists(Record.get(capabilities.labels, key), (actual) => actual === expected)) return false;
    }
  }

  return true;
}

/**
 * Deterministically selects the best eligible online machine with free capacity and matching hard capabilities.
 *
 * Tie-breaker order:
 * 1. Soft affinity match (`warmKeys` contains `affinityKey`, when provided)
 * 2. Lowest load ratio `(activeCount + assignedCount) / maxConcurrent`
 * 3. Lowest total occupied slots `activeCount + assignedCount`
 * 4. Oldest `lastAssignedAt` (round-robin fairness)
 * 5. Freshest `lastHeartbeatAt` (healthiest live worker)
 * 6. Lexicographical `deviceId`
 */
export function selectBestMachine<T extends MachineCandidate>(
  candidates: ReadonlyArray<T>,
  requirements: Requirements,
  now: number,
  maybeAffinityKey: Option.Option<string> = Option.none(),
): Option.Option<T> {
  const eligible = candidates.filter(
    (machine) =>
      machine.status === "online" &&
      machine.expiresAt > now &&
      machine.maxConcurrent > 0 &&
      machine.activeCount + machine.assignedCount < machine.maxConcurrent &&
      matchesRequirements(machine.capabilities, requirements),
  );
  if (eligible.length === 0) return Option.none();

  const ranked = [...eligible].sort((a, b) => {
    const warmA = hasWarmAffinity(a.warmKeys, maybeAffinityKey) ? 0 : 1;
    const warmB = hasWarmAffinity(b.warmKeys, maybeAffinityKey) ? 0 : 1;
    if (warmA !== warmB) return warmA - warmB;
    const usedA = a.activeCount + a.assignedCount;
    const usedB = b.activeCount + b.assignedCount;
    const loadDiff = usedA / a.maxConcurrent - usedB / b.maxConcurrent;
    if (loadDiff !== 0) return loadDiff;
    if (usedA !== usedB) return usedA - usedB;
    if (a.lastAssignedAt !== b.lastAssignedAt) return a.lastAssignedAt - b.lastAssignedAt;
    if (a.lastHeartbeatAt !== b.lastHeartbeatAt) return b.lastHeartbeatAt - a.lastHeartbeatAt;
    return a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0;
  });

  return Option.fromUndefinedOr(ranked[0]);
}

/**
 * Orders queued tasks matching `capabilities` so tasks whose soft `affinityKey` is present in `warmKeys` are assigned
 * first, preserving FIFO order within the warm and cold tiers.
 *
 * When `maybeNow` is provided and the oldest eligible queued task has waited longer than `AFFINITY_STARVATION_GUARD_MS`
 * (60 s), strict FIFO order is used so hot affinity keys never starve cold queued tasks.
 */
export function prioritizeQueuedTasksForMachine<T extends { readonly requirements: Requirements; readonly createdAt: number }>(
  queued: ReadonlyArray<T>,
  capabilities: Capabilities,
  warmKeys: ReadonlyArray<string>,
  affinityKeyOf: (task: T) => Option.Option<string>,
  maybeNow: Option.Option<number> = Option.none(),
): Array<T> {
  const eligible = queued.filter((task) => matchesRequirements(capabilities, task.requirements));
  if (eligible.length === 0) return [];

  const maybeOldestWaitMs = Option.flatMap(maybeNow, (now) => Option.map(Arr.head(eligible), (first) => now - first.createdAt));
  if (Option.exists(maybeOldestWaitMs, (waitMs) => waitMs > AFFINITY_STARVATION_GUARD_MS)) {
    return eligible;
  }

  const warm: Array<T> = [];
  const cold: Array<T> = [];
  for (const task of eligible) {
    if (hasWarmAffinity(warmKeys, affinityKeyOf(task))) {
      warm.push(task);
    } else {
      cold.push(task);
    }
  }
  return [...warm, ...cold];
}
