import type { GenericDatabaseReader, GenericDatabaseWriter, NamedTableInfo, QueryInitializer, TableNamesInDataModel } from "convex/server";
import { v, type GenericId, type Infer } from "convex/values";
import { Option, Schema, Struct } from "effect";
import {
  DEFAULT_CLAIM_TIMEOUT_MS,
  DEFAULT_HEARTBEAT_TTL_MS,
  DEFAULT_LEASE_MS,
  DEFAULT_WATCH_LIMIT,
  hostKind,
  machineCapabilities,
  machineResource,
  machineStatus,
  MAX_WARM_KEYS,
  poolResource,
  taskOutcome,
  taskRequirements,
  taskResource,
  taskSpec,
  taskStatus,
} from "jive-resource-provider-workpool";
import type { DataModel, Doc } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import {
  normalizeWarmKeys,
  prioritizeQueuedTasksForMachine,
  sameWarmKeySet,
  selectBestMachine,
  validateAffinityKey,
  type Capabilities,
  type MachineStatus,
} from "./scheduler";

/** Bounded index-read caps; every query terminates in `.unique()`, `.first()`, or `.take(N)` with zero table scans. */
const WARM_KEY_CANDIDATE_LIMIT = 8;
const COLD_DISPATCH_CANDIDATE_LIMIT = 16;
const WARM_KEY_DEVICE_READ_LIMIT = MAX_WARM_KEYS * 2;
const QUEUE_SCAN_LIMIT = 32;
const REASSIGN_DEFAULT_LIMIT = 32;
const REASSIGN_MAX_LIMIT = 64;
const DEFAULT_LIST_LIMIT = 64;
const MAX_LIST_LIMIT = 128;
const MAX_WATCH_LIMIT = 64;
const DEFAULT_MAX_ATTEMPTS = 3;

/**
 * The database as the workpool's own functions may read it: `query` offers only `withIndex`, so every read goes through an
 * index and a table scan does not compile.
 */
interface IndexedReader {
  readonly get: GenericDatabaseReader<DataModel>["get"];
  readonly query: <Table extends TableNamesInDataModel<DataModel>>(table: Table) => Pick<QueryInitializer<NamedTableInfo<DataModel, Table>>, "withIndex">;
}
export type DbQueryCtx = { readonly db: IndexedReader };
export type DbMutationCtx = { readonly db: IndexedReader & Pick<GenericDatabaseWriter<DataModel>, "insert" | "patch" | "delete"> };
type PoolDoc = Doc<"workpoolPools">;
type MachineDoc = Doc<"workpoolMachines">;
type TaskDoc = Doc<"workpoolTasks">;

type PoolWire = Infer<typeof poolResource>;
type MachineWire = Infer<typeof machineResource>;
type TaskWire = Infer<typeof taskResource>;
type HostKind = Infer<typeof hostKind>;
type TaskOutcome = Infer<typeof taskOutcome>;
type TaskSpec = Infer<typeof taskSpec>;

/** Wire encoders for Convex nullable fields, matching Jive's Schema-based Option-to-null pattern. */
const encodeAccountField = Schema.encodeSync(Schema.Struct({ accountId: Schema.OptionFromNullOr(Schema.String) }));
const encodeAssignedAccountField = Schema.encodeSync(Schema.Struct({ assignedAccountId: Schema.OptionFromNullOr(Schema.String) }));
const encodePayloadField = Schema.encodeSync(Schema.Struct({ payload: Schema.OptionFromNullOr(Schema.String) }));
const encodeAffinityKeyField = Schema.encodeSync(Schema.Struct({ affinityKey: Schema.OptionFromNullOr(Schema.String) }));
const encodeNextAssignedField = Schema.encodeSync(Schema.Struct({ nextAssignedTaskId: Schema.OptionFromNullOr(Schema.String) }));
type NextAssignedWire = ReturnType<typeof encodeNextAssignedField>;

const poolLookupResult = v.union(v.object({ status: v.literal("found"), resource: poolResource }), v.object({ status: v.literal("missing") }));
const poolUpdateResult = v.union(v.object({ status: v.literal("ready"), resource: poolResource }), v.object({ status: v.literal("missing") }));
const machineLookupResult = v.union(v.object({ status: v.literal("found"), resource: machineResource }), v.object({ status: v.literal("missing") }));
const machineUpdateResult = v.union(v.object({ status: v.literal("ready"), resource: machineResource }), v.object({ status: v.literal("missing") }));
const taskLookupResult = v.union(v.object({ status: v.literal("found"), resource: taskResource }), v.object({ status: v.literal("missing") }));
const taskUpdateResult = v.union(v.object({ status: v.literal("ready"), resource: taskResource }), v.object({ status: v.literal("missing") }));

const EMPTY_TASK_WIRE = Schema.encodeSync(
  Schema.Struct({
    assignedDeviceId: Schema.OptionFromNullOr(Schema.String),
    assignedAccountId: Schema.OptionFromNullOr(Schema.String),
    assignedOwnerHolder: Schema.OptionFromNullOr(Schema.String),
    assignedAt: Schema.OptionFromNullOr(Schema.Number),
    claimDeadlineAt: Schema.OptionFromNullOr(Schema.Number),
    claimedAt: Schema.OptionFromNullOr(Schema.Number),
    leaseDeadlineAt: Schema.OptionFromNullOr(Schema.Number),
    completedAt: Schema.OptionFromNullOr(Schema.Number),
    outcome: Schema.OptionFromNullOr(Schema.Never),
  }),
)({
  assignedDeviceId: Option.none(),
  assignedAccountId: Option.none(),
  assignedOwnerHolder: Option.none(),
  assignedAt: Option.none(),
  claimDeadlineAt: Option.none(),
  claimedAt: Option.none(),
  leaseDeadlineAt: Option.none(),
  completedAt: Option.none(),
  outcome: Option.none(),
});

const UNASSIGNED_FIELDS = Struct.pick(EMPTY_TASK_WIRE, [
  "assignedDeviceId",
  "assignedAccountId",
  "assignedOwnerHolder",
  "assignedAt",
  "claimDeadlineAt",
  "claimedAt",
  "leaseDeadlineAt",
]);

const CLEAR_DEADLINES = Struct.pick(EMPTY_TASK_WIRE, ["claimDeadlineAt", "leaseDeadlineAt"]);
const CLEAR_CLAIM_AND_LEASE = Struct.pick(EMPTY_TASK_WIRE, ["claimedAt", "leaseDeadlineAt"]);
const CLEAR_CLAIM_DEADLINE = Struct.pick(EMPTY_TASK_WIRE, ["claimDeadlineAt"]);
const CLEAR_LEASE_DEADLINE = Struct.pick(EMPTY_TASK_WIRE, ["leaseDeadlineAt"]);

const clampLimit = (maybeLimit: Option.Option<number>, fallback: number, max: number): number =>
  Option.match(maybeLimit, {
    onNone: () => fallback,
    onSome: (limit) => (Number.isFinite(limit) ? Math.max(1, Math.min(max, Math.floor(limit))) : fallback),
  });

const normalizeNonEmpty = (maybeText: Option.Option<string>): Option.Option<string> => Option.filter(maybeText, (value) => value.length > 0);

const toPoolWire = (doc: PoolDoc): PoolWire => ({
  id: doc.pool,
  ...Struct.pick(doc, ["pool", "heartbeatTtlMs", "claimTimeoutMs", "defaultLeaseMs", "createdAt", "updatedAt"]),
});

const toMachineWire = (doc: MachineDoc): MachineWire => ({
  id: `${doc.pool}/${doc.deviceId}`,
  ...Struct.pick(doc, [
    "pool",
    "deviceId",
    "accountId",
    "ownerHolder",
    "hostKind",
    "status",
    "hasFreeSlot",
    "maxConcurrent",
    "activeCount",
    "assignedCount",
    "capabilities",
    "warmKeys",
    "lastHeartbeatAt",
    "expiresAt",
    "lastAssignedAt",
  ]),
});

const toTaskWire = (doc: TaskDoc): TaskWire => ({
  id: `${doc.pool}/${doc.taskId}`,
  ...Struct.pick(doc, [
    "pool",
    "taskId",
    "workflow",
    "step",
    "flowId",
    "payload",
    "requirements",
    "affinityKey",
    "status",
    "priority",
    "attempt",
    "maxAttempts",
    "assignedDeviceId",
    "assignedAccountId",
    "assignedOwnerHolder",
    "assignedAt",
    "claimDeadlineAt",
    "claimedAt",
    "leaseDeadlineAt",
    "completedAt",
    "outcome",
    "createdAt",
    "updatedAt",
  ]),
});

const computeHasFreeSlot = (status: MachineDoc["status"], activeCount: number, assignedCount: number, maxConcurrent: number): boolean =>
  status === "online" && maxConcurrent > 0 && activeCount + assignedCount < maxConcurrent;

const sameOptionalString = (maybeActual: Option.Option<string>, maybeExpected: Option.Option<string>): boolean =>
  Option.match(maybeActual, {
    onNone: () => Option.isNone(maybeExpected),
    onSome: (actual) => Option.exists(maybeExpected, (expected) => actual === expected),
  });

/**
 * What a call about a machine that isn't the caller's is told, whether another owner holds it or no machine has that ID: one
 * answer naming no ID, so a refusal never tells which machines exist.
 */
export const MACHINE_NOT_OWNED = "This owner has no machine with that ID in this pool.";

/** What a call about a task that isn't assigned to the caller's machine is told, whether or not the task exists. */
export const TASK_NOT_OWNED = "This owner's machine has no task with that ID in this pool.";

/** Why a machine isn't removed: one removal puts at most `REASSIGN_MAX_LIMIT` of its tasks in each status back in the queue. */
export const MACHINE_HOLDS_TOO_MANY = `This machine holds more than ${REASSIGN_MAX_LIMIT} assigned or running tasks, more than one removal puts back in the queue. Set it offline, and remove it once it holds fewer: its running tasks finish, and reassignExpired puts its unclaimed ones back in the queue.`;

/** The machine, when it is the caller's: the same owner, account and device it was registered with. */
function ownedMachine(maybeMachine: Option.Option<MachineDoc>, ownerHolder: string, maybeAccountId: Option.Option<string>): MachineDoc {
  const isOwned = (machine: MachineDoc): boolean =>
    machine.ownerHolder === ownerHolder && sameOptionalString(Option.fromNullOr(machine.accountId), maybeAccountId);
  return Option.getOrThrowWith(Option.filter(maybeMachine, isOwned), () => new Error(MACHINE_NOT_OWNED));
}

/** Whether the task is assigned to the caller's machine: the same device, owner and account it was assigned to. */
const isAssignedTo =
  (deviceId: string, ownerHolder: string, maybeAccountId: Option.Option<string>) =>
  (task: TaskDoc): boolean =>
    Option.contains(Option.fromNullOr(task.assignedDeviceId), deviceId) &&
    Option.contains(Option.fromNullOr(task.assignedOwnerHolder), ownerHolder) &&
    sameOptionalString(Option.fromNullOr(task.assignedAccountId), maybeAccountId);

/** The task, when it is assigned to the caller's machine. */
function ownedTask(maybeTask: Option.Option<TaskDoc>, deviceId: string, ownerHolder: string, maybeAccountId: Option.Option<string>): TaskDoc {
  return Option.getOrThrowWith(Option.filter(maybeTask, isAssignedTo(deviceId, ownerHolder, maybeAccountId)), () => new Error(TASK_NOT_OWNED));
}

async function readPool(ctx: DbQueryCtx, organization: string, pool: string): Promise<Option.Option<PoolDoc>> {
  return Option.fromNullOr(
    await ctx.db
      .query("workpoolPools")
      .withIndex("by_org_pool", (q) => q.eq("organization", organization).eq("pool", pool))
      .unique(),
  );
}

async function readMachine(ctx: DbQueryCtx, organization: string, pool: string, deviceId: string): Promise<Option.Option<MachineDoc>> {
  return Option.fromNullOr(
    await ctx.db
      .query("workpoolMachines")
      .withIndex("by_pool_device", (q) => q.eq("organization", organization).eq("pool", pool).eq("deviceId", deviceId))
      .unique(),
  );
}

async function readTask(ctx: DbQueryCtx, organization: string, pool: string, taskId: string): Promise<Option.Option<TaskDoc>> {
  return Option.fromNullOr(
    await ctx.db
      .query("workpoolTasks")
      .withIndex("by_pool_task", (q) => q.eq("organization", organization).eq("pool", pool).eq("taskId", taskId))
      .unique(),
  );
}

function poolSettingsOf(maybePool: Option.Option<PoolDoc>): {
  readonly heartbeatTtlMs: number;
  readonly claimTimeoutMs: number;
  readonly defaultLeaseMs: number;
} {
  return Option.match(maybePool, {
    onNone: () => ({
      heartbeatTtlMs: DEFAULT_HEARTBEAT_TTL_MS,
      claimTimeoutMs: DEFAULT_CLAIM_TIMEOUT_MS,
      defaultLeaseMs: DEFAULT_LEASE_MS,
    }),
    onSome: (pool) => ({
      heartbeatTtlMs: pool.heartbeatTtlMs,
      claimTimeoutMs: pool.claimTimeoutMs,
      defaultLeaseMs: pool.defaultLeaseMs,
    }),
  });
}

/** Assigns one queued task to a specific eligible machine, updating both rows atomically. */
async function assignTaskToMachine(ctx: DbMutationCtx, task: TaskDoc, machine: MachineDoc, now: number): Promise<TaskDoc> {
  const nextAssignedCount = machine.assignedCount + 1;
  const nextHasFreeSlot = computeHasFreeSlot(machine.status, machine.activeCount, nextAssignedCount, machine.maxConcurrent);
  await ctx.db.patch(machine._id, {
    assignedCount: nextAssignedCount,
    hasFreeSlot: nextHasFreeSlot,
    lastAssignedAt: now,
  });

  const nextAttempt = task.attempt + 1;
  const claimDeadlineAt = now + task.claimTimeoutMs;
  const patch = {
    status: "assigned" as const,
    attempt: nextAttempt,
    assignedDeviceId: machine.deviceId,
    ...encodeAssignedAccountField({ assignedAccountId: Option.fromNullOr(machine.accountId) }),
    assignedOwnerHolder: machine.ownerHolder,
    assignedAt: now,
    claimDeadlineAt,
    ...CLEAR_CLAIM_AND_LEASE,
    updatedAt: now,
  };
  await ctx.db.patch(task._id, patch);
  return { ...task, ...patch };
}

/**
 * Synchronizes a machine's `workpoolWarmKeys` index rows with zero fan-out writes when key membership is unchanged.
 */
async function syncWorkpoolWarmKeys(
  ctx: DbMutationCtx,
  organization: string,
  pool: string,
  deviceId: string,
  prevWarmKeys: ReadonlyArray<string>,
  nextWarmKeys: ReadonlyArray<string>,
  now: number,
): Promise<void> {
  if (sameWarmKeySet(prevWarmKeys, nextWarmKeys)) return;
  const existingRows = await ctx.db
    .query("workpoolWarmKeys")
    .withIndex("by_pool_device", (q) => q.eq("organization", organization).eq("pool", pool).eq("deviceId", deviceId))
    .take(WARM_KEY_DEVICE_READ_LIMIT);
  const nextSet = new Set(nextWarmKeys);
  const kept = new Set<string>();
  for (const row of existingRows) {
    if (!nextSet.has(row.affinityKey) || kept.has(row.affinityKey)) {
      await ctx.db.delete(row._id);
    } else {
      kept.add(row.affinityKey);
    }
  }
  for (const affinityKey of nextWarmKeys) {
    if (kept.has(affinityKey)) continue;
    await ctx.db.insert("workpoolWarmKeys", {
      organization,
      pool,
      affinityKey,
      deviceId,
      warmedAt: now,
    });
  }
}

/** Deletes all `workpoolWarmKeys` index rows for a removed machine (bounded by `WARM_KEY_DEVICE_READ_LIMIT`). */
async function clearWorkpoolWarmKeys(ctx: DbMutationCtx, organization: string, pool: string, deviceId: string): Promise<void> {
  const existingRows = await ctx.db
    .query("workpoolWarmKeys")
    .withIndex("by_pool_device", (q) => q.eq("organization", organization).eq("pool", pool).eq("deviceId", deviceId))
    .take(WARM_KEY_DEVICE_READ_LIMIT);
  for (const row of existingRows) {
    await ctx.db.delete(row._id);
  }
}

/** Attempts to dispatch a single queued task to the best eligible online machine in the pool (O(1) warm lookup, then cold fallback). */
async function dispatchQueuedTask(
  ctx: DbMutationCtx,
  task: TaskDoc,
  now: number,
  maybeExcludeDeviceId: Option.Option<string> = Option.none(),
): Promise<TaskDoc> {
  const maybeAffinityKey = Option.fromNullOr(task.affinityKey);
  if (Option.isSome(maybeAffinityKey)) {
    const warmEntries = await ctx.db
      .query("workpoolWarmKeys")
      .withIndex("by_pool_key_warmed", (q) => q.eq("organization", task.organization).eq("pool", task.pool).eq("affinityKey", maybeAffinityKey.value))
      .order("desc")
      .take(WARM_KEY_CANDIDATE_LIMIT);

    const warmMachines: Array<MachineDoc> = [];
    const seenDevices = new Set<string>();
    for (const entry of warmEntries) {
      if (seenDevices.has(entry.deviceId)) continue;
      if (Option.exists(maybeExcludeDeviceId, (excluded) => excluded === entry.deviceId)) continue;
      seenDevices.add(entry.deviceId);
      const maybeMachine = await readMachine(ctx, task.organization, task.pool, entry.deviceId);
      if (Option.isSome(maybeMachine)) warmMachines.push(maybeMachine.value);
    }
    const maybeBestWarm = selectBestMachine(warmMachines, task.requirements, now, maybeAffinityKey);
    if (Option.isSome(maybeBestWarm)) return await assignTaskToMachine(ctx, task, maybeBestWarm.value, now);
  }

  const candidates = await ctx.db
    .query("workpoolMachines")
    .withIndex("by_pool_dispatch", (q) => q.eq("organization", task.organization).eq("pool", task.pool).eq("status", "online").eq("hasFreeSlot", true))
    .take(COLD_DISPATCH_CANDIDATE_LIMIT);

  const filtered = Option.match(maybeExcludeDeviceId, {
    onNone: () => candidates,
    onSome: (excluded) => candidates.filter((machine) => machine.deviceId !== excluded),
  });
  const maybeBest = selectBestMachine(filtered, task.requirements, now, maybeAffinityKey);
  if (Option.isNone(maybeBest)) return task;
  return await assignTaskToMachine(ctx, task, maybeBest.value, now);
}

/** Fills available slots on one newly registered or newly freed machine from matching queued tasks (warm affinity first with 60s starvation guard, then FIFO). */
async function assignQueuedTasksToMachine(ctx: DbMutationCtx, machineId: GenericId<"workpoolMachines">, now: number): Promise<Array<string>> {
  const maybeInitial = Option.fromNullOr(await ctx.db.get(machineId));
  if (Option.isNone(maybeInitial)) return [];
  let machine = maybeInitial.value;
  if (machine.status !== "online" || machine.expiresAt <= now) return [];
  const freeSlots = Math.max(0, machine.maxConcurrent - (machine.activeCount + machine.assignedCount));
  if (freeSlots === 0) return [];

  const queued = await ctx.db
    .query("workpoolTasks")
    .withIndex("by_pool_status_created", (q) => q.eq("organization", machine.organization).eq("pool", machine.pool).eq("status", "queued"))
    .take(QUEUE_SCAN_LIMIT);

  const prioritized = prioritizeQueuedTasksForMachine(
    queued,
    machine.capabilities,
    machine.warmKeys,
    (task) => Option.fromNullOr(task.affinityKey),
    Option.some(now),
  );

  const assignedTaskIds: Array<string> = [];
  for (const task of prioritized) {
    if (machine.activeCount + machine.assignedCount >= machine.maxConcurrent) break;
    await assignTaskToMachine(ctx, task, machine, now);
    assignedTaskIds.push(task.taskId);
    const nextAssignedCount = machine.assignedCount + 1;
    machine = {
      ...machine,
      assignedCount: nextAssignedCount,
      hasFreeSlot: computeHasFreeSlot(machine.status, machine.activeCount, nextAssignedCount, machine.maxConcurrent),
      lastAssignedAt: now,
    };
  }
  return assignedTaskIds;
}

/** Puts each task back in the queue and offers it to a machine other than `deviceId`; answers the IDs handed out again. */
async function requeueElsewhere(ctx: DbMutationCtx, tasks: ReadonlyArray<TaskDoc>, deviceId: string, now: number): Promise<Array<string>> {
  const reassignedTaskIds: Array<string> = [];
  for (const task of tasks) {
    const requeued = {
      status: "queued" as const,
      ...UNASSIGNED_FIELDS,
      updatedAt: now,
    };
    await ctx.db.patch(task._id, requeued);
    const updated = await dispatchQueuedTask(ctx, { ...task, ...requeued }, now, Option.some(deviceId));
    if (updated.status === "assigned") {
      reassignedTaskIds.push(task.taskId);
    }
  }
  return reassignedTaskIds;
}

/** At most `limit` of the tasks a device holds in `status`. */
async function tasksOnDevice(
  ctx: DbQueryCtx,
  args: { readonly organization: string; readonly pool: string; readonly deviceId: string },
  status: "assigned" | "running",
  limit: number,
): Promise<Array<TaskDoc>> {
  return await ctx.db
    .query("workpoolTasks")
    .withIndex("by_assigned_device_status", (q) =>
      q.eq("organization", args.organization).eq("pool", args.pool).eq("assignedDeviceId", args.deviceId).eq("status", status),
    )
    .take(limit);
}

/**
 * Removes a machine and puts every task assigned to it or running on it back in the queue, so no task stays with a device
 * ID that anyone may register next. A machine holding more tasks in one status than one removal moves stays, untouched.
 */
export async function removeMachineInDb(
  ctx: DbMutationCtx,
  args: { readonly organization: string; readonly pool: string; readonly deviceId: string; readonly maybeNow: Option.Option<number> },
): Promise<boolean> {
  const maybeExisting = await readMachine(ctx, args.organization, args.pool, args.deviceId);
  if (Option.isNone(maybeExisting)) return false;
  const assigned = await tasksOnDevice(ctx, args, "assigned", REASSIGN_MAX_LIMIT + 1);
  const running = await tasksOnDevice(ctx, args, "running", REASSIGN_MAX_LIMIT + 1);
  if (assigned.length > REASSIGN_MAX_LIMIT || running.length > REASSIGN_MAX_LIMIT) {
    throw new Error(MACHINE_HOLDS_TOO_MANY);
  }
  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  await clearWorkpoolWarmKeys(ctx, args.organization, args.pool, args.deviceId);
  await ctx.db.delete(maybeExisting.value._id);
  await requeueElsewhere(ctx, [...assigned, ...running], args.deviceId, now);
  return true;
}

async function releaseMachineSlot(
  ctx: DbMutationCtx,
  organization: string,
  pool: string,
  deviceId: string,
  slot: "assigned" | "active",
  markOffline: boolean,
): Promise<Option.Option<MachineDoc>> {
  const maybeMachine = await readMachine(ctx, organization, pool, deviceId);
  if (Option.isNone(maybeMachine)) return Option.none();
  const machine = maybeMachine.value;
  const nextAssigned = slot === "assigned" ? Math.max(0, machine.assignedCount - 1) : machine.assignedCount;
  const nextActive = slot === "active" ? Math.max(0, machine.activeCount - 1) : machine.activeCount;
  const nextStatus = markOffline ? ("offline" as const) : machine.status;
  const nextHasFreeSlot = computeHasFreeSlot(nextStatus, nextActive, nextAssigned, machine.maxConcurrent);
  await ctx.db.patch(machine._id, {
    status: nextStatus,
    assignedCount: nextAssigned,
    activeCount: nextActive,
    hasFreeSlot: nextHasFreeSlot,
  });
  if (markOffline) {
    await clearWorkpoolWarmKeys(ctx, organization, pool, deviceId);
  }
  return Option.some({
    ...machine,
    status: nextStatus,
    assignedCount: nextAssigned,
    activeCount: nextActive,
    hasFreeSlot: nextHasFreeSlot,
  });
}

// ---------------------------------------------------------------------------
// Direct ACID DB operations (used by native connector mutations/queries and Convex exports)
// ---------------------------------------------------------------------------

export async function registerMachineInDb(
  ctx: DbMutationCtx,
  args: {
    readonly organization: string;
    readonly pool: string;
    readonly deviceId: string;
    readonly ownerHolder: string;
    readonly maybeAccountId: Option.Option<string>;
    readonly hostKind: HostKind;
    readonly maxConcurrent: number;
    readonly capabilities: Capabilities;
    readonly maybeWarmKeys: Option.Option<ReadonlyArray<string>>;
    readonly maybeNow: Option.Option<number>;
  },
): Promise<{ readonly machine: MachineWire; readonly assignedTaskIds: Array<string> }> {
  if (!Number.isInteger(args.maxConcurrent) || args.maxConcurrent < 1) {
    throw new Error("maxConcurrent must be an integer greater than or equal to 1.");
  }
  if (args.ownerHolder.length === 0) {
    throw new Error("A machine needs an owner, and the organization's code gave none.");
  }
  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  const maybeAccountId = normalizeNonEmpty(args.maybeAccountId);
  const warmKeys = Option.match(args.maybeWarmKeys, { onNone: () => [], onSome: normalizeWarmKeys });
  const maybePool = await readPool(ctx, args.organization, args.pool);
  const { heartbeatTtlMs } = poolSettingsOf(maybePool);
  const maybeExisting = await readMachine(ctx, args.organization, args.pool, args.deviceId);

  if (Option.isSome(maybeExisting)) {
    const existing = ownedMachine(maybeExisting, args.ownerHolder, maybeAccountId);

    const nextHasFreeSlot = computeHasFreeSlot("online", existing.activeCount, existing.assignedCount, args.maxConcurrent);
    const patch = {
      hostKind: args.hostKind,
      status: "online" as const,
      hasFreeSlot: nextHasFreeSlot,
      maxConcurrent: args.maxConcurrent,
      capabilities: args.capabilities,
      warmKeys,
      lastHeartbeatAt: now,
      expiresAt: now + heartbeatTtlMs,
    };
    await ctx.db.patch(existing._id, patch);
    await syncWorkpoolWarmKeys(ctx, args.organization, args.pool, args.deviceId, existing.status === "offline" ? [] : existing.warmKeys, warmKeys, now);
    const assignedTaskIds = nextHasFreeSlot ? await assignQueuedTasksToMachine(ctx, existing._id, now) : [];
    const fallback = { ...existing, ...patch };
    const latest = assignedTaskIds.length > 0 ? Option.getOrElse(Option.fromNullOr(await ctx.db.get(existing._id)), () => fallback) : fallback;
    return { machine: toMachineWire(latest), assignedTaskIds };
  }

  const row = {
    organization: args.organization,
    pool: args.pool,
    deviceId: args.deviceId,
    ...encodeAccountField({ accountId: maybeAccountId }),
    ownerHolder: args.ownerHolder,
    hostKind: args.hostKind,
    status: "online" as const,
    hasFreeSlot: true,
    maxConcurrent: args.maxConcurrent,
    activeCount: 0,
    assignedCount: 0,
    capabilities: args.capabilities,
    warmKeys,
    lastHeartbeatAt: now,
    expiresAt: now + heartbeatTtlMs,
    lastAssignedAt: 0,
  };
  const id = await ctx.db.insert("workpoolMachines", row);
  await syncWorkpoolWarmKeys(ctx, args.organization, args.pool, args.deviceId, [], warmKeys, now);
  const assignedTaskIds = await assignQueuedTasksToMachine(ctx, id, now);
  const fallback = { _id: id, _creationTime: now, ...row };
  const latest = assignedTaskIds.length > 0 ? Option.getOrElse(Option.fromNullOr(await ctx.db.get(id)), () => fallback) : fallback;
  return { machine: toMachineWire(latest), assignedTaskIds };
}

export async function heartbeatMachineInDb(
  ctx: DbMutationCtx,
  args: {
    readonly organization: string;
    readonly pool: string;
    readonly deviceId: string;
    readonly ownerHolder: string;
    readonly maybeAccountId: Option.Option<string>;
    readonly maybeHostKind: Option.Option<HostKind>;
    readonly maybeMaxConcurrent: Option.Option<number>;
    readonly maybeCapabilities: Option.Option<Capabilities>;
    readonly maybeWarmKeys: Option.Option<ReadonlyArray<string>>;
    readonly maybeStatus: Option.Option<MachineStatus>;
    readonly maybeNow: Option.Option<number>;
  },
): Promise<{ readonly machine: MachineWire; readonly assignedTaskIds: Array<string> }> {
  const maybeAccountId = normalizeNonEmpty(args.maybeAccountId);
  const existing = ownedMachine(await readMachine(ctx, args.organization, args.pool, args.deviceId), args.ownerHolder, maybeAccountId);

  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  const maybePool = await readPool(ctx, args.organization, args.pool);
  const { heartbeatTtlMs } = poolSettingsOf(maybePool);

  const nextHostKind = Option.getOrElse(args.maybeHostKind, () => existing.hostKind);
  const nextMaxConcurrent = Option.getOrElse(args.maybeMaxConcurrent, () => existing.maxConcurrent);
  if (!Number.isInteger(nextMaxConcurrent) || nextMaxConcurrent < 1) {
    throw new Error("maxConcurrent must be an integer greater than or equal to 1.");
  }
  const nextCapabilities = Option.getOrElse(args.maybeCapabilities, () => existing.capabilities);
  const nextWarmKeys = Option.match(args.maybeWarmKeys, {
    onNone: () => existing.warmKeys,
    onSome: normalizeWarmKeys,
  });
  const nextStatus = Option.getOrElse(args.maybeStatus, () => (existing.status === "offline" ? ("online" as const) : existing.status));
  const nextHasFreeSlot = computeHasFreeSlot(nextStatus, existing.activeCount, existing.assignedCount, nextMaxConcurrent);

  const patch = {
    hostKind: nextHostKind,
    status: nextStatus,
    hasFreeSlot: nextHasFreeSlot,
    maxConcurrent: nextMaxConcurrent,
    capabilities: nextCapabilities,
    warmKeys: nextWarmKeys,
    lastHeartbeatAt: now,
    expiresAt: now + heartbeatTtlMs,
  };
  await ctx.db.patch(existing._id, patch);
  if (Option.isSome(args.maybeWarmKeys) || (existing.status === "offline" && nextStatus === "online")) {
    await syncWorkpoolWarmKeys(ctx, args.organization, args.pool, args.deviceId, existing.status === "offline" ? [] : existing.warmKeys, nextWarmKeys, now);
  }

  const assignedTaskIds = nextHasFreeSlot ? await assignQueuedTasksToMachine(ctx, existing._id, now) : [];
  const fallback = { ...existing, ...patch };
  const latest = assignedTaskIds.length > 0 ? Option.getOrElse(Option.fromNullOr(await ctx.db.get(existing._id)), () => fallback) : fallback;
  return { machine: toMachineWire(latest), assignedTaskIds };
}

export async function drainMachineInDb(
  ctx: DbMutationCtx,
  args: {
    readonly organization: string;
    readonly pool: string;
    readonly deviceId: string;
    readonly ownerHolder: string;
    readonly maybeAccountId: Option.Option<string>;
    readonly maybeNow: Option.Option<number>;
  },
): Promise<MachineWire> {
  const maybeAccountId = normalizeNonEmpty(args.maybeAccountId);
  const existing = ownedMachine(await readMachine(ctx, args.organization, args.pool, args.deviceId), args.ownerHolder, maybeAccountId);
  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  const patch = { status: "draining" as const, hasFreeSlot: false, lastHeartbeatAt: now };
  await ctx.db.patch(existing._id, patch);
  return toMachineWire({ ...existing, ...patch });
}

export async function unregisterMachineInDb(
  ctx: DbMutationCtx,
  args: {
    readonly organization: string;
    readonly pool: string;
    readonly deviceId: string;
    readonly ownerHolder: string;
    readonly maybeAccountId: Option.Option<string>;
    readonly maybeNow: Option.Option<number>;
  },
): Promise<{ readonly machine: MachineWire; readonly reassignedTaskIds: Array<string> }> {
  const maybeAccountId = normalizeNonEmpty(args.maybeAccountId);
  const existing = ownedMachine(await readMachine(ctx, args.organization, args.pool, args.deviceId), args.ownerHolder, maybeAccountId);
  const now = Option.getOrElse(args.maybeNow, () => Date.now());

  // Mark offline and clear warm-key index entries so reassigned/new tasks never waste warm lookup slots on an unregistered device.
  await ctx.db.patch(existing._id, {
    status: "offline",
    hasFreeSlot: false,
    assignedCount: 0,
    lastHeartbeatAt: now,
    expiresAt: now,
  });
  await clearWorkpoolWarmKeys(ctx, args.organization, args.pool, args.deviceId);

  const unacknowledged = await tasksOnDevice(ctx, args, "assigned", REASSIGN_MAX_LIMIT);
  const reassignedTaskIds = await requeueElsewhere(ctx, unacknowledged, args.deviceId, now);

  const fallback = { ...existing, status: "offline" as const, hasFreeSlot: false, assignedCount: 0, lastHeartbeatAt: now, expiresAt: now };
  const updatedMachine = Option.getOrElse(Option.fromNullOr(await ctx.db.get(existing._id)), () => fallback);
  return { machine: toMachineWire(updatedMachine), reassignedTaskIds };
}

export async function enqueueTaskInDb(
  ctx: DbMutationCtx,
  args: {
    readonly organization: string;
    readonly spec: TaskSpec;
    readonly maybeNow: Option.Option<number>;
  },
): Promise<{ readonly task: TaskWire }> {
  const { organization, spec } = args;
  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  const maybeExisting = await readTask(ctx, organization, spec.pool, spec.taskId);
  if (Option.isSome(maybeExisting)) {
    return { task: toTaskWire(maybeExisting.value) };
  }

  const maybePool = await readPool(ctx, organization, spec.pool);
  const settings = poolSettingsOf(maybePool);
  const claimTimeoutMs = Option.getOrElse(Option.fromUndefinedOr(spec.claimTimeoutMs), () => settings.claimTimeoutMs);
  const leaseMs = Option.getOrElse(Option.fromUndefinedOr(spec.leaseMs), () => settings.defaultLeaseMs);
  const maxAttempts = Option.getOrElse(Option.fromUndefinedOr(spec.maxAttempts), () => DEFAULT_MAX_ATTEMPTS);
  const maybeAffinityKey = validateAffinityKey(Option.fromUndefinedOr(spec.affinityKey));

  const baseRow = {
    organization,
    pool: spec.pool,
    taskId: spec.taskId,
    workflow: spec.workflow,
    step: spec.step,
    flowId: spec.flowId,
    ...encodePayloadField({ payload: Option.fromUndefinedOr(spec.payload) }),
    requirements: Option.getOrElse(Option.fromUndefinedOr(spec.requirements), () => ({})),
    ...encodeAffinityKeyField({ affinityKey: maybeAffinityKey }),
    status: "queued" as const,
    priority: Option.getOrElse(Option.fromUndefinedOr(spec.priority), () => 0),
    attempt: 0,
    maxAttempts: Math.max(1, Math.floor(maxAttempts)),
    claimTimeoutMs,
    leaseMs,
    ...EMPTY_TASK_WIRE,
    createdAt: now,
    updatedAt: now,
  };

  const id = await ctx.db.insert("workpoolTasks", baseRow);
  const inserted: TaskDoc = { _id: id, _creationTime: now, ...baseRow };
  const finalTask = await dispatchQueuedTask(ctx, inserted, now);
  return { task: toTaskWire(finalTask) };
}

/**
 * Reactive O(1) indexed live query implementation for `workpool.task watch`.
 *
 * Enforces strict device ownership before reading strictly `by_assigned_device_status` bounded by `.take(limit)`.
 */
export async function watchTasksInDb(
  ctx: DbQueryCtx,
  args: {
    readonly organization: string;
    readonly pool: string;
    readonly deviceId: string;
    readonly ownerHolder: string;
    readonly maybeAccountId: Option.Option<string>;
    readonly maybeLimit: Option.Option<number>;
  },
): Promise<Array<TaskWire>> {
  const maybeAccountId = normalizeNonEmpty(args.maybeAccountId);
  // Refuses a machine that isn't the caller's before reading which tasks it has.
  ownedMachine(await readMachine(ctx, args.organization, args.pool, args.deviceId), args.ownerHolder, maybeAccountId);

  const limit = clampLimit(args.maybeLimit, DEFAULT_WATCH_LIMIT, MAX_WATCH_LIMIT);
  const rows = await tasksOnDevice(ctx, args, "assigned", limit);
  // Only tasks assigned under the caller's owner and account: the machine's device ID alone doesn't say whose a task is.
  return rows.filter(isAssignedTo(args.deviceId, args.ownerHolder, maybeAccountId)).map(toTaskWire);
}

export async function claimTaskInDb(
  ctx: DbMutationCtx,
  args: {
    readonly organization: string;
    readonly pool: string;
    readonly taskId: string;
    readonly deviceId: string;
    readonly ownerHolder: string;
    readonly maybeAccountId: Option.Option<string>;
    readonly maybeLeaseMs: Option.Option<number>;
    readonly maybeNow: Option.Option<number>;
  },
): Promise<{ readonly status: "claimed"; readonly task: TaskWire } | { readonly status: "notAssigned"; readonly reason: string }> {
  const maybeAccountId = normalizeNonEmpty(args.maybeAccountId);
  const task = ownedTask(await readTask(ctx, args.organization, args.pool, args.taskId), args.deviceId, args.ownerHolder, maybeAccountId);

  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  if (task.status !== "assigned") {
    return { status: "notAssigned" as const, reason: `Task "${args.taskId}" is in status "${task.status}", not "assigned".` };
  }
  if (Option.exists(Option.fromNullOr(task.claimDeadlineAt), (deadline) => deadline < now)) {
    return { status: "notAssigned" as const, reason: `Claim deadline for task "${args.taskId}" already expired.` };
  }

  const effectiveLeaseMs = Option.getOrElse(args.maybeLeaseMs, () => task.leaseMs);
  if (effectiveLeaseMs <= 0) {
    throw new Error("leaseMs must be positive.");
  }

  const patch = {
    status: "running" as const,
    claimedAt: now,
    ...CLEAR_CLAIM_DEADLINE,
    leaseDeadlineAt: now + effectiveLeaseMs,
    updatedAt: now,
  };
  await ctx.db.patch(task._id, patch);

  const maybeMachine = await readMachine(ctx, args.organization, args.pool, args.deviceId);
  if (Option.isSome(maybeMachine)) {
    const machine = maybeMachine.value;
    const nextAssigned = Math.max(0, machine.assignedCount - 1);
    const nextActive = machine.activeCount + 1;
    await ctx.db.patch(machine._id, {
      assignedCount: nextAssigned,
      activeCount: nextActive,
      hasFreeSlot: computeHasFreeSlot(machine.status, nextActive, nextAssigned, machine.maxConcurrent),
    });
  }

  return { status: "claimed" as const, task: toTaskWire({ ...task, ...patch }) };
}

export async function renewLeaseInDb(
  ctx: DbMutationCtx,
  args: {
    readonly organization: string;
    readonly pool: string;
    readonly taskId: string;
    readonly deviceId: string;
    readonly ownerHolder: string;
    readonly maybeAccountId: Option.Option<string>;
    readonly maybeLeaseMs: Option.Option<number>;
    readonly maybeNow: Option.Option<number>;
  },
): Promise<{ readonly status: "renewed"; readonly task: TaskWire } | { readonly status: "lostLease"; readonly reason: string }> {
  const maybeAccountId = normalizeNonEmpty(args.maybeAccountId);
  const task = ownedTask(await readTask(ctx, args.organization, args.pool, args.taskId), args.deviceId, args.ownerHolder, maybeAccountId);

  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  if (task.status !== "running") {
    return { status: "lostLease" as const, reason: `Task "${args.taskId}" is in status "${task.status}", not "running".` };
  }
  if (Option.exists(Option.fromNullOr(task.leaseDeadlineAt), (deadline) => deadline < now)) {
    return { status: "lostLease" as const, reason: `Lease for task "${args.taskId}" already expired.` };
  }

  const effectiveLeaseMs = Option.getOrElse(args.maybeLeaseMs, () => task.leaseMs);
  if (effectiveLeaseMs <= 0) {
    throw new Error("leaseMs must be positive.");
  }

  const patch = { leaseDeadlineAt: now + effectiveLeaseMs, updatedAt: now };
  await ctx.db.patch(task._id, patch);
  return { status: "renewed" as const, task: toTaskWire({ ...task, ...patch }) };
}

export async function completeTaskInDb(
  ctx: DbMutationCtx,
  args: {
    readonly organization: string;
    readonly pool: string;
    readonly taskId: string;
    readonly deviceId: string;
    readonly ownerHolder: string;
    readonly maybeAccountId: Option.Option<string>;
    readonly outcome: TaskOutcome;
    readonly maybeWarmKeys: Option.Option<ReadonlyArray<string>>;
    readonly maybeNow: Option.Option<number>;
  },
): Promise<{ readonly task: TaskWire } & NextAssignedWire> {
  const maybeAccountId = normalizeNonEmpty(args.maybeAccountId);
  const task = ownedTask(await readTask(ctx, args.organization, args.pool, args.taskId), args.deviceId, args.ownerHolder, maybeAccountId);
  if (task.status !== "running") {
    throw new Error(`Cannot complete task "${args.taskId}" in status "${task.status}".`);
  }

  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  const maybeNextWarmKeys = Option.map(args.maybeWarmKeys, normalizeWarmKeys);
  const patch = {
    status: "completed" as const,
    ...CLEAR_DEADLINES,
    completedAt: now,
    outcome: args.outcome,
    updatedAt: now,
  };
  await ctx.db.patch(task._id, patch);

  const maybeFreed = await releaseMachineSlot(ctx, args.organization, args.pool, args.deviceId, "active", false);
  if (Option.isSome(maybeFreed) && Option.isSome(maybeNextWarmKeys)) {
    const freed = maybeFreed.value;
    const nextWarmKeys = maybeNextWarmKeys.value;
    const sameOrder =
      freed.warmKeys.length === nextWarmKeys.length && freed.warmKeys.every((key, i) => Option.contains(Option.fromUndefinedOr(nextWarmKeys[i]), key));
    if (!sameOrder) {
      await ctx.db.patch(freed._id, { warmKeys: nextWarmKeys });
    }
    await syncWorkpoolWarmKeys(ctx, args.organization, args.pool, args.deviceId, freed.warmKeys, nextWarmKeys, now);
  }
  const assigned = Option.isSome(maybeFreed) ? await assignQueuedTasksToMachine(ctx, maybeFreed.value._id, now) : [];

  return {
    task: toTaskWire({ ...task, ...patch }),
    ...encodeNextAssignedField({ nextAssignedTaskId: Option.fromUndefinedOr(assigned[0]) }),
  };
}

export async function failTaskInDb(
  ctx: DbMutationCtx,
  args: {
    readonly organization: string;
    readonly pool: string;
    readonly taskId: string;
    readonly deviceId: string;
    readonly ownerHolder: string;
    readonly maybeAccountId: Option.Option<string>;
    readonly error: string;
    readonly maybeRetryable: Option.Option<boolean>;
    readonly maybeSpend: Option.Option<Record<string, number>>;
    readonly maybeNow: Option.Option<number>;
  },
): Promise<{ readonly status: "requeued" | "failed"; readonly task: TaskWire } & NextAssignedWire> {
  const maybeAccountId = normalizeNonEmpty(args.maybeAccountId);
  const task = ownedTask(await readTask(ctx, args.organization, args.pool, args.taskId), args.deviceId, args.ownerHolder, maybeAccountId);
  if (task.status !== "running") {
    throw new Error(`Cannot fail task "${args.taskId}" in status "${task.status}".`);
  }

  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  const retryable = Option.getOrElse(args.maybeRetryable, () => false);
  const shouldRequeue = retryable && task.attempt < task.maxAttempts;
  const outcome = {
    error: args.error,
    retryable,
    ...(Option.isSome(args.maybeSpend) ? { spend: args.maybeSpend.value } : {}),
  };

  const maybeFreed = await releaseMachineSlot(ctx, args.organization, args.pool, args.deviceId, "active", false);

  let updatedTask: TaskDoc;
  if (shouldRequeue) {
    const requeuePatch = {
      status: "queued" as const,
      ...UNASSIGNED_FIELDS,
      outcome,
      updatedAt: now,
    };
    await ctx.db.patch(task._id, requeuePatch);
    updatedTask = await dispatchQueuedTask(ctx, { ...task, ...requeuePatch }, now, Option.some(args.deviceId));
  } else {
    const failPatch = {
      status: "failed" as const,
      ...CLEAR_DEADLINES,
      completedAt: now,
      outcome,
      updatedAt: now,
    };
    await ctx.db.patch(task._id, failPatch);
    updatedTask = { ...task, ...failPatch };
  }

  const assigned = Option.isSome(maybeFreed) ? await assignQueuedTasksToMachine(ctx, maybeFreed.value._id, now) : [];

  return {
    status: shouldRequeue ? ("requeued" as const) : ("failed" as const),
    task: toTaskWire(updatedTask),
    ...encodeNextAssignedField({ nextAssignedTaskId: Option.fromUndefinedOr(assigned[0]) }),
  };
}

export async function cancelTaskInDb(
  ctx: DbMutationCtx,
  args: {
    readonly organization: string;
    readonly pool: string;
    readonly taskId: string;
    readonly maybeReason: Option.Option<string>;
    readonly maybeNow: Option.Option<number>;
  },
): Promise<{ readonly task: TaskWire } & NextAssignedWire> {
  const maybeTask = await readTask(ctx, args.organization, args.pool, args.taskId);
  if (Option.isNone(maybeTask)) {
    throw new Error(`Task "${args.taskId}" does not exist in pool "${args.pool}".`);
  }
  const task = maybeTask.value;
  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  const priorStatus = task.status;
  const maybePriorDeviceId = Option.fromNullOr(task.assignedDeviceId);

  const patch = {
    status: "cancelled" as const,
    ...CLEAR_DEADLINES,
    completedAt: now,
    ...(Option.isSome(args.maybeReason) ? { outcome: { error: args.maybeReason.value, retryable: false } } : {}),
    updatedAt: now,
  };
  await ctx.db.patch(task._id, patch);

  let maybeNextAssigned: Option.Option<string> = Option.none();
  if (Option.isSome(maybePriorDeviceId) && (priorStatus === "assigned" || priorStatus === "running")) {
    const slot = priorStatus === "assigned" ? "assigned" : "active";
    const maybeFreed = await releaseMachineSlot(ctx, args.organization, args.pool, maybePriorDeviceId.value, slot, false);
    if (Option.isSome(maybeFreed)) {
      const assigned = await assignQueuedTasksToMachine(ctx, maybeFreed.value._id, now);
      maybeNextAssigned = Option.fromUndefinedOr(assigned[0]);
    }
  }

  return {
    task: toTaskWire({ ...task, ...patch }),
    ...encodeNextAssignedField({ nextAssignedTaskId: maybeNextAssigned }),
  };
}

export async function reassignExpiredInDb(
  ctx: DbMutationCtx,
  args: { readonly organization: string; readonly pool: string; readonly maybeLimit: Option.Option<number>; readonly maybeNow: Option.Option<number> },
): Promise<{
  readonly expiredClaims: number;
  readonly expiredLeases: number;
  readonly markedOffline: number;
  readonly reassigned: number;
}> {
  const now = Option.getOrElse(args.maybeNow, () => Date.now());
  const limit = clampLimit(args.maybeLimit, REASSIGN_DEFAULT_LIMIT, REASSIGN_MAX_LIMIT);

  let markedOffline = 0;
  let expiredClaims = 0;
  let expiredLeases = 0;
  let reassigned = 0;

  // 1. Mark stale online machines whose availability TTL expired as offline (bounded index read).
  const expiredMachines = await ctx.db
    .query("workpoolMachines")
    .withIndex("by_expires_at", (q) => q.eq("organization", args.organization).eq("pool", args.pool).eq("status", "online").lte("expiresAt", now))
    .take(limit);

  for (const machine of expiredMachines) {
    await ctx.db.patch(machine._id, { status: "offline", hasFreeSlot: false });
    await clearWorkpoolWarmKeys(ctx, machine.organization, machine.pool, machine.deviceId);
    markedOffline += 1;
  }

  // 2. Reclaim expired unacknowledged claims (`status: "assigned"` past `claimDeadlineAt`).
  const overdueClaims = await ctx.db
    .query("workpoolTasks")
    .withIndex("by_claim_deadline", (q) => q.eq("organization", args.organization).eq("pool", args.pool).eq("status", "assigned").lte("claimDeadlineAt", now))
    .take(limit);

  for (const task of overdueClaims) {
    expiredClaims += 1;
    const maybeStaleDeviceId = Option.fromNullOr(task.assignedDeviceId);
    if (Option.isSome(maybeStaleDeviceId)) {
      const maybeReleased = await releaseMachineSlot(ctx, args.organization, args.pool, maybeStaleDeviceId.value, "assigned", true);
      if (Option.isSome(maybeReleased)) markedOffline += 1;
    }

    if (task.attempt >= task.maxAttempts) {
      await ctx.db.patch(task._id, {
        status: "failed",
        ...CLEAR_CLAIM_DEADLINE,
        completedAt: now,
        outcome: { error: "Task exceeded maxAttempts after claim timeout.", retryable: false },
        updatedAt: now,
      });
    } else {
      const requeuePatch = {
        status: "queued" as const,
        ...UNASSIGNED_FIELDS,
        updatedAt: now,
      };
      await ctx.db.patch(task._id, requeuePatch);
      const next = await dispatchQueuedTask(ctx, { ...task, ...requeuePatch }, now, maybeStaleDeviceId);
      if (next.status === "assigned") reassigned += 1;
    }
  }

  // 3. Reclaim expired active worker leases (`status: "running"` past `leaseDeadlineAt`).
  const overdueLeases = await ctx.db
    .query("workpoolTasks")
    .withIndex("by_lease_deadline", (q) => q.eq("organization", args.organization).eq("pool", args.pool).eq("status", "running").lte("leaseDeadlineAt", now))
    .take(limit);

  for (const task of overdueLeases) {
    expiredLeases += 1;
    const maybeStaleDeviceId = Option.fromNullOr(task.assignedDeviceId);
    if (Option.isSome(maybeStaleDeviceId)) {
      const maybeReleased = await releaseMachineSlot(ctx, args.organization, args.pool, maybeStaleDeviceId.value, "active", true);
      if (Option.isSome(maybeReleased)) markedOffline += 1;
    }

    if (task.attempt >= task.maxAttempts) {
      await ctx.db.patch(task._id, {
        status: "failed",
        ...CLEAR_LEASE_DEADLINE,
        completedAt: now,
        outcome: { error: "Task exceeded maxAttempts after active worker lease timeout.", retryable: false },
        updatedAt: now,
      });
    } else {
      const requeuePatch = {
        status: "queued" as const,
        ...UNASSIGNED_FIELDS,
        updatedAt: now,
      };
      await ctx.db.patch(task._id, requeuePatch);
      const next = await dispatchQueuedTask(ctx, { ...task, ...requeuePatch }, now, maybeStaleDeviceId);
      if (next.status === "assigned") reassigned += 1;
    }
  }

  return { expiredClaims, expiredLeases, markedOffline, reassigned };
}

// ---------------------------------------------------------------------------
// Pool operations
// ---------------------------------------------------------------------------

export const createPool = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    heartbeatTtlMs: v.optional(v.number()),
    claimTimeoutMs: v.optional(v.number()),
    defaultLeaseMs: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: poolResource,
  handler: async (ctx, args) => {
    const now = Option.getOrElse(Option.fromUndefinedOr(args.now), () => Date.now());
    const heartbeatTtlMs = Option.getOrElse(Option.fromUndefinedOr(args.heartbeatTtlMs), () => DEFAULT_HEARTBEAT_TTL_MS);
    const claimTimeoutMs = Option.getOrElse(Option.fromUndefinedOr(args.claimTimeoutMs), () => DEFAULT_CLAIM_TIMEOUT_MS);
    const defaultLeaseMs = Option.getOrElse(Option.fromUndefinedOr(args.defaultLeaseMs), () => DEFAULT_LEASE_MS);
    if (heartbeatTtlMs <= 0 || claimTimeoutMs <= 0 || defaultLeaseMs <= 0) {
      throw new Error("Pool timing parameters (heartbeatTtlMs, claimTimeoutMs, defaultLeaseMs) must be positive.");
    }
    const maybeExisting = await readPool(ctx, args.organization, args.pool);
    if (Option.isSome(maybeExisting)) {
      const updated = { heartbeatTtlMs, claimTimeoutMs, defaultLeaseMs, updatedAt: now };
      await ctx.db.patch(maybeExisting.value._id, updated);
      return toPoolWire({ ...maybeExisting.value, ...updated });
    }
    const row = {
      organization: args.organization,
      pool: args.pool,
      heartbeatTtlMs,
      claimTimeoutMs,
      defaultLeaseMs,
      createdAt: now,
      updatedAt: now,
    };
    const id = await ctx.db.insert("workpoolPools", row);
    return toPoolWire({ _id: id, _creationTime: now, ...row });
  },
});

export const getPool = query({
  args: { organization: v.string(), pool: v.string() },
  returns: poolLookupResult,
  handler: async (ctx, args) =>
    Option.match(await readPool(ctx, args.organization, args.pool), {
      onNone: () => ({ status: "missing" as const }),
      onSome: (pool) => ({ status: "found" as const, resource: toPoolWire(pool) }),
    }),
});

export const listPools = query({
  args: { organization: v.string(), limit: v.optional(v.number()) },
  returns: v.array(poolResource),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("workpoolPools")
      .withIndex("by_org", (q) => q.eq("organization", args.organization))
      .take(clampLimit(Option.fromUndefinedOr(args.limit), DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT));
    return rows.map(toPoolWire);
  },
});

export const updatePool = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    heartbeatTtlMs: v.optional(v.number()),
    claimTimeoutMs: v.optional(v.number()),
    defaultLeaseMs: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: poolUpdateResult,
  handler: async (ctx, args) => {
    const maybeExisting = await readPool(ctx, args.organization, args.pool);
    if (Option.isNone(maybeExisting)) return { status: "missing" as const };
    const now = Option.getOrElse(Option.fromUndefinedOr(args.now), () => Date.now());
    const existing = maybeExisting.value;
    const heartbeatTtlMs = Option.getOrElse(Option.fromUndefinedOr(args.heartbeatTtlMs), () => existing.heartbeatTtlMs);
    const claimTimeoutMs = Option.getOrElse(Option.fromUndefinedOr(args.claimTimeoutMs), () => existing.claimTimeoutMs);
    const defaultLeaseMs = Option.getOrElse(Option.fromUndefinedOr(args.defaultLeaseMs), () => existing.defaultLeaseMs);
    if (heartbeatTtlMs <= 0 || claimTimeoutMs <= 0 || defaultLeaseMs <= 0) {
      throw new Error("Pool timing parameters must be positive.");
    }
    const patch = { heartbeatTtlMs, claimTimeoutMs, defaultLeaseMs, updatedAt: now };
    await ctx.db.patch(existing._id, patch);
    return { status: "ready" as const, resource: toPoolWire({ ...existing, ...patch }) };
  },
});

export const removePool = mutation({
  args: { organization: v.string(), pool: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const maybeExisting = await readPool(ctx, args.organization, args.pool);
    if (Option.isNone(maybeExisting)) return false;
    await ctx.db.delete(maybeExisting.value._id);
    return true;
  },
});

// ---------------------------------------------------------------------------
// Machine operations (per-device isolated rows, slow heartbeats)
// ---------------------------------------------------------------------------

export const registerMachine = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    deviceId: v.string(),
    ownerHolder: v.string(),
    accountId: v.optional(v.string()),
    hostKind,
    maxConcurrent: v.number(),
    capabilities: machineCapabilities,
    warmKeys: v.optional(v.array(v.string())),
    now: v.optional(v.number()),
  },
  returns: v.object({
    machine: machineResource,
    assignedTaskIds: v.array(v.string()),
  }),
  handler: async (ctx, args) =>
    await registerMachineInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      deviceId: args.deviceId,
      ownerHolder: args.ownerHolder,
      maybeAccountId: Option.fromUndefinedOr(args.accountId),
      hostKind: args.hostKind,
      maxConcurrent: args.maxConcurrent,
      capabilities: args.capabilities,
      maybeWarmKeys: Option.fromUndefinedOr(args.warmKeys),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const heartbeatMachine = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    deviceId: v.string(),
    ownerHolder: v.string(),
    accountId: v.optional(v.string()),
    hostKind: v.optional(hostKind),
    maxConcurrent: v.optional(v.number()),
    capabilities: v.optional(machineCapabilities),
    warmKeys: v.optional(v.array(v.string())),
    status: v.optional(machineStatus),
    now: v.optional(v.number()),
  },
  returns: v.object({
    machine: machineResource,
    assignedTaskIds: v.array(v.string()),
  }),
  handler: async (ctx, args) =>
    await heartbeatMachineInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      deviceId: args.deviceId,
      ownerHolder: args.ownerHolder,
      maybeAccountId: Option.fromUndefinedOr(args.accountId),
      maybeHostKind: Option.fromUndefinedOr(args.hostKind),
      maybeMaxConcurrent: Option.fromUndefinedOr(args.maxConcurrent),
      maybeCapabilities: Option.fromUndefinedOr(args.capabilities),
      maybeWarmKeys: Option.fromUndefinedOr(args.warmKeys),
      maybeStatus: Option.fromUndefinedOr(args.status),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const drainMachine = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    deviceId: v.string(),
    ownerHolder: v.string(),
    accountId: v.optional(v.string()),
    now: v.optional(v.number()),
  },
  returns: machineResource,
  handler: async (ctx, args) =>
    await drainMachineInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      deviceId: args.deviceId,
      ownerHolder: args.ownerHolder,
      maybeAccountId: Option.fromUndefinedOr(args.accountId),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const unregisterMachine = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    deviceId: v.string(),
    ownerHolder: v.string(),
    accountId: v.optional(v.string()),
    now: v.optional(v.number()),
  },
  returns: v.object({
    machine: machineResource,
    reassignedTaskIds: v.array(v.string()),
  }),
  handler: async (ctx, args) =>
    await unregisterMachineInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      deviceId: args.deviceId,
      ownerHolder: args.ownerHolder,
      maybeAccountId: Option.fromUndefinedOr(args.accountId),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const getMachine = query({
  args: { organization: v.string(), pool: v.string(), deviceId: v.string() },
  returns: machineLookupResult,
  handler: async (ctx, args) =>
    Option.match(await readMachine(ctx, args.organization, args.pool, args.deviceId), {
      onNone: () => ({ status: "missing" as const }),
      onSome: (machine) => ({ status: "found" as const, resource: toMachineWire(machine) }),
    }),
});

export const listMachines = query({
  args: {
    organization: v.string(),
    pool: v.string(),
    status: v.optional(machineStatus),
    limit: v.optional(v.number()),
  },
  returns: v.array(machineResource),
  handler: async (ctx, args) => {
    const boundedLimit = clampLimit(Option.fromUndefinedOr(args.limit), DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT);
    const maybeStatus = Option.fromUndefinedOr(args.status);
    const rows = Option.isNone(maybeStatus)
      ? await ctx.db
          .query("workpoolMachines")
          .withIndex("by_pool_status", (q) => q.eq("organization", args.organization).eq("pool", args.pool))
          .take(boundedLimit)
      : await ctx.db
          .query("workpoolMachines")
          .withIndex("by_pool_status", (q) => q.eq("organization", args.organization).eq("pool", args.pool).eq("status", maybeStatus.value))
          .take(boundedLimit);
    return rows.map(toMachineWire);
  },
});

export const updateMachineAdmin = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    deviceId: v.string(),
    status: v.optional(machineStatus),
    maxConcurrent: v.optional(v.number()),
    capabilities: v.optional(machineCapabilities),
    warmKeys: v.optional(v.array(v.string())),
    now: v.optional(v.number()),
  },
  returns: machineUpdateResult,
  handler: async (ctx, args) => {
    const maybeExisting = await readMachine(ctx, args.organization, args.pool, args.deviceId);
    if (Option.isNone(maybeExisting)) return { status: "missing" as const };
    const existing = maybeExisting.value;
    const now = Option.getOrElse(Option.fromUndefinedOr(args.now), () => Date.now());
    const nextStatus = Option.getOrElse(Option.fromUndefinedOr(args.status), () => existing.status);
    const nextMaxConcurrent = Option.getOrElse(Option.fromUndefinedOr(args.maxConcurrent), () => existing.maxConcurrent);
    if (!Number.isInteger(nextMaxConcurrent) || nextMaxConcurrent < 1) {
      throw new Error("maxConcurrent must be an integer greater than or equal to 1.");
    }
    const nextCapabilities = Option.getOrElse(Option.fromUndefinedOr(args.capabilities), () => existing.capabilities);
    const nextWarmKeys = Option.match(Option.fromUndefinedOr(args.warmKeys), {
      onNone: () => existing.warmKeys,
      onSome: normalizeWarmKeys,
    });
    const nextHasFreeSlot = computeHasFreeSlot(nextStatus, existing.activeCount, existing.assignedCount, nextMaxConcurrent);
    const patch = {
      status: nextStatus,
      maxConcurrent: nextMaxConcurrent,
      capabilities: nextCapabilities,
      warmKeys: nextWarmKeys,
      hasFreeSlot: nextHasFreeSlot,
    };
    await ctx.db.patch(existing._id, patch);
    if (Option.isSome(Option.fromUndefinedOr(args.warmKeys))) {
      await syncWorkpoolWarmKeys(ctx, args.organization, args.pool, args.deviceId, existing.warmKeys, nextWarmKeys, now);
    }
    if (nextHasFreeSlot) {
      await assignQueuedTasksToMachine(ctx, existing._id, now);
    }
    const fallback = { ...existing, ...patch };
    const latest = Option.getOrElse(Option.fromNullOr(await ctx.db.get(existing._id)), () => fallback);
    return { status: "ready" as const, resource: toMachineWire(latest) };
  },
});

export const removeMachineAdmin = mutation({
  args: { organization: v.string(), pool: v.string(), deviceId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => await removeMachineInDb(ctx, { ...args, maybeNow: Option.none() }),
});

// ---------------------------------------------------------------------------
// Task & reactive assignment operations
// ---------------------------------------------------------------------------

export const enqueueTask = mutation({
  args: {
    organization: v.string(),
    spec: taskSpec,
    now: v.optional(v.number()),
  },
  returns: v.object({
    task: taskResource,
  }),
  handler: async (ctx, args) =>
    await enqueueTaskInDb(ctx, {
      organization: args.organization,
      spec: args.spec,
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const watchTasks = query({
  args: {
    organization: v.string(),
    pool: v.string(),
    deviceId: v.string(),
    ownerHolder: v.string(),
    accountId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.array(taskResource),
  handler: async (ctx, args) =>
    await watchTasksInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      deviceId: args.deviceId,
      ownerHolder: args.ownerHolder,
      maybeAccountId: Option.fromUndefinedOr(args.accountId),
      maybeLimit: Option.fromUndefinedOr(args.limit),
    }),
});

export const claimTask = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    taskId: v.string(),
    deviceId: v.string(),
    ownerHolder: v.string(),
    accountId: v.optional(v.string()),
    leaseMs: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: v.union(v.object({ status: v.literal("claimed"), task: taskResource }), v.object({ status: v.literal("notAssigned"), reason: v.string() })),
  handler: async (ctx, args) =>
    await claimTaskInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      taskId: args.taskId,
      deviceId: args.deviceId,
      ownerHolder: args.ownerHolder,
      maybeAccountId: Option.fromUndefinedOr(args.accountId),
      maybeLeaseMs: Option.fromUndefinedOr(args.leaseMs),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const renewLease = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    taskId: v.string(),
    deviceId: v.string(),
    ownerHolder: v.string(),
    accountId: v.optional(v.string()),
    leaseMs: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: v.union(v.object({ status: v.literal("renewed"), task: taskResource }), v.object({ status: v.literal("lostLease"), reason: v.string() })),
  handler: async (ctx, args) =>
    await renewLeaseInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      taskId: args.taskId,
      deviceId: args.deviceId,
      ownerHolder: args.ownerHolder,
      maybeAccountId: Option.fromUndefinedOr(args.accountId),
      maybeLeaseMs: Option.fromUndefinedOr(args.leaseMs),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const completeTask = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    taskId: v.string(),
    deviceId: v.string(),
    ownerHolder: v.string(),
    accountId: v.optional(v.string()),
    outcome: taskOutcome,
    warmKeys: v.optional(v.array(v.string())),
    now: v.optional(v.number()),
  },
  returns: v.object({
    task: taskResource,
    nextAssignedTaskId: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) =>
    await completeTaskInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      taskId: args.taskId,
      deviceId: args.deviceId,
      ownerHolder: args.ownerHolder,
      maybeAccountId: Option.fromUndefinedOr(args.accountId),
      outcome: args.outcome,
      maybeWarmKeys: Option.fromUndefinedOr(args.warmKeys),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const failTask = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    taskId: v.string(),
    deviceId: v.string(),
    ownerHolder: v.string(),
    accountId: v.optional(v.string()),
    error: v.string(),
    retryable: v.optional(v.boolean()),
    spend: v.optional(v.record(v.string(), v.number())),
    now: v.optional(v.number()),
  },
  returns: v.object({
    status: v.union(v.literal("requeued"), v.literal("failed")),
    task: taskResource,
    nextAssignedTaskId: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) =>
    await failTaskInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      taskId: args.taskId,
      deviceId: args.deviceId,
      ownerHolder: args.ownerHolder,
      maybeAccountId: Option.fromUndefinedOr(args.accountId),
      error: args.error,
      maybeRetryable: Option.fromUndefinedOr(args.retryable),
      maybeSpend: Option.fromUndefinedOr(args.spend),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const cancelTask = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    taskId: v.string(),
    reason: v.optional(v.string()),
    now: v.optional(v.number()),
  },
  returns: v.object({
    task: taskResource,
    nextAssignedTaskId: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) =>
    await cancelTaskInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      taskId: args.taskId,
      maybeReason: Option.fromUndefinedOr(args.reason),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const getTask = query({
  args: { organization: v.string(), pool: v.string(), taskId: v.string() },
  returns: taskLookupResult,
  handler: async (ctx, args) =>
    Option.match(await readTask(ctx, args.organization, args.pool, args.taskId), {
      onNone: () => ({ status: "missing" as const }),
      onSome: (task) => ({ status: "found" as const, resource: toTaskWire(task) }),
    }),
});

export const listTasks = query({
  args: {
    organization: v.string(),
    pool: v.string(),
    status: v.optional(taskStatus),
    limit: v.optional(v.number()),
  },
  returns: v.array(taskResource),
  handler: async (ctx, args) => {
    const boundedLimit = clampLimit(Option.fromUndefinedOr(args.limit), DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT);
    const maybeStatus = Option.fromUndefinedOr(args.status);
    const rows = Option.isNone(maybeStatus)
      ? await ctx.db
          .query("workpoolTasks")
          .withIndex("by_pool_status_created", (q) => q.eq("organization", args.organization).eq("pool", args.pool))
          .take(boundedLimit)
      : await ctx.db
          .query("workpoolTasks")
          .withIndex("by_pool_status_created", (q) => q.eq("organization", args.organization).eq("pool", args.pool).eq("status", maybeStatus.value))
          .take(boundedLimit);
    return rows.map(toTaskWire);
  },
});

export const updateTaskAdmin = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    taskId: v.string(),
    priority: v.optional(v.number()),
    requirements: v.optional(taskRequirements),
    now: v.optional(v.number()),
  },
  returns: taskUpdateResult,
  handler: async (ctx, args) => {
    const maybeTask = await readTask(ctx, args.organization, args.pool, args.taskId);
    if (Option.isNone(maybeTask)) return { status: "missing" as const };
    const existing = maybeTask.value;
    const now = Option.getOrElse(Option.fromUndefinedOr(args.now), () => Date.now());
    const patch = {
      priority: Option.getOrElse(Option.fromUndefinedOr(args.priority), () => existing.priority),
      requirements: Option.getOrElse(Option.fromUndefinedOr(args.requirements), () => existing.requirements),
      updatedAt: now,
    };
    await ctx.db.patch(existing._id, patch);
    return { status: "ready" as const, resource: toTaskWire({ ...existing, ...patch }) };
  },
});

export const removeTaskAdmin = mutation({
  args: { organization: v.string(), pool: v.string(), taskId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const maybeTask = await readTask(ctx, args.organization, args.pool, args.taskId);
    if (Option.isNone(maybeTask)) return false;
    await ctx.db.delete(maybeTask.value._id);
    return true;
  },
});

export const reassignExpired = mutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    limit: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: v.object({
    expiredClaims: v.number(),
    expiredLeases: v.number(),
    markedOffline: v.number(),
    reassigned: v.number(),
  }),
  handler: async (ctx, args) =>
    await reassignExpiredInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      maybeLimit: Option.fromUndefinedOr(args.limit),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});

export const reassignExpiredInternal = internalMutation({
  args: {
    organization: v.string(),
    pool: v.string(),
    limit: v.optional(v.number()),
    now: v.optional(v.number()),
  },
  returns: v.object({
    expiredClaims: v.number(),
    expiredLeases: v.number(),
    markedOffline: v.number(),
    reassigned: v.number(),
  }),
  handler: async (ctx, args) =>
    await reassignExpiredInDb(ctx, {
      organization: args.organization,
      pool: args.pool,
      maybeLimit: Option.fromUndefinedOr(args.limit),
      maybeNow: Option.fromUndefinedOr(args.now),
    }),
});
