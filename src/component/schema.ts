import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { connectionTables } from "jive-abstract-connector";
import { hostKind, machineCapabilities, machineStatus, taskOutcome, taskRequirements, taskStatus } from "jive-resource-provider-workpool";

/**
 * Convex tables for the default Convex-native workpool connector.
 *
 * Every hot-path query constrains a composite index prefix and terminates in `.unique()`, `.first()`, or `.take(N)`
 * so concurrent per-device heartbeats generate zero shared-row OCC retries and zero table scans.
 */
export default defineSchema({
  ...connectionTables,

  /** Logical workpools configured by an organization. */
  workpoolPools: defineTable({
    organization: v.string(),
    pool: v.string(),
    heartbeatTtlMs: v.number(),
    claimTimeoutMs: v.number(),
    defaultLeaseMs: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_org_pool", ["organization", "pool"])
    .index("by_org", ["organization"]),

  /** Isolated per-device availability rows keyed by (organization, pool, deviceId) to eliminate OCC contention. */
  workpoolMachines: defineTable({
    organization: v.string(),
    pool: v.string(),
    deviceId: v.string(),
    accountId: v.union(v.string(), v.null()),
    ownerHolder: v.string(),
    hostKind,
    status: machineStatus,
    hasFreeSlot: v.boolean(),
    maxConcurrent: v.number(),
    activeCount: v.number(),
    assignedCount: v.number(),
    capabilities: machineCapabilities,
    warmKeys: v.array(v.string()),
    lastHeartbeatAt: v.number(),
    expiresAt: v.number(),
    lastAssignedAt: v.number(),
  })
    .index("by_pool_device", ["organization", "pool", "deviceId"])
    .index("by_pool_status", ["organization", "pool", "status", "lastHeartbeatAt"])
    .index("by_pool_dispatch", ["organization", "pool", "status", "hasFreeSlot", "lastAssignedAt"])
    .index("by_expires_at", ["organization", "pool", "status", "expiresAt"]),

  /** Queued, assigned, running, and terminal tasks with O(1) per-device reactive watch and deadline indexes. */
  workpoolTasks: defineTable({
    organization: v.string(),
    pool: v.string(),
    taskId: v.string(),
    workflow: v.string(),
    step: v.string(),
    flowId: v.string(),
    payload: v.union(v.string(), v.null()),
    requirements: taskRequirements,
    affinityKey: v.union(v.string(), v.null()),
    status: taskStatus,
    priority: v.number(),
    attempt: v.number(),
    maxAttempts: v.number(),
    claimTimeoutMs: v.number(),
    leaseMs: v.number(),
    assignedDeviceId: v.union(v.string(), v.null()),
    assignedAccountId: v.union(v.string(), v.null()),
    assignedOwnerHolder: v.union(v.string(), v.null()),
    assignedAt: v.union(v.number(), v.null()),
    claimDeadlineAt: v.union(v.number(), v.null()),
    claimedAt: v.union(v.number(), v.null()),
    leaseDeadlineAt: v.union(v.number(), v.null()),
    completedAt: v.union(v.number(), v.null()),
    outcome: v.union(taskOutcome, v.null()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_pool_task", ["organization", "pool", "taskId"])
    .index("by_pool_status_created", ["organization", "pool", "status", "createdAt"])
    .index("by_assigned_device_status", ["organization", "pool", "assignedDeviceId", "status", "assignedAt"])
    .index("by_claim_deadline", ["organization", "pool", "status", "claimDeadlineAt"])
    .index("by_lease_deadline", ["organization", "pool", "status", "leaseDeadlineAt"]),

  /** Zero-fan-out O(1) warm-key index table updated only when a machine's warmKeys membership changes. */
  workpoolWarmKeys: defineTable({
    organization: v.string(),
    pool: v.string(),
    affinityKey: v.string(),
    deviceId: v.string(),
    warmedAt: v.number(),
  })
    .index("by_pool_key_warmed", ["organization", "pool", "affinityKey", "warmedAt"])
    .index("by_pool_device", ["organization", "pool", "deviceId"]),
});
