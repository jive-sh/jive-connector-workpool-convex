# jive-connector-workpool-convex

The default Convex-native connector for [`jive-resource-provider-workpool`](../jive-resource-provider-workpool). It runs directly inside an organization's own Convex deployment as a Convex component (`workpoolConvex`), coordinating local laptops and cloud machines without external credentials, 5-second polling loops, or shared-row write contention.

## How It Works

1. **Per-device registration and slow heartbeats:** Each worker calls `workpool.machine.register` on startup (or whenever its capabilities, capacity, or bounded `warmKeys` change) and sends a slow `workpool.machine.heartbeat` every 60–90 seconds. Each device owns one isolated row in `workpoolMachines` keyed by `(organization, pool, deviceId)`, so concurrent workers never contend on a shared row.
2. **Engine-driven ACID assignment with O(1) soft affinity:** When a workflow calls `workpool.task.enqueue` carrying an optional `affinityKey` (validated against `[A-Za-z0-9._:/#-]{1,128}`, such as `<repo>#<branch>` from a workflow's `affinityBranch`), the component reads up to 8 recently warmed machines via `workpoolWarmKeys.by_pool_key_warmed` and fetches their isolated `workpoolMachines` rows via O(1) `by_pool_device.unique()`. If any warm machine is online, unexpired, has a free slot, and satisfies hard `capabilities`, it dispatches there immediately; otherwise it falls straight through to the `by_pool_dispatch.take(16)` cold pool. Workers update `warmKeys` lazily on `register`, `heartbeat`, or `task.complete` — `workpoolWarmKeys` writes 0 rows whenever membership is unchanged. When a machine frees a slot, `assignQueuedTasksToMachine` prefers matching warm tasks while enforcing `AFFINITY_STARVATION_GUARD_MS` (60 s) so cold queued tasks never starve.
3. **Native reactive O(1) per-device watching:** `workpool.task.watch` compiles directly as a Convex `query` (`watchable: true`) through `jive-abstract-connector@0.35.0`. Each worker subscribes to `workpool.task.watch` for its own `deviceId`; the query checks organization ownership, reach, enabled resources, and device ownership and reads strictly `.withIndex("by_assigned_device_status", ...).take(limit)` — zero table scans and zero idle polling mutations.
4. **Automatic claim-timeout and lease failover:** `workpool.task.reassignExpired` sweeps expired online machines (`by_expires_at`), expired unacknowledged assignments (`by_claim_deadline`), and expired active leases (`by_lease_deadline`) in bounded batches, clamps stale machine counts to `>= 0`, marks timed-out machines `offline`, and immediately reassigns tasks to healthy peers.

## Tables and Strictly O(1) Indexes

Every database query in [`src/component/workpool.ts`](./src/component/workpool.ts) constrains a composite index prefix and terminates in `.unique()`, `.first()`, or `.take(N)` (verified with `jive-backend-convex lint-scans`, 0 violations):

| Table | Index | Fields | Purpose |
| --- | --- | --- | --- |
| `workpoolPools` | `by_org_pool` | `["organization", "pool"]` | O(1) pool config lookup |
| `workpoolPools` | `by_org` | `["organization"]` | Bounded org pool listing |
| `workpoolMachines` | `by_pool_device` | `["organization", "pool", "deviceId"]` | O(1) per-device register, heartbeat, drain, unregister, ownership check |
| `workpoolMachines` | `by_pool_status` | `["organization", "pool", "status", "lastHeartbeatAt"]` | Bounded fleet roster listing |
| `workpoolMachines` | `by_pool_dispatch` | `["organization", "pool", "status", "hasFreeSlot", "lastAssignedAt"]` | O(1) `.take(16)` cold-pool dispatch fallback |
| `workpoolMachines` | `by_expires_at` | `["organization", "pool", "status", "expiresAt"]` | Bounded sweep of expired online machines |
| `workpoolWarmKeys` | `by_pool_key_warmed` | `["organization", "pool", "affinityKey", "warmedAt"]` | O(1) `.order("desc").take(8)` warm-machine affinity lookup (zero fan-out writes on steady-state dispatch/heartbeats) |
| `workpoolWarmKeys` | `by_pool_device` | `["organization", "pool", "deviceId"]` | O(1) bounded diff/cleanup when a machine's `warmKeys` changes or the machine is removed |
| `workpoolTasks` | `by_pool_task` | `["organization", "pool", "taskId"]` | O(1) task lookup for claim, renewLease, complete, fail, cancel |
| `workpoolTasks` | `by_pool_status_created` | `["organization", "pool", "status", "createdAt"]` | FIFO queued task dispatch and bounded task listing |
| `workpoolTasks` | `by_assigned_device_status` | `["organization", "pool", "assignedDeviceId", "status", "assignedAt"]` | O(1) reactive `workpool.task.watch` per-device live query |
| `workpoolTasks` | `by_claim_deadline` | `["organization", "pool", "status", "claimDeadlineAt"]` | Bounded sweep of expired unacknowledged assignments |
| `workpoolTasks` | `by_lease_deadline` | `["organization", "pool", "status", "leaseDeadlineAt"]` | Bounded sweep of expired active worker leases |

## Security and Device Ownership

- Every pool, machine, and task endpoint exported via `defineConnector` (`src/component/pools.ts`, `machines.ts`, `tasks.ts`) enforces organization ownership, pool reach, and enabled resource types before running (caller authorization is enforced by the trusted organization server).
- Every call about one machine or its tasks carries the `owner` the organization's code gives (`jive-resource-provider-workpool` 0.4.0): `machine.create` in its spec, `register`, `heartbeat`, `drain`, `unregister`, `watch`, `claim`, `renewLease`, `complete` and `fail`. The first `create` or `register` of a device ID stores that owner as the machine's `ownerHolder`, and each task assigned to the machine copies it as `assignedOwnerHolder`. Every later call must give the same `owner`, `accountId` and `deviceId`. Otherwise it is refused before anything is written, with one answer for another owner's row and for a missing one: "This owner has no machine with that ID in this pool." or "This owner's machine has no task with that ID in this pool." `claim` and `renewLease` answer `notAssigned` or `lostLease` only to the task's own machine.
- A machine or task stored by 0.3.0 or earlier has the organization's name as its owner, which no caller's `owner` matches, so every call about it is refused like another owner's. The pool's administrator frees the device ID with `machine.remove`. Adopting such a row for the first owner that calls would let any worker of the organization take another's machine. No live deployment has stored one.
- `machine.remove` puts every task assigned to the machine or running on it back in the queue and hands each to another machine, so no task stays with a device ID that anyone may register next. It removes a machine holding at most 64 tasks in each of those two states, the most one removal reads; a busier machine is set offline first and removed once it holds fewer. `watch` answers only the tasks assigned under the caller's own `owner` and `accountId`.
- Every read the worker operations make goes through an index: their database type (`DbQueryCtx`, `DbMutationCtx` in `src/component/workpool.ts`) offers `query` only with `withIndex`, so a table scan does not compile.

## Org-Local Execution (`auth: "none"`)

This connector declares `auth: "none"` (`LocalConnectorSystem`) and `signIn: { _tag: "None" }` on `jive-abstract-connector@0.35.0`, requiring zero external credentials and zero `CONNECTION_KEY` configuration. All 11 custom write operations (`register`, `heartbeat`, `drain`, `unregister`, `enqueue`, `claim`, `renewLease`, `complete`, `fail`, `cancel`, `reassignExpired`) compile directly as native Convex `mutation`s executing inside the same transaction as the connector's connection and reach checks, and `workpool.task.watch` compiles directly as a native watchable Convex `query`.

## CLI Usage

```sh
# Register a machine into a pool
jive org chaine on workpool.machine register \
  --id skill-refinement \
  --device-id macbook-pro-1 \
  --host-kind local \
  --max-concurrent 2 \
  --capabilities '{"workflows":["skill-refinement@1.0.0"],"models":[],"tools":["bun"],"labels":{}}'

# Watch tasks assigned to this device
jive org chaine on workpool.task watch \
  --id skill-refinement \
  --device-id macbook-pro-1
```

## Developing

```sh
bun install
bun run codegen
bun test
bun run jive:cicd:build:plan
bun run jive:cicd:build
bun run jive:cicd:audit
bun run jive:cicd:deploy:plan
```
