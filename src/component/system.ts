import { Effect, Option, Record } from "effect";
import type { LocalConnectorSystem, SystemFailure } from "jive-abstract-connector";
import { workpool } from "jive-resource-provider-workpool";
import { workpoolConvexIdentity } from "../identity";
import { api } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import {
  cancelTaskInDb,
  claimTaskInDb,
  completeTaskInDb,
  drainMachineInDb,
  enqueueTaskInDb,
  failTaskInDb,
  heartbeatMachineInDb,
  reassignExpiredInDb,
  registerMachineInDb,
  renewLeaseInDb,
  unregisterMachineInDb,
  watchTasksInDb,
} from "./workpool";

const systemFailure = (message: string): SystemFailure => ({
  _tag: "SystemFailure",
  message,
  maybeCode: Option.none(),
});

const runConvex = <T>(thunk: () => Promise<T>): Effect.Effect<T, SystemFailure> =>
  Effect.tryPromise({
    try: thunk,
    catch: (error) => systemFailure(error instanceof Error ? error.message : String(error)),
  });

const part = (parts: Readonly<Record<string, string>>, name: string): string =>
  Option.getOrThrowWith(Record.get(parts, name), () => new Error(`Missing parsed ID part "${name}".`));

const opt = <Key extends string, Value>(key: Key, maybeValue: Option.Option<Value>): Readonly<Record<string, Value>> =>
  Option.match(maybeValue, {
    onNone: () => ({}),
    onSome: (value) => ({ [key]: value }),
  });

/**
 * Default Convex-native org-local (`auth: "none"`) workpool connector system.
 *
 * Every custom write operation executes directly inside its Convex `mutation` transaction alongside the connector's
 * organization, reach, and enabled-resource checks, and `task.watch` executes directly as a reactive O(1) indexed
 * Convex `query` (`watchable: true`), requiring zero external credentials or `CONNECTION_KEY`.
 */
export const workpoolConvexSystem: LocalConnectorSystem<readonly [typeof workpool], DataModel> = {
  auth: "none",
  system: workpoolConvexIdentity.system,
  resources: {
    pool: {
      create: ({ ctx, organization, spec }) =>
        Effect.map(
          runConvex(() =>
            ctx.runMutation(api.workpool.createPool, {
              organization,
              pool: spec.pool,
              ...opt("heartbeatTtlMs", Option.fromUndefinedOr(spec.heartbeatTtlMs)),
              ...opt("claimTimeoutMs", Option.fromUndefinedOr(spec.claimTimeoutMs)),
              ...opt("defaultLeaseMs", Option.fromUndefinedOr(spec.defaultLeaseMs)),
            }),
          ),
          (resource) => ({ status: "ready" as const, resource }),
        ),
      get: ({ ctx, organization, parts }) => runConvex(() => ctx.runQuery(api.workpool.getPool, { organization, pool: part(parts, "pool") })),
      list: ({ ctx, organization }) => runConvex(() => ctx.runQuery(api.workpool.listPools, { organization })),
      update: ({ ctx, organization, parts, changes }) =>
        runConvex(() =>
          ctx.runMutation(api.workpool.updatePool, {
            organization,
            pool: part(parts, "pool"),
            ...opt("heartbeatTtlMs", Option.fromUndefinedOr(changes.heartbeatTtlMs)),
            ...opt("claimTimeoutMs", Option.fromUndefinedOr(changes.claimTimeoutMs)),
            ...opt("defaultLeaseMs", Option.fromUndefinedOr(changes.defaultLeaseMs)),
          }),
        ),
      remove: ({ ctx, organization, parts }) =>
        Effect.map(
          runConvex(() => ctx.runMutation(api.workpool.removePool, { organization, pool: part(parts, "pool") })),
          (removed) => (removed ? { status: "removed" as const } : { status: "missing" as const }),
        ),
    },
    machine: {
      create: ({ ctx, organization, spec }) =>
        Effect.map(
          runConvex(() =>
            ctx.runMutation(api.workpool.registerMachine, {
              organization,
              pool: spec.pool,
              deviceId: spec.deviceId,
              ownerHolder: organization,
              ...opt("accountId", Option.fromUndefinedOr(spec.accountId)),
              hostKind: spec.hostKind,
              maxConcurrent: spec.maxConcurrent,
              capabilities: spec.capabilities,
              ...opt("warmKeys", Option.fromUndefinedOr(spec.warmKeys)),
            }),
          ),
          ({ machine }) => ({ status: "ready" as const, resource: machine }),
        ),
      get: ({ ctx, organization, parts }) =>
        runConvex(() =>
          ctx.runQuery(api.workpool.getMachine, {
            organization,
            pool: part(parts, "pool"),
            deviceId: part(parts, "deviceId"),
          }),
        ),
      list: ({ ctx, organization, parent }) =>
        runConvex(() =>
          ctx.runQuery(api.workpool.listMachines, {
            organization,
            pool: parent.pool,
            ...opt("status", Option.fromUndefinedOr(parent.status)),
            ...opt("limit", Option.fromUndefinedOr(parent.limit)),
          }),
        ),
      update: ({ ctx, organization, parts, changes }) =>
        runConvex(() =>
          ctx.runMutation(api.workpool.updateMachineAdmin, {
            organization,
            pool: part(parts, "pool"),
            deviceId: part(parts, "deviceId"),
            ...opt("status", Option.fromUndefinedOr(changes.status)),
            ...opt("maxConcurrent", Option.fromUndefinedOr(changes.maxConcurrent)),
            ...opt("capabilities", Option.fromUndefinedOr(changes.capabilities)),
            ...opt("warmKeys", Option.fromUndefinedOr(changes.warmKeys)),
          }),
        ),
      remove: ({ ctx, organization, parts }) =>
        Effect.map(
          runConvex(() =>
            ctx.runMutation(api.workpool.removeMachineAdmin, {
              organization,
              pool: part(parts, "pool"),
              deviceId: part(parts, "deviceId"),
            }),
          ),
          (removed) => (removed ? { status: "removed" as const } : { status: "missing" as const }),
        ),
      register: (input) =>
        Effect.map(
          runConvex(() =>
            registerMachineInDb(input.ctx, {
              organization: input.organization,
              pool: part(input.parts, "pool"),
              deviceId: input.deviceId,
              ownerHolder: input.organization,
              maybeAccountId: Option.fromUndefinedOr(input.accountId),
              hostKind: input.hostKind,
              maxConcurrent: input.maxConcurrent,
              capabilities: input.capabilities,
              maybeWarmKeys: Option.fromUndefinedOr(input.warmKeys),
              maybeNow: Option.none(),
            }),
          ),
          (result) => ({ status: "registered" as const, ...result }),
        ),
      heartbeat: (input) =>
        Effect.map(
          runConvex(() =>
            heartbeatMachineInDb(input.ctx, {
              organization: input.organization,
              pool: part(input.parts, "pool"),
              deviceId: part(input.parts, "deviceId"),
              ownerHolder: input.organization,
              maybeAccountId: Option.fromUndefinedOr(input.accountId),
              maybeHostKind: Option.fromUndefinedOr(input.hostKind),
              maybeMaxConcurrent: Option.fromUndefinedOr(input.maxConcurrent),
              maybeCapabilities: Option.fromUndefinedOr(input.capabilities),
              maybeWarmKeys: Option.fromUndefinedOr(input.warmKeys),
              maybeStatus: Option.fromUndefinedOr(input.status),
              maybeNow: Option.none(),
            }),
          ),
          (result) => ({ status: "ok" as const, ...result }),
        ),
      drain: (input) =>
        Effect.map(
          runConvex(() =>
            drainMachineInDb(input.ctx, {
              organization: input.organization,
              pool: part(input.parts, "pool"),
              deviceId: part(input.parts, "deviceId"),
              ownerHolder: input.organization,
              maybeAccountId: Option.fromUndefinedOr(input.accountId),
              maybeNow: Option.none(),
            }),
          ),
          (machine) => ({ status: "draining" as const, machine }),
        ),
      unregister: (input) =>
        Effect.map(
          runConvex(() =>
            unregisterMachineInDb(input.ctx, {
              organization: input.organization,
              pool: part(input.parts, "pool"),
              deviceId: part(input.parts, "deviceId"),
              ownerHolder: input.organization,
              maybeAccountId: Option.fromUndefinedOr(input.accountId),
              maybeNow: Option.none(),
            }),
          ),
          (result) => ({ status: "offline" as const, ...result }),
        ),
    },
    task: {
      create: ({ ctx, organization, spec }) =>
        Effect.map(
          runConvex(() => ctx.runMutation(api.workpool.enqueueTask, { organization, spec })),
          ({ task }) => ({ status: "ready" as const, resource: task }),
        ),
      get: ({ ctx, organization, parts }) =>
        runConvex(() =>
          ctx.runQuery(api.workpool.getTask, {
            organization,
            pool: part(parts, "pool"),
            taskId: part(parts, "taskId"),
          }),
        ),
      list: ({ ctx, organization, parent }) =>
        runConvex(() =>
          ctx.runQuery(api.workpool.listTasks, {
            organization,
            pool: parent.pool,
            ...opt("status", Option.fromUndefinedOr(parent.status)),
            ...opt("limit", Option.fromUndefinedOr(parent.limit)),
          }),
        ),
      update: ({ ctx, organization, parts, changes }) =>
        runConvex(() =>
          ctx.runMutation(api.workpool.updateTaskAdmin, {
            organization,
            pool: part(parts, "pool"),
            taskId: part(parts, "taskId"),
            ...opt("priority", Option.fromUndefinedOr(changes.priority)),
            ...opt("requirements", Option.fromUndefinedOr(changes.requirements)),
          }),
        ),
      remove: ({ ctx, organization, parts }) =>
        Effect.map(
          runConvex(() =>
            ctx.runMutation(api.workpool.removeTaskAdmin, {
              organization,
              pool: part(parts, "pool"),
              taskId: part(parts, "taskId"),
            }),
          ),
          (removed) => (removed ? { status: "removed" as const } : { status: "missing" as const }),
        ),
      enqueue: ({ ctx, organization, parts, spec }) =>
        Effect.map(
          runConvex(() =>
            enqueueTaskInDb(ctx, {
              organization,
              spec: { ...spec, pool: part(parts, "pool") },
              maybeNow: Option.none(),
            }),
          ),
          (result) => ({ status: "enqueued" as const, ...result }),
        ),
      watch: (input) =>
        Effect.map(
          runConvex(() =>
            watchTasksInDb(input.ctx, {
              organization: input.organization,
              pool: part(input.parts, "pool"),
              deviceId: input.deviceId,
              ownerHolder: input.organization,
              maybeAccountId: Option.fromUndefinedOr(input.accountId),
              maybeLimit: Option.fromUndefinedOr(input.limit),
            }),
          ),
          (tasks) => ({ status: "assigned" as const, tasks }),
        ),
      claim: (input) =>
        runConvex(() =>
          claimTaskInDb(input.ctx, {
            organization: input.organization,
            pool: part(input.parts, "pool"),
            taskId: part(input.parts, "taskId"),
            deviceId: input.deviceId,
            ownerHolder: input.organization,
            maybeAccountId: Option.fromUndefinedOr(input.accountId),
            maybeLeaseMs: Option.fromUndefinedOr(input.leaseMs),
            maybeNow: Option.none(),
          }),
        ),
      renewLease: (input) =>
        runConvex(() =>
          renewLeaseInDb(input.ctx, {
            organization: input.organization,
            pool: part(input.parts, "pool"),
            taskId: part(input.parts, "taskId"),
            deviceId: input.deviceId,
            ownerHolder: input.organization,
            maybeAccountId: Option.fromUndefinedOr(input.accountId),
            maybeLeaseMs: Option.fromUndefinedOr(input.leaseMs),
            maybeNow: Option.none(),
          }),
        ),
      complete: (input) =>
        Effect.map(
          runConvex(() =>
            completeTaskInDb(input.ctx, {
              organization: input.organization,
              pool: part(input.parts, "pool"),
              taskId: part(input.parts, "taskId"),
              deviceId: input.deviceId,
              ownerHolder: input.organization,
              maybeAccountId: Option.fromUndefinedOr(input.accountId),
              outcome: input.outcome,
              maybeWarmKeys: Option.fromUndefinedOr(input.warmKeys),
              maybeNow: Option.none(),
            }),
          ),
          (result) => ({ status: "completed" as const, ...result }),
        ),
      fail: (input) =>
        runConvex(() =>
          failTaskInDb(input.ctx, {
            organization: input.organization,
            pool: part(input.parts, "pool"),
            taskId: part(input.parts, "taskId"),
            deviceId: input.deviceId,
            ownerHolder: input.organization,
            maybeAccountId: Option.fromUndefinedOr(input.accountId),
            error: input.error,
            maybeRetryable: Option.fromUndefinedOr(input.retryable),
            maybeSpend: Option.fromUndefinedOr(input.spend),
            maybeNow: Option.none(),
          }),
        ),
      cancel: (input) =>
        Effect.map(
          runConvex(() =>
            cancelTaskInDb(input.ctx, {
              organization: input.organization,
              pool: part(input.parts, "pool"),
              taskId: part(input.parts, "taskId"),
              maybeReason: Option.fromUndefinedOr(input.reason),
              maybeNow: Option.none(),
            }),
          ),
          (result) => ({ status: "cancelled" as const, ...result }),
        ),
      reassignExpired: (input) =>
        runConvex(() =>
          reassignExpiredInDb(input.ctx, {
            organization: input.organization,
            pool: part(input.parts, "pool"),
            maybeLimit: Option.fromUndefinedOr(input.limit),
            maybeNow: Option.fromUndefinedOr(input.now),
          }),
        ),
    },
  },
};
