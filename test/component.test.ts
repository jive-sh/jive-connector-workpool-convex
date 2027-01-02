import { describe, expect, expectTypeOf, test } from "bun:test";
import { makeFunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import { Option, Record, Schema } from "effect";
import { AFFINITY_STARVATION_GUARD_MS, MAX_WARM_KEYS } from "jive-resource-provider-workpool";
import { api } from "../src/component/_generated/api";
import * as machinesModule from "../src/component/machines";
import * as poolsModule from "../src/component/pools";
import schema from "../src/component/schema";
import * as tasksModule from "../src/component/tasks";
import {
  claimTaskInDb,
  completeTaskInDb,
  drainMachineInDb,
  failTaskInDb,
  heartbeatMachineInDb,
  MACHINE_HOLDS_TOO_MANY,
  MACHINE_NOT_OWNED,
  registerMachineInDb,
  renewLeaseInDb,
  TASK_NOT_OWNED,
  unregisterMachineInDb,
  watchTasksInDb,
  type DbMutationCtx,
  type DbQueryCtx,
} from "../src/component/workpool";
import { workpoolConvexIdentity } from "../src/identity";

const callMutation = (t: ReturnType<typeof makeTest>, name: string, args: Record<string, unknown>) =>
  t.mutation(makeFunctionReference<"mutation", Record<string, unknown>, unknown>(name), args);

const callQuery = (t: ReturnType<typeof makeTest>, name: string, args: Record<string, unknown>) =>
  t.query(makeFunctionReference<"query", Record<string, unknown>, unknown>(name), args);

const StatusSchema = Schema.Struct({ status: Schema.String });
const RegisteredSchema = Schema.Struct({
  status: Schema.Literal("registered"),
  machine: Schema.Struct({ warmKeys: Schema.Array(Schema.String) }),
});
const WatchedSchema = Schema.Struct({
  status: Schema.Literal("assigned"),
  tasks: Schema.Array(Schema.Struct({ taskId: Schema.String })),
});

const modules = {
  "/convex/_generated/api.js": () => import("../src/component/_generated/api"),
  "/convex/_generated/server.js": () => import("../src/component/_generated/server"),
  "/convex/connection.ts": () => import("../src/component/connection"),
  "/convex/connector.ts": () => import("../src/component/connector"),
  "/convex/machines.ts": () => import("../src/component/machines"),
  "/convex/pools.ts": () => import("../src/component/pools"),
  "/convex/tasks.ts": () => import("../src/component/tasks"),
  "/convex/workpool.ts": () => import("../src/component/workpool"),
};

const makeTest = () => convexTest(schema, modules);

const baseCapabilities = {
  workflows: ["skill-refinement@1.0.0"],
  models: [{ provider: "google", model: "gemini-4-neon" }],
  tools: ["bun", "git"],
  labels: { arch: "arm64" },
};

const gpuCapabilities = {
  workflows: ["skill-refinement@1.0.0", "vision@1.0.0"],
  models: [{ provider: "anthropic", model: "claude-opus-4-6" }],
  tools: ["bun", "cuda"],
  labels: { arch: "x86_64", gpu: "true" },
};

describe("workpool Convex component engine", () => {
  test("multi-device isolation and slow heartbeat renewal update only each device's own row", async () => {
    const t = makeTest();
    const t0 = 1_000_000;

    await t.mutation(api.workpool.createPool, {
      organization: "chaine",
      pool: "skill-refinement",
      heartbeatTtlMs: 180_000,
      claimTimeoutMs: 20_000,
      defaultLeaseMs: 120_000,
      now: t0,
    });

    const laptop = await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "skill-refinement",
      deviceId: "macbook-pro-1",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
      hostKind: "local",
      maxConcurrent: 2,
      capabilities: baseCapabilities,
      now: t0,
    });
    const pod = await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "skill-refinement",
      deviceId: "k8s-pod-1",
      ownerHolder: "pool:skill-refinement:pod-1",
      hostKind: "kubernetes",
      maxConcurrent: 4,
      capabilities: gpuCapabilities,
      now: t0 + 1_000,
    });

    expect(laptop.machine.lastHeartbeatAt).toBe(t0);
    expect(laptop.machine.expiresAt).toBe(t0 + 180_000);
    expect(pod.machine.lastHeartbeatAt).toBe(t0 + 1_000);
    expect(pod.machine.expiresAt).toBe(t0 + 181_000);

    // Slow heartbeat after 60s straightforwardly renews only the calling device's timestamps.
    const t1 = t0 + 60_000;
    const beat = await t.mutation(api.workpool.heartbeatMachine, {
      organization: "chaine",
      pool: "skill-refinement",
      deviceId: "macbook-pro-1",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
      now: t1,
    });

    expect(beat.machine.lastHeartbeatAt).toBe(t1);
    expect(beat.machine.expiresAt).toBe(t1 + 180_000);

    // Pod's isolated row was untouched by laptop's heartbeat.
    const podAfter = await t.query(api.workpool.getMachine, {
      organization: "chaine",
      pool: "skill-refinement",
      deviceId: "k8s-pod-1",
    });
    expect(podAfter.status).toBe("found");
    if (podAfter.status === "found") {
      expect(podAfter.resource.lastHeartbeatAt).toBe(t0 + 1_000);
      expect(podAfter.resource.expiresAt).toBe(t0 + 181_000);
    }
  });

  test("reactive assignment on enqueue, watch, claim, renewLease, and immediate next dispatch on complete", async () => {
    const t = makeTest();
    const t0 = 2_000_000;

    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "skill-refinement",
      deviceId: "macbook-pro-1",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
      hostKind: "local",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      now: t0,
    });

    // Enqueue 2 tasks for a 1-slot device: task-1 assigns immediately, task-2 stays queued.
    const first = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "skill-refinement",
        taskId: "task-1",
        workflow: "skill-refinement",
        step: "draft",
        flowId: "flow-1",
        payload: JSON.stringify({ slug: "a" }),
        requirements: { workflow: "skill-refinement@1.0.0", tools: ["bun"] },
      },
      now: t0 + 100,
    });
    const second = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "skill-refinement",
        taskId: "task-2",
        workflow: "skill-refinement",
        step: "draft",
        flowId: "flow-2",
        payload: JSON.stringify({ slug: "b" }),
        requirements: { workflow: "skill-refinement@1.0.0", tools: ["bun"] },
      },
      now: t0 + 200,
    });

    expect(first.task.status).toBe("assigned");
    expect(Option.fromNullOr(first.task.assignedDeviceId)).toEqual(Option.some("macbook-pro-1"));
    expect(Option.fromNullOr(first.task.claimDeadlineAt)).toEqual(Option.some(t0 + 100 + 20_000));
    expect(second.task.status).toBe("queued");
    expect(Option.fromNullOr(second.task.assignedDeviceId)).toEqual(Option.none());

    // O(1) indexed watch query returns strictly task-1 for macbook-pro-1.
    const watched = await t.query(api.workpool.watchTasks, {
      organization: "chaine",
      pool: "skill-refinement",
      deviceId: "macbook-pro-1",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
    });
    expect(watched.map((item) => item.taskId)).toEqual(["task-1"]);

    // Claim task-1 -> status running, watch list becomes empty.
    const claimed = await t.mutation(api.workpool.claimTask, {
      organization: "chaine",
      pool: "skill-refinement",
      taskId: "task-1",
      deviceId: "macbook-pro-1",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
      leaseMs: 60_000,
      now: t0 + 500,
    });
    expect(claimed.status).toBe("claimed");
    if (claimed.status === "claimed") {
      expect(claimed.task.status).toBe("running");
      expect(Option.fromNullOr(claimed.task.leaseDeadlineAt)).toEqual(Option.some(t0 + 60_500));
    }

    const watchedWhileRunning = await t.query(api.workpool.watchTasks, {
      organization: "chaine",
      pool: "skill-refinement",
      deviceId: "macbook-pro-1",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
    });
    expect(watchedWhileRunning).toEqual([]);

    // Renew active step lease before expiry.
    const renewed = await t.mutation(api.workpool.renewLease, {
      organization: "chaine",
      pool: "skill-refinement",
      taskId: "task-1",
      deviceId: "macbook-pro-1",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
      leaseMs: 90_000,
      now: t0 + 30_000,
    });
    expect(renewed.status).toBe("renewed");
    if (renewed.status === "renewed") {
      expect(Option.fromNullOr(renewed.task.leaseDeadlineAt)).toEqual(Option.some(t0 + 120_000));
    }

    // Completing task-1 immediately assigns queued task-2 to the freed device in the same transaction.
    const completed = await t.mutation(api.workpool.completeTask, {
      organization: "chaine",
      pool: "skill-refinement",
      taskId: "task-1",
      deviceId: "macbook-pro-1",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
      outcome: { endState: "done", output: JSON.stringify({ ok: true }) },
      now: t0 + 40_000,
    });
    expect(completed.task.status).toBe("completed");
    expect(Option.fromNullOr(completed.nextAssignedTaskId)).toEqual(Option.some("task-2"));

    const watchedNext = await t.query(api.workpool.watchTasks, {
      organization: "chaine",
      pool: "skill-refinement",
      deviceId: "macbook-pro-1",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
    });
    expect(watchedNext.map((item) => item.taskId)).toEqual(["task-2"]);
  });

  test("capability matching routes tasks only to compatible devices and assigns on late registration", async () => {
    const t = makeTest();
    const t0 = 3_000_000;

    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "mixed",
      deviceId: "cpu-laptop",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
      hostKind: "local",
      maxConcurrent: 2,
      capabilities: baseCapabilities,
      now: t0,
    });

    // Enqueue a GPU-only task: cpu-laptop does not match, so it stays queued.
    const gpuTask = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "mixed",
        taskId: "gpu-task-1",
        workflow: "vision",
        step: "render",
        flowId: "flow-gpu",
        requirements: {
          workflow: "vision@1.0.0",
          model: { provider: "anthropic", model: "claude-opus-4-6" },
          tools: ["cuda"],
          labels: { gpu: "true" },
        },
      },
      now: t0 + 100,
    });
    expect(gpuTask.task.status).toBe("queued");
    expect(Option.fromNullOr(gpuTask.task.assignedDeviceId)).toEqual(Option.none());

    // When a GPU pod registers, it immediately receives the waiting GPU task.
    const podReg = await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "mixed",
      deviceId: "k8s-gpu-1",
      ownerHolder: "pool:mixed:k8s-gpu-1",
      hostKind: "kubernetes",
      maxConcurrent: 2,
      capabilities: gpuCapabilities,
      now: t0 + 2_000,
    });
    expect(podReg.assignedTaskIds).toEqual(["gpu-task-1"]);
    expect(podReg.machine.assignedCount).toBe(1);
  });

  test("claim-timeout and dead-worker lease-expiry failover reassign tasks and mark dead machines offline", async () => {
    const t = makeTest();
    const t0 = 4_000_000;

    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "failover",
      deviceId: "worker-a",
      ownerHolder: "pool:failover:a",
      hostKind: "kubernetes",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      now: t0,
    });
    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "failover",
      deviceId: "worker-b",
      ownerHolder: "pool:failover:b",
      hostKind: "kubernetes",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      now: t0 + 10,
    });

    // Task 1 assigns to worker-b (fresher heartbeat), never gets claimed, expires at +20_000ms.
    const enq = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "failover",
        taskId: "failover-task",
        workflow: "skill-refinement",
        step: "draft",
        flowId: "flow-failover",
        claimTimeoutMs: 20_000,
        leaseMs: 30_000,
        maxAttempts: 3,
      },
      now: t0 + 100,
    });
    expect(Option.fromNullOr(enq.task.assignedDeviceId)).toEqual(Option.some("worker-b"));

    // Sweep after claim deadline: worker-b marked offline with assignedCount clamped to 0; task reassigned to worker-a!
    const claimSweep = await t.mutation(api.workpool.reassignExpired, {
      organization: "chaine",
      pool: "failover",
      now: t0 + 25_000,
    });
    expect(claimSweep.expiredClaims).toBe(1);
    expect(claimSweep.reassigned).toBe(1);

    const workerBAfter = await t.query(api.workpool.getMachine, {
      organization: "chaine",
      pool: "failover",
      deviceId: "worker-b",
    });
    expect(workerBAfter.status).toBe("found");
    if (workerBAfter.status === "found") {
      expect(workerBAfter.resource.status).toBe("offline");
      expect(workerBAfter.resource.assignedCount).toBe(0);
    }

    const taskAfterClaimSweep = await t.query(api.workpool.getTask, {
      organization: "chaine",
      pool: "failover",
      taskId: "failover-task",
    });
    expect(taskAfterClaimSweep.status).toBe("found");
    if (taskAfterClaimSweep.status === "found") {
      expect(taskAfterClaimSweep.resource.status).toBe("assigned");
      expect(Option.fromNullOr(taskAfterClaimSweep.resource.assignedDeviceId)).toEqual(Option.some("worker-a"));
      expect(taskAfterClaimSweep.resource.attempt).toBe(2);
    }

    // worker-a claims the task, then crashes mid-step; worker-c comes online.
    await t.mutation(api.workpool.claimTask, {
      organization: "chaine",
      pool: "failover",
      taskId: "failover-task",
      deviceId: "worker-a",
      ownerHolder: "pool:failover:a",
      now: t0 + 26_000,
    });
    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "failover",
      deviceId: "worker-c",
      ownerHolder: "pool:failover:c",
      hostKind: "kubernetes",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      now: t0 + 30_000,
    });

    // Sweep after lease deadline (t0 + 26_000 + 30_000 = t0 + 56_000): worker-a marked offline, task reassigned to worker-c!
    const leaseSweep = await t.mutation(api.workpool.reassignExpired, {
      organization: "chaine",
      pool: "failover",
      now: t0 + 60_000,
    });
    expect(leaseSweep.expiredLeases).toBe(1);
    expect(leaseSweep.reassigned).toBe(1);

    const workerAAfter = await t.query(api.workpool.getMachine, {
      organization: "chaine",
      pool: "failover",
      deviceId: "worker-a",
    });
    expect(workerAAfter.status).toBe("found");
    if (workerAAfter.status === "found") {
      expect(workerAAfter.resource.status).toBe("offline");
      expect(workerAAfter.resource.activeCount).toBe(0);
    }

    const taskAfterLeaseSweep = await t.query(api.workpool.getTask, {
      organization: "chaine",
      pool: "failover",
      taskId: "failover-task",
    });
    expect(taskAfterLeaseSweep.status).toBe("found");
    if (taskAfterLeaseSweep.status === "found") {
      expect(taskAfterLeaseSweep.resource.status).toBe("assigned");
      expect(Option.fromNullOr(taskAfterLeaseSweep.resource.assignedDeviceId)).toEqual(Option.some("worker-c"));
      expect(taskAfterLeaseSweep.resource.attempt).toBe(3);
    }
  });

  test("drain stops new assignments and unregister reassigns unacknowledged tasks", async () => {
    const t = makeTest();
    const t0 = 5_000_000;

    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "graceful",
      deviceId: "pod-1",
      ownerHolder: "pool:graceful:1",
      hostKind: "kubernetes",
      maxConcurrent: 2,
      capabilities: baseCapabilities,
      now: t0,
    });
    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "graceful",
      deviceId: "pod-2",
      ownerHolder: "pool:graceful:2",
      hostKind: "kubernetes",
      maxConcurrent: 2,
      capabilities: baseCapabilities,
      now: t0 - 1_000,
    });

    await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "graceful",
        taskId: "t-unclaimed",
        workflow: "skill-refinement",
        step: "draft",
        flowId: "flow-u",
      },
      now: t0 + 100,
    });

    const drained = await t.mutation(api.workpool.drainMachine, {
      organization: "chaine",
      pool: "graceful",
      deviceId: "pod-2",
      ownerHolder: "pool:graceful:2",
      now: t0 + 200,
    });
    expect(drained.status).toBe("draining");
    expect(drained.hasFreeSlot).toBe(false);

    // Bring pod-3 online and unregister pod-1 -> t-unclaimed immediately moves to pod-3!
    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "graceful",
      deviceId: "pod-3",
      ownerHolder: "pool:graceful:3",
      hostKind: "kubernetes",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      now: t0 + 300,
    });

    const unreg = await t.mutation(api.workpool.unregisterMachine, {
      organization: "chaine",
      pool: "graceful",
      deviceId: "pod-1",
      ownerHolder: "pool:graceful:1",
      now: t0 + 400,
    });
    expect(unreg.machine.status).toBe("offline");
    expect(unreg.reassignedTaskIds).toEqual(["t-unclaimed"]);

    const moved = await t.query(api.workpool.getTask, {
      organization: "chaine",
      pool: "graceful",
      taskId: "t-unclaimed",
    });
    expect(moved.status).toBe("found");
    if (moved.status === "found") {
      expect(Option.fromNullOr(moved.resource.assignedDeviceId)).toEqual(Option.some("pod-3"));
    }
  });

  test("strictly refuses device spoofing across register, heartbeat, watch, claim, renewLease, complete, and fail", async () => {
    const t = makeTest();
    const t0 = 6_000_000;

    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "secure",
      deviceId: "laptop-alice",
      ownerHolder: "user:alice",
      accountId: "acct-alice",
      hostKind: "local",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      now: t0,
    });
    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "secure",
      deviceId: "laptop-bob",
      ownerHolder: "user:bob",
      accountId: "acct-bob",
      hostKind: "local",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      now: t0 - 1_000,
    });

    await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "secure",
        taskId: "secret-task",
        workflow: "skill-refinement",
        step: "draft",
        flowId: "flow-sec",
      },
      now: t0 + 100,
    });

    // Bob cannot hijack Alice's deviceId on register, heartbeat, or watch.
    await expect(
      t.mutation(api.workpool.registerMachine, {
        organization: "chaine",
        pool: "secure",
        deviceId: "laptop-alice",
        ownerHolder: "user:bob",
        accountId: "acct-bob",
        hostKind: "local",
        maxConcurrent: 1,
        capabilities: baseCapabilities,
        now: t0 + 200,
      }),
    ).rejects.toThrow(/This owner has no machine with that ID/);

    await expect(
      t.mutation(api.workpool.heartbeatMachine, {
        organization: "chaine",
        pool: "secure",
        deviceId: "laptop-alice",
        ownerHolder: "user:bob",
        accountId: "acct-bob",
        now: t0 + 200,
      }),
    ).rejects.toThrow(/This owner has no machine with that ID/);

    await expect(
      t.query(api.workpool.watchTasks, {
        organization: "chaine",
        pool: "secure",
        deviceId: "laptop-alice",
        ownerHolder: "user:bob",
        accountId: "acct-bob",
      }),
    ).rejects.toThrow(/This owner has no machine with that ID/);

    // Bob cannot claim Alice's task under his own deviceId or spoofing Alice's deviceId.
    await expect(
      t.mutation(api.workpool.claimTask, {
        organization: "chaine",
        pool: "secure",
        taskId: "secret-task",
        deviceId: "laptop-bob",
        ownerHolder: "user:bob",
        accountId: "acct-bob",
        now: t0 + 300,
      }),
    ).rejects.toThrow(/This owner.s machine has no task with that ID/);

    await expect(
      t.mutation(api.workpool.claimTask, {
        organization: "chaine",
        pool: "secure",
        taskId: "secret-task",
        deviceId: "laptop-alice",
        ownerHolder: "user:bob",
        accountId: "acct-bob",
        now: t0 + 300,
      }),
    ).rejects.toThrow(/This owner.s machine has no task with that ID/);

    // Alice claims her own task cleanly; Bob still cannot renewLease, complete, or fail it.
    const claimed = await t.mutation(api.workpool.claimTask, {
      organization: "chaine",
      pool: "secure",
      taskId: "secret-task",
      deviceId: "laptop-alice",
      ownerHolder: "user:alice",
      accountId: "acct-alice",
      now: t0 + 400,
    });
    expect(claimed.status).toBe("claimed");

    await expect(
      t.mutation(api.workpool.renewLease, {
        organization: "chaine",
        pool: "secure",
        taskId: "secret-task",
        deviceId: "laptop-alice",
        ownerHolder: "user:alice",
        accountId: "acct-spoofed",
        now: t0 + 500,
      }),
    ).rejects.toThrow(/This owner.s machine has no task with that ID/);

    await expect(
      t.mutation(api.workpool.completeTask, {
        organization: "chaine",
        pool: "secure",
        taskId: "secret-task",
        deviceId: "laptop-alice",
        ownerHolder: "user:bob",
        accountId: "acct-alice",
        outcome: { endState: "done" },
        now: t0 + 600,
      }),
    ).rejects.toThrow(/This owner.s machine has no task with that ID/);

    await expect(
      t.mutation(api.workpool.failTask, {
        organization: "chaine",
        pool: "secure",
        taskId: "secret-task",
        deviceId: "laptop-bob",
        ownerHolder: "user:bob",
        accountId: "acct-bob",
        error: "spoofed",
        now: t0 + 600,
      }),
    ).rejects.toThrow(/This owner.s machine has no task with that ID/);
  });

  test("retryable fail requeues onto another peer and cancel frees the active slot for the next queued task", async () => {
    const t = makeTest();
    const t0 = 7_000_000;

    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "retries",
      deviceId: "dev-1",
      ownerHolder: "h1",
      hostKind: "local",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      now: t0,
    });
    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "retries",
      deviceId: "dev-2",
      ownerHolder: "h2",
      hostKind: "local",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      now: t0 - 100,
    });

    const t1 = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: { pool: "retries", taskId: "retry-1", workflow: "skill-refinement", step: "draft", flowId: "f1", maxAttempts: 2 },
      now: t0 + 100,
    });
    expect(Option.fromNullOr(t1.task.assignedDeviceId)).toEqual(Option.some("dev-1"));

    await t.mutation(api.workpool.claimTask, {
      organization: "chaine",
      pool: "retries",
      taskId: "retry-1",
      deviceId: "dev-1",
      ownerHolder: "h1",
      now: t0 + 200,
    });

    // Retryable failure avoids failing device dev-1 and immediately assigns to dev-2.
    const failed = await t.mutation(api.workpool.failTask, {
      organization: "chaine",
      pool: "retries",
      taskId: "retry-1",
      deviceId: "dev-1",
      ownerHolder: "h1",
      error: "transient API outage",
      retryable: true,
      now: t0 + 300,
    });
    expect(failed.status).toBe("requeued");
    expect(Option.fromNullOr(failed.task.assignedDeviceId)).toEqual(Option.some("dev-2"));
    expect(failed.task.attempt).toBe(2);

    // Enqueue two more tasks so dev-1 fills and retry-3 waits; cancel retry-1 on dev-2 -> retry-3 assigns to dev-2!
    await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: { pool: "retries", taskId: "retry-2", workflow: "skill-refinement", step: "draft", flowId: "f2" },
      now: t0 + 400,
    });
    const t3 = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: { pool: "retries", taskId: "retry-3", workflow: "skill-refinement", step: "draft", flowId: "f3" },
      now: t0 + 500,
    });
    expect(t3.task.status).toBe("queued");

    const cancelled = await t.mutation(api.workpool.cancelTask, {
      organization: "chaine",
      pool: "retries",
      taskId: "retry-1",
      reason: "superseded",
      now: t0 + 600,
    });
    expect(cancelled.task.status).toBe("cancelled");
    expect(Option.fromNullOr(cancelled.nextAssignedTaskId)).toEqual(Option.some("retry-3"));
  });

  test("soft affinityKey prefers warm machines, caps warmKeys at MAX_WARM_KEYS, and falls back to cold eligible peers", async () => {
    const t = makeTest();
    const t0 = 7_500_000;

    // Register warm-laptop first (older heartbeat, lexicographically after cold-pod) with 40 raw warmKeys,
    // and cold-pod second (fresher heartbeat, 4 free slots, lexicographically earlier) so every non-affinity
    // tie-breaker favors cold-pod!
    const noisyKeys = ["", "repo:chaine", "repo:jive", "repo:chaine", ...Array.from({ length: 40 }, (_, i) => `repo:extra-${i}`)];
    const warmReg = await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "affinity",
      deviceId: "warm-laptop",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
      hostKind: "local",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      warmKeys: noisyKeys,
      now: t0,
    });
    expect(warmReg.machine.warmKeys.length).toBe(MAX_WARM_KEYS);
    expect(warmReg.machine.warmKeys.slice(0, 3)).toEqual(["repo:chaine", "repo:jive", "repo:extra-0"]);

    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "affinity",
      deviceId: "cold-pod",
      ownerHolder: "pool:affinity:cold",
      hostKind: "kubernetes",
      maxConcurrent: 4,
      capabilities: baseCapabilities,
      now: t0 + 1_000,
    });

    // Task 1 with affinityKey "repo:chaine" routes to warm-laptop despite cold-pod having 4 free slots.
    const t1 = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "affinity",
        taskId: "aff-1",
        workflow: "skill-refinement",
        step: "draft",
        flowId: "f-aff-1",
        affinityKey: "repo:chaine",
        requirements: { tools: ["bun"] },
      },
      now: t0 + 2_000,
    });
    expect(Option.fromNullOr(t1.task.affinityKey)).toEqual(Option.some("repo:chaine"));
    expect(Option.fromNullOr(t1.task.assignedDeviceId)).toEqual(Option.some("warm-laptop"));

    // warm-laptop is now full (1/1): Task 2 with the same affinityKey falls back seamlessly to cold-pod.
    const t2 = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "affinity",
        taskId: "aff-2",
        workflow: "skill-refinement",
        step: "draft",
        flowId: "f-aff-2",
        affinityKey: "repo:chaine",
        requirements: { tools: ["bun"] },
      },
      now: t0 + 3_000,
    });
    expect(Option.fromNullOr(t2.task.assignedDeviceId)).toEqual(Option.some("cold-pod"));

    // Heartbeat without warmKeys preserves warm-laptop's warmKeys; heartbeat with warmKeys replaces & caps them.
    const beatKeep = await t.mutation(api.workpool.heartbeatMachine, {
      organization: "chaine",
      pool: "affinity",
      deviceId: "warm-laptop",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
      now: t0 + 60_000,
    });
    expect(beatKeep.machine.warmKeys.length).toBe(MAX_WARM_KEYS);
    expect(Option.fromUndefinedOr(beatKeep.machine.warmKeys[0])).toEqual(Option.some("repo:chaine"));

    const beatReplace = await t.mutation(api.workpool.heartbeatMachine, {
      organization: "chaine",
      pool: "affinity",
      deviceId: "cold-pod",
      ownerHolder: "pool:affinity:cold",
      warmKeys: ["repo:new-cache", "repo:new-cache"],
      now: t0 + 61_000,
    });
    expect(beatReplace.machine.warmKeys).toEqual(["repo:new-cache"]);

    // Hard capability requirement overrides soft affinity: register GPU peer with no warmKeys and enqueue GPU task with warm-laptop's affinityKey.
    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "affinity",
      deviceId: "gpu-cold",
      ownerHolder: "pool:affinity:gpu",
      hostKind: "kubernetes",
      maxConcurrent: 1,
      capabilities: gpuCapabilities,
      now: t0 + 62_000,
    });
    const gpuTask = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "affinity",
        taskId: "aff-gpu",
        workflow: "vision",
        step: "render",
        flowId: "f-aff-gpu",
        affinityKey: "repo:chaine",
        requirements: { tools: ["cuda"] },
      },
      now: t0 + 63_000,
    });
    expect(Option.fromNullOr(gpuTask.task.assignedDeviceId)).toEqual(Option.some("gpu-cold"));

    // Offline fallback: unregister warm-laptop and enqueue another "repo:chaine" task -> routes to cold-pod.
    await t.mutation(api.workpool.unregisterMachine, {
      organization: "chaine",
      pool: "affinity",
      deviceId: "warm-laptop",
      ownerHolder: "user:alex",
      accountId: "acct-alex",
      now: t0 + 64_000,
    });
    const t3 = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "affinity",
        taskId: "aff-3",
        workflow: "skill-refinement",
        step: "draft",
        flowId: "f-aff-3",
        affinityKey: "repo:chaine",
      },
      now: t0 + 65_000,
    });
    expect(Option.fromNullOr(t3.task.assignedDeviceId)).toEqual(Option.some("cold-pod"));
  });

  test("org-local connector compiles native mutations/query and enforces org, reach, ownership, resolve, and clearGrants without CONNECTION_KEY", async () => {
    expect(workpoolConvexIdentity.signIn).toEqual({ _tag: "None" });
    expect("isAction" in poolsModule.resolve).toBe(true);
    expect("isAction" in machinesModule.resolve).toBe(true);
    expect("isAction" in tasksModule.resolve).toBe(true);
    expect("isMutation" in machinesModule.register).toBe(true);
    expect("isMutation" in machinesModule.heartbeat).toBe(true);
    expect("isMutation" in machinesModule.drain).toBe(true);
    expect("isMutation" in machinesModule.unregister).toBe(true);
    expect("isMutation" in tasksModule.enqueue).toBe(true);
    expect("isQuery" in tasksModule.watch).toBe(true);
    expect("isMutation" in tasksModule.claim).toBe(true);
    expect("isMutation" in tasksModule.renewLease).toBe(true);
    expect("isMutation" in tasksModule.complete).toBe(true);
    expect("isMutation" in tasksModule.fail).toBe(true);
    expect("isMutation" in tasksModule.cancel).toBe(true);
    expect("isMutation" in tasksModule.reassignExpired).toBe(true);

    const maybePreviousKey = Option.fromUndefinedOr(process.env["CONNECTION_KEY"]);
    delete process.env["CONNECTION_KEY"];
    try {
      const t = makeTest();
      expect(await t.query(api.connection.options, {})).toEqual([]);
      expect(await t.query(api.connection.setupSteps, {})).toEqual([]);

      const connected = await t.action(api.connection.connect, {
        organization: "chaine",
        reach: ["prod"],
        blob: "",
        requested: [
          { provider: "workpool", resourceType: "pool" },
          { provider: "workpool", resourceType: "machine" },
          { provider: "workpool", resourceType: "task" },
        ],
      });
      expect(connected).toMatchObject({ status: "connected" });
      if (connected.status !== "connected") return;
      const conn = connected.connection;

      // Cross-organization and out-of-reach calls are strictly refused across action, mutation, and query endpoints.
      const crossOrgPoolAttempt = await t.action(api.pools.create, {
        connection: conn,
        organization: "other-org",
        spec: { pool: "prod" },
      });
      expect(crossOrgPoolAttempt.status).toBe("refused");

      const outOfReachPoolAttempt = await t.action(api.pools.create, {
        connection: conn,
        organization: "chaine",
        spec: { pool: "staging" },
      });
      expect(outOfReachPoolAttempt.status).toBe("refused");

      const outOfReachEnqueueAttempt = Schema.decodeUnknownSync(StatusSchema)(
        await callMutation(t, "tasks:enqueue", {
          connection: conn,
          organization: "chaine",
          id: "staging",
          spec: { pool: "staging", taskId: "illegal", workflow: "w", step: "s", flowId: "f" },
        }),
      );
      expect(outOfReachEnqueueAttempt.status).toBe("refused");

      const crossOrgWatchAttempt = Schema.decodeUnknownSync(StatusSchema)(
        await callQuery(t, "tasks:watch", {
          connection: conn,
          organization: "other-org",
          id: "prod",
          deviceId: "pod-1",
          owner: "worker:pod-1",
          accountId: "acct-pod-1",
        }),
      );
      expect(crossOrgWatchAttempt.status).toBe("refused");

      // Create pool, register worker via native mutation, enqueue via native mutation, watch via native query, claim & complete!
      const createdPool = await t.action(api.pools.create, {
        connection: conn,
        organization: "chaine",
        spec: { pool: "prod", claimTimeoutMs: 20_000, heartbeatTtlMs: 180_000 },
      });
      expect(createdPool.status).toBe("ready");

      const registered = Schema.decodeUnknownSync(RegisteredSchema)(
        await callMutation(t, "machines:register", {
          connection: conn,
          organization: "chaine",
          id: "prod",
          deviceId: "pod-1",
          owner: "worker:pod-1",
          accountId: "acct-pod-1",
          hostKind: "kubernetes",
          maxConcurrent: 1,
          capabilities: baseCapabilities,
          warmKeys: ["repo:chaine"],
        }),
      );
      expect(registered.machine.warmKeys).toEqual(["repo:chaine"]);

      const enqueued = Schema.decodeUnknownSync(StatusSchema)(
        await callMutation(t, "tasks:enqueue", {
          connection: conn,
          organization: "chaine",
          id: "prod",
          spec: { pool: "prod", taskId: "job-1", workflow: "skill-refinement", step: "draft", flowId: "flow-1", affinityKey: "repo:chaine" },
        }),
      );
      expect(enqueued.status).toBe("enqueued");

      // Resolve canonical immutable IDs for pool, machine, and task, and refuse cross-org/out-of-reach resolves.
      expect(await t.action(api.pools.resolve, { connection: conn, organization: "chaine", name: "prod" })).toEqual({
        status: "resolved",
        immutableId: "prod",
      });
      expect(await t.action(api.machines.resolve, { connection: conn, organization: "chaine", name: "prod/pod-1" })).toEqual({
        status: "resolved",
        immutableId: "prod/pod-1",
      });
      expect(await t.action(api.tasks.resolve, { connection: conn, organization: "chaine", name: "prod/job-1" })).toEqual({
        status: "resolved",
        immutableId: "prod/job-1",
      });
      expect(await t.action(api.pools.resolve, { connection: conn, organization: "other-org", name: "prod" })).toMatchObject({ status: "refused" });
      expect(await t.action(api.pools.resolve, { connection: conn, organization: "chaine", name: "staging" })).toMatchObject({ status: "refused" });

      // Account and device spoofing through the native connector endpoints are strictly refused.
      const spoofedWatch = Schema.decodeUnknownSync(StatusSchema)(
        await callQuery(t, "tasks:watch", {
          connection: conn,
          organization: "chaine",
          id: "prod",
          deviceId: "pod-1",
          owner: "worker:pod-1",
          accountId: "acct-pod-2",
        }),
      );
      expect(spoofedWatch.status).toBe("refused");

      const spoofedClaim = Schema.decodeUnknownSync(StatusSchema)(
        await callMutation(t, "tasks:claim", {
          connection: conn,
          organization: "chaine",
          id: "prod/job-1",
          deviceId: "pod-1",
          owner: "worker:pod-1",
          accountId: "acct-pod-2",
        }),
      );
      expect(spoofedClaim.status).toBe("refused");

      const spoofedDeviceClaim = Schema.decodeUnknownSync(StatusSchema)(
        await callMutation(t, "tasks:claim", {
          connection: conn,
          organization: "chaine",
          id: "prod/job-1",
          deviceId: "pod-2",
          owner: "worker:pod-1",
          accountId: "acct-pod-1",
        }),
      );
      expect(spoofedDeviceClaim.status).toBe("refused");

      const watched = Schema.decodeUnknownSync(WatchedSchema)(
        await callQuery(t, "tasks:watch", {
          connection: conn,
          organization: "chaine",
          id: "prod",
          deviceId: "pod-1",
          owner: "worker:pod-1",
          accountId: "acct-pod-1",
        }),
      );
      expect(watched.tasks.map((task) => task.taskId)).toEqual(["job-1"]);

      const claimed = Schema.decodeUnknownSync(StatusSchema)(
        await callMutation(t, "tasks:claim", {
          connection: conn,
          organization: "chaine",
          id: "prod/job-1",
          deviceId: "pod-1",
          owner: "worker:pod-1",
          accountId: "acct-pod-1",
        }),
      );
      expect(claimed.status).toBe("claimed");

      const completed = Schema.decodeUnknownSync(StatusSchema)(
        await callMutation(t, "tasks:complete", {
          connection: conn,
          organization: "chaine",
          id: "prod/job-1",
          deviceId: "pod-1",
          owner: "worker:pod-1",
          accountId: "acct-pod-1",
          outcome: { endState: "done" },
          warmKeys: ["repo:chaine", "open-empires/aoe2-in-browser#main"],
        }),
      );
      expect(completed.status).toBe("completed");

      // Legacy grants table drains in bounded batches via connection.clearGrants.
      await t.run(async (ctx) => {
        const maybeConnectionId = Option.fromNullOr(ctx.db.normalizeId("connections", conn));
        if (Option.isNone(maybeConnectionId)) throw new Error("Expected stored connection id");
        const connectionId = maybeConnectionId.value;
        for (const instance of ["prod", "staging", "dev"]) {
          await ctx.db.insert("grants", {
            connection: connectionId,
            holder: "worker:legacy",
            organization: "chaine",
            resourceType: "pool",
            instance,
            permission: "read",
            names: "resource",
          });
        }
      });

      expect(await t.mutation(api.connection.clearGrants, { limit: 2 })).toEqual({ deleted: 2, done: false });
      expect(await t.mutation(api.connection.clearGrants, { limit: 2 })).toEqual({ deleted: 1, done: true });
      expect(await t.mutation(api.connection.clearGrants, {})).toEqual({ deleted: 0, done: true });
    } finally {
      Option.match(maybePreviousKey, {
        onNone: () => {
          delete process.env["CONNECTION_KEY"];
        },
        onSome: (previous) => {
          process.env["CONNECTION_KEY"] = previous;
        },
      });
    }
  });

  test("O(1) workpoolWarmKeys index routes directly to warm machines past the 16-machine cold window, updates lazily on complete with zero fan-out writes, and enforces 60s starvation guard", async () => {
    const t = makeTest();
    const t0 = 9_000_000;
    const branchKey = "open-empires/aoe2-in-browser#main";

    // Register 18 cold machines with lastAssignedAt = 0, then 1 warm machine with lastAssignedAt > 0
    // so the warm machine sits AFTER all 18 cold machines in by_pool_dispatch (outside .take(16)).
    for (let i = 0; i < 18; i += 1) {
      await t.mutation(api.workpool.registerMachine, {
        organization: "chaine",
        pool: "fleet",
        deviceId: `cold-${String(i).padStart(2, "0")}`,
        ownerHolder: `pool:fleet:cold-${i}`,
        hostKind: "digitalocean",
        maxConcurrent: 2,
        capabilities: baseCapabilities,
        now: t0 + i,
      });
    }

    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "fleet",
      deviceId: "warm-target",
      ownerHolder: "pool:fleet:warm-target",
      hostKind: "digitalocean",
      maxConcurrent: 2,
      capabilities: baseCapabilities,
      warmKeys: [branchKey],
      now: t0 + 100,
    });
    // Force warm-target's lastAssignedAt to be newer than all 18 cold machines so by_pool_dispatch.take(16) cannot see it.
    await t.run(async (ctx) => {
      const maybeWarmMachine = Option.fromNullOr(
        await ctx.db
          .query("workpoolMachines")
          .withIndex("by_pool_device", (q) => q.eq("organization", "chaine").eq("pool", "fleet").eq("deviceId", "warm-target"))
          .unique(),
      );
      if (Option.isSome(maybeWarmMachine)) {
        await ctx.db.patch(maybeWarmMachine.value._id, { lastAssignedAt: t0 + 50 });
      }
    });

    // O(1) lookup via workpoolWarmKeys.by_pool_key_warmed MUST find warm-target directly!
    const hit = await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: {
        pool: "fleet",
        taskId: "aoe2-hit-1",
        workflow: "aoe2-decomp",
        step: "compile",
        flowId: "flow-aoe2-1",
        affinityKey: branchKey,
      },
      now: t0 + 200,
    });
    expect(Option.fromNullOr(hit.task.assignedDeviceId)).toEqual(Option.some("warm-target"));

    // Verify zero fan-out writes on unchanged heartbeat / complete: warmedAt stays identical.
    const initialWarmedAt = await t.run(async (ctx) => {
      const rows = await ctx.db
        .query("workpoolWarmKeys")
        .withIndex("by_pool_device", (q) => q.eq("organization", "chaine").eq("pool", "fleet").eq("deviceId", "warm-target"))
        .take(32);
      return rows.map((row) => ({ key: row.affinityKey, warmedAt: row.warmedAt }));
    });
    expect(initialWarmedAt).toEqual([{ key: branchKey, warmedAt: t0 + 100 }]);

    // Claim within the 20s claim deadline, then verify zero fan-out writes on unchanged heartbeat.
    const claimedHit = await t.mutation(api.workpool.claimTask, {
      organization: "chaine",
      pool: "fleet",
      taskId: "aoe2-hit-1",
      deviceId: "warm-target",
      ownerHolder: "pool:fleet:warm-target",
      now: t0 + 1_000,
    });
    expect(claimedHit.status).toBe("claimed");

    await t.mutation(api.workpool.heartbeatMachine, {
      organization: "chaine",
      pool: "fleet",
      deviceId: "warm-target",
      ownerHolder: "pool:fleet:warm-target",
      warmKeys: [branchKey],
      now: t0 + 60_000,
    });
    const afterUnchangedBeat = await t.run(async (ctx) => {
      const rows = await ctx.db
        .query("workpoolWarmKeys")
        .withIndex("by_pool_device", (q) => q.eq("organization", "chaine").eq("pool", "fleet").eq("deviceId", "warm-target"))
        .take(32);
      return rows.map((row) => ({ key: row.affinityKey, warmedAt: row.warmedAt }));
    });
    expect(afterUnchangedBeat).toEqual([{ key: branchKey, warmedAt: t0 + 100 }]);

    // Complete with a newly warmed second key piggybacked on complete -> zero extra mutations!
    const secondKey = "jive-sh/synced-skills#main";
    await t.mutation(api.workpool.completeTask, {
      organization: "chaine",
      pool: "fleet",
      taskId: "aoe2-hit-1",
      deviceId: "warm-target",
      ownerHolder: "pool:fleet:warm-target",
      outcome: { endState: "done" },
      warmKeys: [branchKey, secondKey],
      now: t0 + 62_000,
    });

    const afterCompleteWarm = await t.run(async (ctx) => {
      const rows = await ctx.db
        .query("workpoolWarmKeys")
        .withIndex("by_pool_device", (q) => q.eq("organization", "chaine").eq("pool", "fleet").eq("deviceId", "warm-target"))
        .take(32);
      return rows.map((row) => ({ key: row.affinityKey, warmedAt: row.warmedAt }));
    });
    expect(afterCompleteWarm).toEqual([
      { key: branchKey, warmedAt: t0 + 100 },
      { key: secondKey, warmedAt: t0 + 62_000 },
    ]);

    // Removing the machine cleans up its workpoolWarmKeys rows completely.
    const removed = await t.mutation(api.workpool.removeMachineAdmin, {
      organization: "chaine",
      pool: "fleet",
      deviceId: "warm-target",
    });
    expect(removed).toBe(true);
    const afterRemove = await t.run(async (ctx) =>
      ctx.db
        .query("workpoolWarmKeys")
        .withIndex("by_pool_device", (q) => q.eq("organization", "chaine").eq("pool", "fleet").eq("deviceId", "warm-target"))
        .take(32),
    );
    expect(afterRemove).toEqual([]);

    // Expiring an online warm machine via reassignExpired also clears its workpoolWarmKeys rows so dead VMs cannot clog .take(8) slots.
    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "fleet",
      deviceId: "warm-expiring",
      ownerHolder: "pool:fleet:warm-expiring",
      hostKind: "digitalocean",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      warmKeys: [branchKey, secondKey],
      now: t0 + 62_500,
    });
    const beforeExpire = await t.run(async (ctx) =>
      ctx.db
        .query("workpoolWarmKeys")
        .withIndex("by_pool_device", (q) => q.eq("organization", "chaine").eq("pool", "fleet").eq("deviceId", "warm-expiring"))
        .take(32),
    );
    expect(beforeExpire.map((row) => row.affinityKey)).toEqual([branchKey, secondKey]);

    const swept = await t.mutation(api.workpool.reassignExpired, {
      organization: "chaine",
      pool: "fleet",
      now: t0 + 62_500 + 300_000,
    });
    expect(swept.markedOffline).toBeGreaterThanOrEqual(1);
    const afterExpire = await t.run(async (ctx) =>
      ctx.db
        .query("workpoolWarmKeys")
        .withIndex("by_pool_device", (q) => q.eq("organization", "chaine").eq("pool", "fleet").eq("deviceId", "warm-expiring"))
        .take(32),
    );
    expect(afterExpire).toEqual([]);

    // Invalid affinityKey fails closed.
    await expect(
      t.mutation(api.workpool.enqueueTask, {
        organization: "chaine",
        spec: {
          pool: "fleet",
          taskId: "bad-key",
          workflow: "aoe2-decomp",
          step: "compile",
          flowId: "flow-bad",
          affinityKey: "invalid key with space",
        },
        now: t0 + 63_000,
      }),
    ).rejects.toThrow(/Invalid affinityKey/);
  });

  test("starvation guard dispatches cold task first after AFFINITY_STARVATION_GUARD_MS when warm machine frees a slot", async () => {
    const t = makeTest();
    const t0 = 10_000_000;
    const warmKey = "jive-sh/workflow-platform#main";

    await t.mutation(api.workpool.registerMachine, {
      organization: "chaine",
      pool: "fair",
      deviceId: "worker-1",
      ownerHolder: "pool:fair:1",
      hostKind: "digitalocean",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
      warmKeys: [warmKey],
      now: t0,
    });

    // Fill the single slot with blocker task.
    await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: { pool: "fair", taskId: "blocker", workflow: "w", step: "s", flowId: "f-blocker", affinityKey: warmKey },
      now: t0 + 100,
    });
    await t.mutation(api.workpool.claimTask, {
      organization: "chaine",
      pool: "fair",
      taskId: "blocker",
      deviceId: "worker-1",
      ownerHolder: "pool:fair:1",
      now: t0 + 200,
    });

    // Queue an older cold task at t0 + 1_000 and a newer warm task at t0 + 5_000.
    await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: { pool: "fair", taskId: "cold-old", workflow: "w", step: "s", flowId: "f-cold", affinityKey: "other/repo#main" },
      now: t0 + 1_000,
    });
    await t.mutation(api.workpool.enqueueTask, {
      organization: "chaine",
      spec: { pool: "fair", taskId: "warm-new", workflow: "w", step: "s", flowId: "f-warm", affinityKey: warmKey },
      now: t0 + 5_000,
    });

    // Complete blocker AFTER cold-old has waited > AFFINITY_STARVATION_GUARD_MS -> strict FIFO picks cold-old!
    const done = await t.mutation(api.workpool.completeTask, {
      organization: "chaine",
      pool: "fair",
      taskId: "blocker",
      deviceId: "worker-1",
      ownerHolder: "pool:fair:1",
      outcome: { endState: "done" },
      now: t0 + 1_000 + AFFINITY_STARVATION_GUARD_MS + 1,
    });
    expect(Option.fromNullOr(done.nextAssignedTaskId)).toEqual(Option.some("cold-old"));
  });
});

/** Who calls about a machine, as the organization's code names them: the owner it verified, a person's account, and the device. */
interface Caller {
  readonly owner: string;
  readonly maybeAccountId: Option.Option<string>;
  readonly deviceId: string;
}

const ORGANIZATION = "chaine";
const POOL = "prod";
const TASK = "job-1";
const alicesLaptop: Caller = { owner: "account:alice", maybeAccountId: Option.some("alice"), deviceId: "alice-mac" };
const bobsLaptop: Caller = { owner: "account:bob", maybeAccountId: Option.some("bob"), deviceId: "bob-mac" };
const reviewWorker: Caller = { owner: "compute:review-1", maybeAccountId: Option.none(), deviceId: "review-1" };
const buildWorker: Caller = { owner: "compute:build-1", maybeAccountId: Option.none(), deviceId: "build-1" };

/** The machine and task a call names. */
interface Target {
  readonly deviceId: string;
  readonly taskId: string;
}

/** How far the machine's own work has gone before the call: registered, given the task, or running it. */
type Stage = "registered" | "assigned" | "running";

interface Operation {
  readonly name: string;
  readonly stage: Stage;
  readonly succeeds: string;
  readonly refusal: string;
  /** Only `register` makes a machine when none has the ID, so only its refusal can't read like a missing machine's. */
  readonly makesMissing: boolean;
  readonly call: (t: ReturnType<typeof makeTest>, connection: string, target: Target, caller: Caller) => Promise<unknown>;
}

const callerArgs = (caller: Caller): Record<string, string> => ({ owner: caller.owner, ...Record.getSomes({ accountId: caller.maybeAccountId }) });

const onTheMachine = (connection: string, target: Target, caller: Caller): Record<string, unknown> => ({
  connection,
  organization: ORGANIZATION,
  id: `${POOL}/${target.deviceId}`,
  ...callerArgs(caller),
});

const inThePool = (connection: string, target: Target, caller: Caller): Record<string, unknown> => ({
  connection,
  organization: ORGANIZATION,
  id: POOL,
  deviceId: target.deviceId,
  ...callerArgs(caller),
});

const onTheTask = (connection: string, target: Target, caller: Caller): Record<string, unknown> => ({
  connection,
  organization: ORGANIZATION,
  id: `${POOL}/${target.taskId}`,
  deviceId: target.deviceId,
  ...callerArgs(caller),
});

const registerWith =
  (maxConcurrent: number): Operation["call"] =>
  (t, connection, target, caller) =>
    callMutation(t, "machines:register", {
      ...inThePool(connection, target, caller),
      hostKind: "local",
      maxConcurrent,
      capabilities: baseCapabilities,
    });

const register = registerWith(1);

const claim: Operation["call"] = (t, connection, target, caller) => callMutation(t, "tasks:claim", onTheTask(connection, target, caller));

const OPERATIONS: ReadonlyArray<Operation> = [
  { name: "register on an existing device", stage: "registered", succeeds: "registered", refusal: MACHINE_NOT_OWNED, makesMissing: true, call: register },
  {
    name: "heartbeat",
    stage: "registered",
    succeeds: "ok",
    refusal: MACHINE_NOT_OWNED,
    makesMissing: false,
    call: (t, connection, target, caller) => callMutation(t, "machines:heartbeat", onTheMachine(connection, target, caller)),
  },
  {
    name: "drain",
    stage: "registered",
    succeeds: "draining",
    refusal: MACHINE_NOT_OWNED,
    makesMissing: false,
    call: (t, connection, target, caller) => callMutation(t, "machines:drain", onTheMachine(connection, target, caller)),
  },
  {
    name: "unregister",
    stage: "assigned",
    succeeds: "offline",
    refusal: MACHINE_NOT_OWNED,
    makesMissing: false,
    call: (t, connection, target, caller) => callMutation(t, "machines:unregister", onTheMachine(connection, target, caller)),
  },
  {
    name: "watch",
    stage: "assigned",
    succeeds: "assigned",
    refusal: MACHINE_NOT_OWNED,
    makesMissing: false,
    call: (t, connection, target, caller) => callQuery(t, "tasks:watch", inThePool(connection, target, caller)),
  },
  { name: "claim", stage: "assigned", succeeds: "claimed", refusal: TASK_NOT_OWNED, makesMissing: false, call: claim },
  {
    name: "renewLease",
    stage: "running",
    succeeds: "renewed",
    refusal: TASK_NOT_OWNED,
    makesMissing: false,
    call: (t, connection, target, caller) => callMutation(t, "tasks:renewLease", onTheTask(connection, target, caller)),
  },
  {
    name: "complete",
    stage: "running",
    succeeds: "completed",
    refusal: TASK_NOT_OWNED,
    makesMissing: false,
    call: (t, connection, target, caller) => callMutation(t, "tasks:complete", { ...onTheTask(connection, target, caller), outcome: { endState: "done" } }),
  },
  {
    name: "fail",
    stage: "running",
    succeeds: "failed",
    refusal: TASK_NOT_OWNED,
    makesMissing: false,
    call: (t, connection, target, caller) => callMutation(t, "tasks:fail", { ...onTheTask(connection, target, caller), error: "crashed" }),
  },
];

/** Every row the component keeps, to show that a refused call wrote nothing. */
const rowsOf = (t: ReturnType<typeof makeTest>) =>
  t.run(async (ctx) => ({
    machines: await ctx.db.query("workpoolMachines").collect(),
    tasks: await ctx.db.query("workpoolTasks").collect(),
    warmKeys: await ctx.db.query("workpoolWarmKeys").collect(),
  }));

/** The organization's connection and its pool, holding nothing yet. */
const connectedPool = async (): Promise<{ readonly t: ReturnType<typeof makeTest>; readonly connection: string }> => {
  const t = makeTest();
  const connected = await t.action(api.connection.connect, {
    organization: ORGANIZATION,
    reach: [POOL],
    blob: "",
    requested: [
      { provider: "workpool", resourceType: "pool" },
      { provider: "workpool", resourceType: "machine" },
      { provider: "workpool", resourceType: "task" },
    ],
  });
  if (connected.status !== "connected") throw new Error(`the test's connection was refused: ${JSON.stringify(connected)}`);
  const connection = connected.connection;
  expect(await t.action(api.pools.create, { connection, organization: ORGANIZATION, spec: { pool: POOL } })).toMatchObject({ status: "ready" });
  return { t, connection };
};

const enqueue = (t: ReturnType<typeof makeTest>, connection: string, taskId = TASK) =>
  callMutation(t, "tasks:enqueue", {
    connection,
    organization: ORGANIZATION,
    id: POOL,
    spec: { pool: POOL, taskId, workflow: "skill-refinement", step: "draft", flowId: "flow-1" },
  });

/** The pool's administrator removes a machine. */
const removeMachine = (t: ReturnType<typeof makeTest>, connection: string, deviceId: string) =>
  t.action(api.machines.remove, { connection, organization: ORGANIZATION, id: `${POOL}/${deviceId}` });

/** The pool with `owner`'s machine in it, at `stage` of its work on the pool's one task. */
const started = async (owner: Caller, stage: Stage) => {
  const { t, connection } = await connectedPool();
  const target = { deviceId: owner.deviceId, taskId: TASK };
  expect(await register(t, connection, target, owner)).toMatchObject({ status: "registered" });
  if (stage !== "registered") {
    expect(await enqueue(t, connection)).toMatchObject({ status: "enqueued", task: { status: "assigned", assignedDeviceId: owner.deviceId } });
  }
  if (stage === "running") expect(await claim(t, connection, target, owner)).toMatchObject({ status: "claimed" });
  return { t, connection, target };
};

const IMPOSTORS = [
  { name: "another person's laptop calling as a person's laptop", owner: alicesLaptop, impostor: { ...bobsLaptop, deviceId: alicesLaptop.deviceId } },
  { name: "a cloud worker calling as a person's laptop", owner: alicesLaptop, impostor: { ...reviewWorker, deviceId: alicesLaptop.deviceId } },
  { name: "the person's owner without the person's account", owner: alicesLaptop, impostor: { ...alicesLaptop, maybeAccountId: Option.none() } },
  { name: "another cloud worker calling as a cloud worker", owner: reviewWorker, impostor: { ...buildWorker, deviceId: reviewWorker.deviceId } },
  { name: "a person's laptop calling as a cloud worker", owner: reviewWorker, impostor: { ...alicesLaptop, deviceId: reviewWorker.deviceId } },
  { name: "the cloud worker's owner with a person's account", owner: reviewWorker, impostor: { ...reviewWorker, maybeAccountId: Option.some("alice") } },
];

const IMPERSONATIONS = OPERATIONS.flatMap((operation) => IMPOSTORS.map((impostor) => ({ ...impostor, operation, label: operation.name })));
const BY_OPERATION = OPERATIONS.map((operation) => ({ operation, label: operation.name }));

describe("the owner the organization's code gives on every call about a machine or its tasks", () => {
  test.each(IMPERSONATIONS)("$label refuses $name without a trace, then serves the owner", async ({ owner, impostor, operation }) => {
    const { t, connection, target } = await started(owner, operation.stage);
    const before = await rowsOf(t);

    const refused = await operation.call(t, connection, target, impostor);
    expect(refused).toEqual({ status: "refused", reason: operation.refusal });
    expect(await rowsOf(t)).toEqual(before);

    // The same call about a machine or task that doesn't exist gets the same answer.
    if (!operation.makesMissing) {
      expect(await operation.call(t, connection, { deviceId: "ghost-1", taskId: "ghost-1" }, impostor)).toEqual(refused);
      expect(await rowsOf(t)).toEqual(before);
    }

    expect(await operation.call(t, connection, target, owner)).toMatchObject({ status: operation.succeeds });
  });

  test.each(BY_OPERATION)("$label on a machine and task stored by 0.3.0 is refused to every owner and writes nothing", async ({ operation }) => {
    const { t, connection } = await connectedPool();
    // 0.3.0's connector stored the organization's name as the owner of every machine it registered.
    await t.mutation(api.workpool.registerMachine, {
      organization: ORGANIZATION,
      pool: POOL,
      deviceId: alicesLaptop.deviceId,
      ownerHolder: ORGANIZATION,
      accountId: "alice",
      hostKind: "local",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
    });
    expect(await enqueue(t, connection)).toMatchObject({ task: { status: "assigned", assignedOwnerHolder: ORGANIZATION } });
    if (operation.stage === "running") {
      const legacyClaim = {
        organization: ORGANIZATION,
        pool: POOL,
        taskId: TASK,
        deviceId: alicesLaptop.deviceId,
        ownerHolder: ORGANIZATION,
        accountId: "alice",
      };
      expect(await t.mutation(api.workpool.claimTask, legacyClaim)).toMatchObject({ status: "claimed" });
    }
    const before = await rowsOf(t);
    const target = { deviceId: alicesLaptop.deviceId, taskId: TASK };
    for (const caller of [alicesLaptop, { ...reviewWorker, deviceId: alicesLaptop.deviceId }]) {
      expect(await operation.call(t, connection, target, caller)).toEqual({ status: "refused", reason: operation.refusal });
    }
    expect(await rowsOf(t)).toEqual(before);
  });

  test("the pool's administrator frees a device ID stored by 0.3.0, and its owner registers it again", async () => {
    const { t, connection } = await connectedPool();
    await t.mutation(api.workpool.registerMachine, {
      organization: ORGANIZATION,
      pool: POOL,
      deviceId: alicesLaptop.deviceId,
      ownerHolder: ORGANIZATION,
      accountId: "alice",
      hostKind: "local",
      maxConcurrent: 1,
      capabilities: baseCapabilities,
    });
    const target = { deviceId: alicesLaptop.deviceId, taskId: TASK };
    expect(await register(t, connection, target, alicesLaptop)).toEqual({ status: "refused", reason: MACHINE_NOT_OWNED });

    expect(await t.action(api.machines.remove, { connection, organization: ORGANIZATION, id: `${POOL}/${alicesLaptop.deviceId}` })).toEqual({
      status: "removed",
    });
    expect(await register(t, connection, target, alicesLaptop)).toMatchObject({
      status: "registered",
      machine: { ownerHolder: alicesLaptop.owner, accountId: "alice" },
    });
  });

  test("machine.create records the owner its spec gives, and register refuses another owner on that device ID", async () => {
    const { t, connection } = await connectedPool();
    const spec = {
      pool: POOL,
      deviceId: reviewWorker.deviceId,
      owner: reviewWorker.owner,
      hostKind: "digitalocean" as const,
      maxConcurrent: 1,
      capabilities: baseCapabilities,
    };
    expect(await t.action(api.machines.create, { connection, organization: ORGANIZATION, spec })).toMatchObject({
      status: "ready",
      resource: { ownerHolder: reviewWorker.owner },
    });
    const target = { deviceId: reviewWorker.deviceId, taskId: TASK };
    const before = await rowsOf(t);
    expect(await register(t, connection, target, { ...buildWorker, deviceId: reviewWorker.deviceId })).toEqual({
      status: "refused",
      reason: MACHINE_NOT_OWNED,
    });
    expect(await rowsOf(t)).toEqual(before);
    expect(await register(t, connection, target, reviewWorker)).toMatchObject({ status: "registered" });
  });

  test("register refuses an empty owner before it writes anything", async () => {
    const { t, connection } = await connectedPool();
    const before = await rowsOf(t);
    expect(await register(t, connection, { deviceId: reviewWorker.deviceId, taskId: TASK }, { ...reviewWorker, owner: "" })).toEqual({
      status: "refused",
      reason: "A machine needs an owner, and the organization's code gave none.",
    });
    expect(await rowsOf(t)).toEqual(before);
  });

  test("a removed machine's assigned and running tasks go back to the queue and are handed to another machine", async () => {
    const { t, connection } = await connectedPool();
    const alices = { deviceId: alicesLaptop.deviceId, taskId: TASK };
    expect(await registerWith(2)(t, connection, alices, alicesLaptop)).toMatchObject({ status: "registered" });
    expect(await enqueue(t, connection, "job-running")).toMatchObject({ task: { status: "assigned", assignedDeviceId: alicesLaptop.deviceId } });
    expect(await claim(t, connection, { ...alices, taskId: "job-running" }, alicesLaptop)).toMatchObject({ status: "claimed" });
    expect(await enqueue(t, connection, "job-assigned")).toMatchObject({ task: { status: "assigned", assignedDeviceId: alicesLaptop.deviceId } });
    expect(await registerWith(2)(t, connection, { deviceId: reviewWorker.deviceId, taskId: TASK }, reviewWorker)).toMatchObject({
      status: "registered",
      assignedTaskIds: [],
    });

    expect(await removeMachine(t, connection, alicesLaptop.deviceId)).toEqual({ status: "removed" });

    const { machines, tasks } = await rowsOf(t);
    expect(machines.map((machine) => machine.deviceId)).toEqual([reviewWorker.deviceId]);
    const handedOut = ["assigned" as const, Option.some(reviewWorker.deviceId), Option.some(reviewWorker.owner)];
    const handedTo = (task: (typeof tasks)[number]) => [task.status, Option.fromNullOr(task.assignedDeviceId), Option.fromNullOr(task.assignedOwnerHolder)];
    expect(Object.fromEntries(tasks.map((task) => [task.taskId, handedTo(task)]))).toEqual({
      "job-assigned": handedOut,
      "job-running": handedOut,
    });
    // The removed machine's worker, still running its task, can no longer report on it.
    expect(await claim(t, connection, { ...alices, taskId: "job-running" }, alicesLaptop)).toEqual({ status: "refused", reason: TASK_NOT_OWNED });
  });

  test("a new owner of a removed machine's device ID sees none of the old owner's tasks", async () => {
    const { t, connection } = await connectedPool();
    const alices = { deviceId: alicesLaptop.deviceId, taskId: TASK };
    const bobOnAlicesId = { ...bobsLaptop, deviceId: alicesLaptop.deviceId };
    const watch = (caller: Caller) => callQuery(t, "tasks:watch", inThePool(connection, { deviceId: caller.deviceId, taskId: TASK }, caller));
    expect(await register(t, connection, alices, alicesLaptop)).toMatchObject({ status: "registered" });
    expect(await enqueue(t, connection)).toMatchObject({ task: { status: "assigned", assignedDeviceId: alicesLaptop.deviceId } });
    expect(await register(t, connection, { deviceId: reviewWorker.deviceId, taskId: TASK }, reviewWorker)).toMatchObject({ assignedTaskIds: [] });

    expect(await removeMachine(t, connection, alicesLaptop.deviceId)).toEqual({ status: "removed" });
    expect(await register(t, connection, alices, bobOnAlicesId)).toMatchObject({ status: "registered", machine: { ownerHolder: bobsLaptop.owner } });

    expect(await watch(bobOnAlicesId)).toEqual({ status: "assigned", tasks: [] });
    expect(await watch(reviewWorker)).toMatchObject({ status: "assigned", tasks: [{ taskId: TASK, assignedOwnerHolder: reviewWorker.owner }] });

    // Even a task row still naming the device ID under the old owner is not the new owner's to see.
    await t.run(async (ctx) => {
      const maybeTask = Option.fromNullOr(
        await ctx.db
          .query("workpoolTasks")
          .withIndex("by_pool_task", (q) => q.eq("organization", ORGANIZATION).eq("pool", POOL).eq("taskId", TASK))
          .unique(),
      );
      await ctx.db.patch(Option.getOrThrow(maybeTask)._id, {
        assignedDeviceId: alicesLaptop.deviceId,
        assignedOwnerHolder: alicesLaptop.owner,
        assignedAccountId: "alice",
      });
    });
    expect(await watch(bobOnAlicesId)).toEqual({ status: "assigned", tasks: [] });
  });

  test("a machine holding more tasks than one removal moves is kept, untouched", async () => {
    const { t, connection } = await connectedPool();
    expect(await registerWith(65)(t, connection, { deviceId: reviewWorker.deviceId, taskId: TASK }, reviewWorker)).toMatchObject({ status: "registered" });
    for (let index = 0; index < 65; index += 1) {
      expect(await enqueue(t, connection, `job-${index}`)).toMatchObject({ task: { status: "assigned", assignedDeviceId: reviewWorker.deviceId } });
    }
    const before = await rowsOf(t);

    expect(await removeMachine(t, connection, reviewWorker.deviceId)).toEqual({ status: "refused", reason: expect.stringContaining(MACHINE_HOLDS_TOO_MANY) });
    expect(await rowsOf(t)).toEqual(before);
  });

  test("every worker operation reads through a database whose query offers only withIndex, so no read can scan a table", () => {
    expectTypeOf<keyof ReturnType<DbQueryCtx["db"]["query"]>>().toEqualTypeOf<"withIndex">();
    expectTypeOf<keyof ReturnType<DbMutationCtx["db"]["query"]>>().toEqualTypeOf<"withIndex">();
    expectTypeOf<Parameters<typeof watchTasksInDb>[0]>().toEqualTypeOf<DbQueryCtx>();
    expectTypeOf<Parameters<typeof registerMachineInDb>[0]>().toEqualTypeOf<DbMutationCtx>();
    expectTypeOf<Parameters<typeof heartbeatMachineInDb>[0]>().toEqualTypeOf<DbMutationCtx>();
    expectTypeOf<Parameters<typeof drainMachineInDb>[0]>().toEqualTypeOf<DbMutationCtx>();
    expectTypeOf<Parameters<typeof unregisterMachineInDb>[0]>().toEqualTypeOf<DbMutationCtx>();
    expectTypeOf<Parameters<typeof claimTaskInDb>[0]>().toEqualTypeOf<DbMutationCtx>();
    expectTypeOf<Parameters<typeof renewLeaseInDb>[0]>().toEqualTypeOf<DbMutationCtx>();
    expectTypeOf<Parameters<typeof completeTaskInDb>[0]>().toEqualTypeOf<DbMutationCtx>();
    expectTypeOf<Parameters<typeof failTaskInDb>[0]>().toEqualTypeOf<DbMutationCtx>();
  });
});
