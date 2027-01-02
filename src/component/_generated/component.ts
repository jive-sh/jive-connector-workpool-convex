/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    connection: {
      clearGrants: FunctionReference<
        "mutation",
        "internal",
        { limit?: number },
        { deleted: number; done: boolean },
        Name
      >;
      completeSetupStep: FunctionReference<
        "action",
        "internal",
        {
          connection: string;
          organization: string;
          sshPublicKey?: string;
          step: string;
        },
        | { status: "completed" }
        | { status: "missing" }
        | { reason: string; status: "refused" },
        Name
      >;
      configurePasskeySigner: FunctionReference<
        "mutation",
        "internal",
        { key: string; organization: string; signer: string },
        null,
        Name
      >;
      connect: FunctionReference<
        "action",
        "internal",
        {
          blob: string;
          method?: string;
          organization: string;
          reach: Array<string>;
          requested: Array<{ provider: string; resourceType: string }>;
        },
        | {
            account: { id: string; name: string };
            connection: string;
            previousNotEnded?: string;
            status: "connected";
          }
        | { reason: string; status: "refused" },
        Name
      >;
      disconnect: FunctionReference<
        "action",
        "internal",
        {
          connection: string;
          forgetUnreadable?: boolean;
          organization: string;
        },
        | { notEnded?: string; status: "disconnected" }
        | { status: "missing" }
        | { reason: string; status: "refused" },
        Name
      >;
      exportSealed: FunctionReference<
        "query",
        "internal",
        { connection: string; organization: string },
        {
          account: { id: string; name: string };
          expiresAt: number | null;
          keyVersion: number;
          organization: string;
          reach: Array<string>;
          refreshable: boolean;
          resources: Array<{ provider: string; resourceType: string }>;
          sealed: string;
          system: string;
          uses?: Array<{ organization: string; reach: Array<string> }>;
        } | null,
        Name
      >;
      forOrganization: FunctionReference<
        "query",
        "internal",
        { organization: string },
        Array<{
          account: { id: string; name: string };
          connection: string;
          expiresAt: number | null;
          method?: string;
          resources: Array<{ provider: string; resourceType: string }>;
          setup: Array<
            | {
                _tag: "OrganizationPasskey";
                completedAt?: number;
                instructions: string;
                rpId: string;
                signerConfigured: boolean;
                step: string;
                url?: string;
              }
            | {
                _tag: "OrganizationSshKey";
                canAutomate?: boolean;
                completedAt?: number;
                instructions: string;
                keyTitle: string;
                sshPublicKey?: string;
                step: string;
                url?: string;
              }
          >;
          status:
            | { _tag: "Connected" }
            | { _tag: "SetupIncomplete"; missing: Array<string> }
            | { _tag: "SignInExpired" };
        }>,
        Name
      >;
      importSealed: FunctionReference<
        "action",
        "internal",
        {
          account: { id: string; name: string };
          expiresAt: number | null;
          fromSystem: string;
          keyVersion: number;
          method?: string;
          organization: string;
          reach: Array<string>;
          refreshable: boolean;
          resources: Array<{ provider: string; resourceType: string }>;
          sealed: string;
          uses?: Array<{ organization: string; reach: Array<string> }>;
        },
        | {
            account: { id: string; name: string };
            connection: string;
            previousNotEnded?: string;
            status: "connected";
          }
        | { reason: string; status: "refused" },
        Name
      >;
      issue: FunctionReference<
        "action",
        "internal",
        {
          connection: string;
          grant: { instance: string; permission: string; resourceType: string };
          job: {
            environment: string | null;
            idToken: string | null;
            repository: { id: string; name: string; owner: string };
            step: "context" | "build" | "deploy";
          };
          organization: string;
        },
        | {
            expiresAt: number | null;
            status: "issued";
            variables: Record<string, string>;
          }
        | { reason: string; status: "unavailable" }
        | { reason: string; status: "refused" },
        Name
      >;
      ofOrganization: FunctionReference<
        "query",
        "internal",
        { organization: string },
        | { connection: string; status: "connected" }
        | { status: "missing" }
        | { reason: string; status: "refused" },
        Name
      >;
      options: FunctionReference<
        "query",
        "internal",
        {},
        Array<{
          canonicalType?: string;
          description: string;
          deviceCodeHasUserCode?: boolean;
          id: string;
          inputs: Array<{
            description?: string;
            file?: boolean;
            input:
              { _tag: "FreeText" } | { _tag: "Choice"; options: Array<string> };
            label?: string;
            multiline?: boolean;
            name: string;
            optional?: boolean;
            secret?: boolean;
          }>;
          instructions?: string;
          label: string;
          setupSteps?: Array<
            | {
                _tag: "OrganizationPasskey";
                methods?: Array<string>;
                rpId: string;
                step: string;
              }
            | {
                _tag: "OrganizationSshKey";
                canAutomate?: boolean;
                host?: string;
                methods?: Array<string>;
                step: string;
              }
          >;
          signInHost?: string;
          steps: Array<{ kind: "device-code" | "oauth-pkce" | "done" }>;
        }>,
        Name
      >;
      pollSetupStep: FunctionReference<
        "action",
        "internal",
        {
          connection: string;
          organization: string;
          requestId: string;
          sshPublicKey?: string;
          step: string;
        },
        | {
            requestId: string;
            status: "waiting";
            step:
              | {
                  expiresAt: number;
                  kind: "device-code";
                  pollAfterMs: number;
                  userCode: string;
                  verificationUrl: string;
                  verificationUrlComplete?: string;
                }
              | {
                  authorizationUrl: string;
                  expiresAt: number;
                  kind: "oauth-pkce";
                  pollAfterMs: number;
                };
          }
        | { status: "completed" }
        | { status: "missing" }
        | { reason: string; status: "refused" },
        Name
      >;
      request: FunctionReference<
        "query",
        "internal",
        {
          method?: string;
          replacing?: { connection: string; organization: string };
          requested: Array<{ provider: string; resourceType: string }>;
        },
        | {
            request: {
              parameters: Record<string, string>;
              scopes: Array<string>;
            };
            status: "ready";
            warning: string;
          }
        | { reason: string; status: "refused" },
        Name
      >;
      schema: FunctionReference<
        "query",
        "internal",
        {},
        Array<{
          provider: string;
          resourceTypes: Array<{
            changes: any;
            description: string;
            events?: Array<{ description: string; name: string; payload: any }>;
            idParts?: Array<string>;
            label: string;
            module: string;
            name: string;
            operations: Array<{
              args: Record<string, { fieldType: any; optional: boolean }>;
              authorizeAt?: "createdIn";
              execution?: "action" | "mutation" | "query";
              idArguments: Array<{
                argument: string;
                permission: string;
                resourceType: string;
              }>;
              name: string;
              requires: string;
              returns: any;
              watchable?: boolean;
            }>;
            parent: any;
            permissionCapabilities?: Record<string, Array<string>>;
            permissions: Array<string>;
            requires: {
              create: string;
              get: string;
              list: string;
              remove: string;
              update: string;
            };
            resource: any;
            setup?: {
              args: Record<string, { fieldType: any; optional: boolean }>;
              authorizeAt?: "createdIn";
              requires: string;
              resourceArguments: Array<{
                argument: string;
                optional: boolean;
                provider: string;
                resourceType: string;
              }>;
              returns: any;
            };
            spec: any;
          }>;
        }>,
        Name
      >;
      setupSteps: FunctionReference<
        "query",
        "internal",
        {},
        Array<
          | {
              _tag: "OrganizationPasskey";
              methods?: Array<string>;
              rpId: string;
              step: string;
            }
          | {
              _tag: "OrganizationSshKey";
              canAutomate?: boolean;
              host?: string;
              methods?: Array<string>;
              step: string;
            }
        >,
        Name
      >;
      startSetupStep: FunctionReference<
        "action",
        "internal",
        {
          connection: string;
          organization: string;
          sshPublicKey?: string;
          step: string;
        },
        | {
            requestId: string;
            status: "waiting";
            step:
              | {
                  expiresAt: number;
                  kind: "device-code";
                  pollAfterMs: number;
                  userCode: string;
                  verificationUrl: string;
                  verificationUrlComplete?: string;
                }
              | {
                  authorizationUrl: string;
                  expiresAt: number;
                  kind: "oauth-pkce";
                  pollAfterMs: number;
                };
          }
        | { status: "completed" }
        | { status: "missing" }
        | { reason: string; status: "refused" },
        Name
      >;
      status: FunctionReference<
        "query",
        "internal",
        { connection: string; organization: string },
        | {
            account: { id: string; name: string };
            expiresAt: number | null;
            status: "connected";
          }
        | { status: "missing" },
        Name
      >;
      types: FunctionReference<
        "query",
        "internal",
        {},
        Array<{ permissions: Array<string>; provider: string; type: string }>,
        Name
      >;
    };
    machines: {
      create: FunctionReference<
        "action",
        "internal",
        {
          connection: string;
          organization: string;
          spec: {
            accountId?: string;
            capabilities: {
              labels: Record<string, string>;
              models: Array<{ model: string; provider: string; tier?: string }>;
              tools: Array<string>;
              workflows: Array<string>;
            };
            deviceId: string;
            hostKind: "local" | "kubernetes" | "digitalocean" | "other";
            maxConcurrent: number;
            owner: string;
            pool: string;
            warmKeys?: Array<string>;
          };
        },
        | {
            resource: {
              accountId: string | null;
              activeCount: number;
              assignedCount: number;
              capabilities: {
                labels: Record<string, string>;
                models: Array<{
                  model: string;
                  provider: string;
                  tier?: string;
                }>;
                tools: Array<string>;
                workflows: Array<string>;
              };
              deviceId: string;
              expiresAt: number;
              hasFreeSlot: boolean;
              hostKind: "local" | "kubernetes" | "digitalocean" | "other";
              id: string;
              lastAssignedAt: number;
              lastHeartbeatAt: number;
              maxConcurrent: number;
              ownerHolder: string;
              pool: string;
              status: "online" | "draining" | "offline";
              warmKeys: Array<string>;
            };
            status: "ready";
          }
        | { retryAfterSeconds: number; status: "inProgress" }
        | { reason: string; status: "personNeeded"; url: string }
        | {
            passkeyId?: string;
            reason: string;
            rpId: string;
            status: "passkeyApproval";
            url: string;
          }
        | { reason: string; status: "refused" },
        Name
      >;
      drain: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          connection: string;
          id: string;
          organization: string;
          owner: string;
        },
        | {
            machine: {
              accountId: string | null;
              activeCount: number;
              assignedCount: number;
              capabilities: {
                labels: Record<string, string>;
                models: Array<{
                  model: string;
                  provider: string;
                  tier?: string;
                }>;
                tools: Array<string>;
                workflows: Array<string>;
              };
              deviceId: string;
              expiresAt: number;
              hasFreeSlot: boolean;
              hostKind: "local" | "kubernetes" | "digitalocean" | "other";
              id: string;
              lastAssignedAt: number;
              lastHeartbeatAt: number;
              maxConcurrent: number;
              ownerHolder: string;
              pool: string;
              status: "online" | "draining" | "offline";
              warmKeys: Array<string>;
            };
            status: "draining";
          }
        | { reason: string; status: "refused" },
        Name
      >;
      get: FunctionReference<
        "action",
        "internal",
        { connection: string; id: string; organization: string },
        | {
            resource: {
              accountId: string | null;
              activeCount: number;
              assignedCount: number;
              capabilities: {
                labels: Record<string, string>;
                models: Array<{
                  model: string;
                  provider: string;
                  tier?: string;
                }>;
                tools: Array<string>;
                workflows: Array<string>;
              };
              deviceId: string;
              expiresAt: number;
              hasFreeSlot: boolean;
              hostKind: "local" | "kubernetes" | "digitalocean" | "other";
              id: string;
              lastAssignedAt: number;
              lastHeartbeatAt: number;
              maxConcurrent: number;
              ownerHolder: string;
              pool: string;
              status: "online" | "draining" | "offline";
              warmKeys: Array<string>;
            };
            status: "found";
          }
        | { status: "missing" }
        | { reason: string; status: "refused" },
        Name
      >;
      heartbeat: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          capabilities?: {
            labels: Record<string, string>;
            models: Array<{ model: string; provider: string; tier?: string }>;
            tools: Array<string>;
            workflows: Array<string>;
          };
          connection: string;
          hostKind?: "local" | "kubernetes" | "digitalocean" | "other";
          id: string;
          maxConcurrent?: number;
          organization: string;
          owner: string;
          status?: "online" | "draining" | "offline";
          warmKeys?: Array<string>;
        },
        | {
            assignedTaskIds: Array<string>;
            machine: {
              accountId: string | null;
              activeCount: number;
              assignedCount: number;
              capabilities: {
                labels: Record<string, string>;
                models: Array<{
                  model: string;
                  provider: string;
                  tier?: string;
                }>;
                tools: Array<string>;
                workflows: Array<string>;
              };
              deviceId: string;
              expiresAt: number;
              hasFreeSlot: boolean;
              hostKind: "local" | "kubernetes" | "digitalocean" | "other";
              id: string;
              lastAssignedAt: number;
              lastHeartbeatAt: number;
              maxConcurrent: number;
              ownerHolder: string;
              pool: string;
              status: "online" | "draining" | "offline";
              warmKeys: Array<string>;
            };
            status: "ok";
          }
        | { reason: string; status: "refused" },
        Name
      >;
      list: FunctionReference<
        "action",
        "internal",
        {
          connection: string;
          organization: string;
          parent: {
            limit?: number;
            pool: string;
            status?: "online" | "draining" | "offline";
          };
        },
        | {
            resources: Array<{
              accountId: string | null;
              activeCount: number;
              assignedCount: number;
              capabilities: {
                labels: Record<string, string>;
                models: Array<{
                  model: string;
                  provider: string;
                  tier?: string;
                }>;
                tools: Array<string>;
                workflows: Array<string>;
              };
              deviceId: string;
              expiresAt: number;
              hasFreeSlot: boolean;
              hostKind: "local" | "kubernetes" | "digitalocean" | "other";
              id: string;
              lastAssignedAt: number;
              lastHeartbeatAt: number;
              maxConcurrent: number;
              ownerHolder: string;
              pool: string;
              status: "online" | "draining" | "offline";
              warmKeys: Array<string>;
            }>;
            status: "listed";
          }
        | { reason: string; status: "refused" },
        Name
      >;
      register: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          capabilities: {
            labels: Record<string, string>;
            models: Array<{ model: string; provider: string; tier?: string }>;
            tools: Array<string>;
            workflows: Array<string>;
          };
          connection: string;
          deviceId: string;
          hostKind: "local" | "kubernetes" | "digitalocean" | "other";
          id: string;
          maxConcurrent: number;
          organization: string;
          owner: string;
          warmKeys?: Array<string>;
        },
        | {
            assignedTaskIds: Array<string>;
            machine: {
              accountId: string | null;
              activeCount: number;
              assignedCount: number;
              capabilities: {
                labels: Record<string, string>;
                models: Array<{
                  model: string;
                  provider: string;
                  tier?: string;
                }>;
                tools: Array<string>;
                workflows: Array<string>;
              };
              deviceId: string;
              expiresAt: number;
              hasFreeSlot: boolean;
              hostKind: "local" | "kubernetes" | "digitalocean" | "other";
              id: string;
              lastAssignedAt: number;
              lastHeartbeatAt: number;
              maxConcurrent: number;
              ownerHolder: string;
              pool: string;
              status: "online" | "draining" | "offline";
              warmKeys: Array<string>;
            };
            status: "registered";
          }
        | { reason: string; status: "refused" },
        Name
      >;
      remove: FunctionReference<
        "action",
        "internal",
        { connection: string; id: string; organization: string },
        | { status: "removed" }
        | { status: "missing" }
        | { reason: string; status: "personNeeded"; url: string }
        | { reason: string; status: "refused" },
        Name
      >;
      resolve: FunctionReference<
        "action",
        "internal",
        { connection: string; name: string; organization: string },
        | { immutableId: string; status: "resolved" }
        | { status: "not_found" }
        | { reason: string; status: "refused" },
        Name
      >;
      unregister: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          connection: string;
          id: string;
          organization: string;
          owner: string;
        },
        | {
            machine: {
              accountId: string | null;
              activeCount: number;
              assignedCount: number;
              capabilities: {
                labels: Record<string, string>;
                models: Array<{
                  model: string;
                  provider: string;
                  tier?: string;
                }>;
                tools: Array<string>;
                workflows: Array<string>;
              };
              deviceId: string;
              expiresAt: number;
              hasFreeSlot: boolean;
              hostKind: "local" | "kubernetes" | "digitalocean" | "other";
              id: string;
              lastAssignedAt: number;
              lastHeartbeatAt: number;
              maxConcurrent: number;
              ownerHolder: string;
              pool: string;
              status: "online" | "draining" | "offline";
              warmKeys: Array<string>;
            };
            reassignedTaskIds: Array<string>;
            status: "offline";
          }
        | { reason: string; status: "refused" },
        Name
      >;
      update: FunctionReference<
        "action",
        "internal",
        {
          changes: {
            capabilities?: {
              labels: Record<string, string>;
              models: Array<{ model: string; provider: string; tier?: string }>;
              tools: Array<string>;
              workflows: Array<string>;
            };
            maxConcurrent?: number;
            status?: "online" | "draining" | "offline";
            warmKeys?: Array<string>;
          };
          connection: string;
          id: string;
          organization: string;
        },
        | {
            resource: {
              accountId: string | null;
              activeCount: number;
              assignedCount: number;
              capabilities: {
                labels: Record<string, string>;
                models: Array<{
                  model: string;
                  provider: string;
                  tier?: string;
                }>;
                tools: Array<string>;
                workflows: Array<string>;
              };
              deviceId: string;
              expiresAt: number;
              hasFreeSlot: boolean;
              hostKind: "local" | "kubernetes" | "digitalocean" | "other";
              id: string;
              lastAssignedAt: number;
              lastHeartbeatAt: number;
              maxConcurrent: number;
              ownerHolder: string;
              pool: string;
              status: "online" | "draining" | "offline";
              warmKeys: Array<string>;
            };
            status: "ready";
          }
        | { retryAfterSeconds: number; status: "inProgress" }
        | { reason: string; status: "personNeeded"; url: string }
        | {
            passkeyId?: string;
            reason: string;
            rpId: string;
            status: "passkeyApproval";
            url: string;
          }
        | { reason: string; status: "refused" }
        | { status: "missing" },
        Name
      >;
    };
    pools: {
      create: FunctionReference<
        "action",
        "internal",
        {
          connection: string;
          organization: string;
          spec: {
            claimTimeoutMs?: number;
            defaultLeaseMs?: number;
            heartbeatTtlMs?: number;
            pool: string;
          };
        },
        | {
            resource: {
              claimTimeoutMs: number;
              createdAt: number;
              defaultLeaseMs: number;
              heartbeatTtlMs: number;
              id: string;
              pool: string;
              updatedAt: number;
            };
            status: "ready";
          }
        | { retryAfterSeconds: number; status: "inProgress" }
        | { reason: string; status: "personNeeded"; url: string }
        | {
            passkeyId?: string;
            reason: string;
            rpId: string;
            status: "passkeyApproval";
            url: string;
          }
        | { reason: string; status: "refused" },
        Name
      >;
      get: FunctionReference<
        "action",
        "internal",
        { connection: string; id: string; organization: string },
        | {
            resource: {
              claimTimeoutMs: number;
              createdAt: number;
              defaultLeaseMs: number;
              heartbeatTtlMs: number;
              id: string;
              pool: string;
              updatedAt: number;
            };
            status: "found";
          }
        | { status: "missing" }
        | { reason: string; status: "refused" },
        Name
      >;
      list: FunctionReference<
        "action",
        "internal",
        { connection: string; organization: string; parent: {} },
        | {
            resources: Array<{
              claimTimeoutMs: number;
              createdAt: number;
              defaultLeaseMs: number;
              heartbeatTtlMs: number;
              id: string;
              pool: string;
              updatedAt: number;
            }>;
            status: "listed";
          }
        | { reason: string; status: "refused" },
        Name
      >;
      remove: FunctionReference<
        "action",
        "internal",
        { connection: string; id: string; organization: string },
        | { status: "removed" }
        | { status: "missing" }
        | { reason: string; status: "personNeeded"; url: string }
        | { reason: string; status: "refused" },
        Name
      >;
      resolve: FunctionReference<
        "action",
        "internal",
        { connection: string; name: string; organization: string },
        | { immutableId: string; status: "resolved" }
        | { status: "not_found" }
        | { reason: string; status: "refused" },
        Name
      >;
      update: FunctionReference<
        "action",
        "internal",
        {
          changes: {
            claimTimeoutMs?: number;
            defaultLeaseMs?: number;
            heartbeatTtlMs?: number;
          };
          connection: string;
          id: string;
          organization: string;
        },
        | {
            resource: {
              claimTimeoutMs: number;
              createdAt: number;
              defaultLeaseMs: number;
              heartbeatTtlMs: number;
              id: string;
              pool: string;
              updatedAt: number;
            };
            status: "ready";
          }
        | { retryAfterSeconds: number; status: "inProgress" }
        | { reason: string; status: "personNeeded"; url: string }
        | {
            passkeyId?: string;
            reason: string;
            rpId: string;
            status: "passkeyApproval";
            url: string;
          }
        | { reason: string; status: "refused" }
        | { status: "missing" },
        Name
      >;
    };
    tasks: {
      cancel: FunctionReference<
        "mutation",
        "internal",
        {
          connection: string;
          id: string;
          organization: string;
          reason?: string;
        },
        | {
            nextAssignedTaskId: string | null;
            status: "cancelled";
            task: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
          }
        | { reason: string; status: "refused" },
        Name
      >;
      claim: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          connection: string;
          deviceId: string;
          id: string;
          leaseMs?: number;
          organization: string;
          owner: string;
        },
        | {
            status: "claimed";
            task: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
          }
        | { reason: string; status: "notAssigned" }
        | { reason: string; status: "refused" },
        Name
      >;
      complete: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          connection: string;
          deviceId: string;
          id: string;
          organization: string;
          outcome: {
            endState?: string;
            error?: string;
            output?: string;
            retryable?: boolean;
            spend?: Record<string, number>;
          };
          owner: string;
          warmKeys?: Array<string>;
        },
        | {
            nextAssignedTaskId: string | null;
            status: "completed";
            task: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
          }
        | { reason: string; status: "refused" },
        Name
      >;
      create: FunctionReference<
        "action",
        "internal",
        {
          connection: string;
          organization: string;
          spec: {
            affinityKey?: string;
            claimTimeoutMs?: number;
            flowId: string;
            leaseMs?: number;
            maxAttempts?: number;
            payload?: string;
            pool: string;
            priority?: number;
            requirements?: {
              labels?: Record<string, string>;
              model?: { model: string; provider: string };
              tools?: Array<string>;
              workflow?: string;
            };
            step: string;
            taskId: string;
            workflow: string;
          };
        },
        | {
            resource: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
            status: "ready";
          }
        | { retryAfterSeconds: number; status: "inProgress" }
        | { reason: string; status: "personNeeded"; url: string }
        | {
            passkeyId?: string;
            reason: string;
            rpId: string;
            status: "passkeyApproval";
            url: string;
          }
        | { reason: string; status: "refused" },
        Name
      >;
      enqueue: FunctionReference<
        "mutation",
        "internal",
        {
          connection: string;
          id: string;
          organization: string;
          spec: {
            affinityKey?: string;
            claimTimeoutMs?: number;
            flowId: string;
            leaseMs?: number;
            maxAttempts?: number;
            payload?: string;
            pool: string;
            priority?: number;
            requirements?: {
              labels?: Record<string, string>;
              model?: { model: string; provider: string };
              tools?: Array<string>;
              workflow?: string;
            };
            step: string;
            taskId: string;
            workflow: string;
          };
        },
        | {
            status: "enqueued";
            task: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
          }
        | { reason: string; status: "refused" },
        Name
      >;
      fail: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          connection: string;
          deviceId: string;
          error: string;
          id: string;
          organization: string;
          owner: string;
          retryable?: boolean;
          spend?: Record<string, number>;
        },
        | {
            nextAssignedTaskId: string | null;
            status: "requeued" | "failed";
            task: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
          }
        | { reason: string; status: "refused" },
        Name
      >;
      get: FunctionReference<
        "action",
        "internal",
        { connection: string; id: string; organization: string },
        | {
            resource: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
            status: "found";
          }
        | { status: "missing" }
        | { reason: string; status: "refused" },
        Name
      >;
      list: FunctionReference<
        "action",
        "internal",
        {
          connection: string;
          organization: string;
          parent: {
            limit?: number;
            pool: string;
            status?:
              | "queued"
              | "assigned"
              | "running"
              | "completed"
              | "failed"
              | "cancelled";
          };
        },
        | {
            resources: Array<{
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            }>;
            status: "listed";
          }
        | { reason: string; status: "refused" },
        Name
      >;
      reassignExpired: FunctionReference<
        "mutation",
        "internal",
        {
          connection: string;
          id: string;
          limit?: number;
          now?: number;
          organization: string;
        },
        | {
            expiredClaims: number;
            expiredLeases: number;
            markedOffline: number;
            reassigned: number;
          }
        | { reason: string; status: "refused" },
        Name
      >;
      remove: FunctionReference<
        "action",
        "internal",
        { connection: string; id: string; organization: string },
        | { status: "removed" }
        | { status: "missing" }
        | { reason: string; status: "personNeeded"; url: string }
        | { reason: string; status: "refused" },
        Name
      >;
      renewLease: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          connection: string;
          deviceId: string;
          id: string;
          leaseMs?: number;
          organization: string;
          owner: string;
        },
        | {
            status: "renewed";
            task: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
          }
        | { reason: string; status: "lostLease" }
        | { reason: string; status: "refused" },
        Name
      >;
      resolve: FunctionReference<
        "action",
        "internal",
        { connection: string; name: string; organization: string },
        | { immutableId: string; status: "resolved" }
        | { status: "not_found" }
        | { reason: string; status: "refused" },
        Name
      >;
      update: FunctionReference<
        "action",
        "internal",
        {
          changes: {
            priority?: number;
            requirements?: {
              labels?: Record<string, string>;
              model?: { model: string; provider: string };
              tools?: Array<string>;
              workflow?: string;
            };
          };
          connection: string;
          id: string;
          organization: string;
        },
        | {
            resource: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
            status: "ready";
          }
        | { retryAfterSeconds: number; status: "inProgress" }
        | { reason: string; status: "personNeeded"; url: string }
        | {
            passkeyId?: string;
            reason: string;
            rpId: string;
            status: "passkeyApproval";
            url: string;
          }
        | { reason: string; status: "refused" }
        | { status: "missing" },
        Name
      >;
      watch: FunctionReference<
        "query",
        "internal",
        {
          accountId?: string;
          connection: string;
          deviceId: string;
          id: string;
          limit?: number;
          organization: string;
          owner: string;
        },
        | {
            status: "assigned";
            tasks: Array<{
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            }>;
          }
        | { reason: string; status: "refused" },
        Name
      >;
    };
    workpool: {
      cancelTask: FunctionReference<
        "mutation",
        "internal",
        {
          now?: number;
          organization: string;
          pool: string;
          reason?: string;
          taskId: string;
        },
        {
          nextAssignedTaskId: string | null;
          task: {
            affinityKey: string | null;
            assignedAccountId: string | null;
            assignedAt: number | null;
            assignedDeviceId: string | null;
            assignedOwnerHolder: string | null;
            attempt: number;
            claimDeadlineAt: number | null;
            claimedAt: number | null;
            completedAt: number | null;
            createdAt: number;
            flowId: string;
            id: string;
            leaseDeadlineAt: number | null;
            maxAttempts: number;
            outcome: {
              endState?: string;
              error?: string;
              output?: string;
              retryable?: boolean;
              spend?: Record<string, number>;
            } | null;
            payload: string | null;
            pool: string;
            priority: number;
            requirements: {
              labels?: Record<string, string>;
              model?: { model: string; provider: string };
              tools?: Array<string>;
              workflow?: string;
            };
            status:
              | "queued"
              | "assigned"
              | "running"
              | "completed"
              | "failed"
              | "cancelled";
            step: string;
            taskId: string;
            updatedAt: number;
            workflow: string;
          };
        },
        Name
      >;
      claimTask: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          deviceId: string;
          leaseMs?: number;
          now?: number;
          organization: string;
          ownerHolder: string;
          pool: string;
          taskId: string;
        },
        | {
            status: "claimed";
            task: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
          }
        | { reason: string; status: "notAssigned" },
        Name
      >;
      completeTask: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          deviceId: string;
          now?: number;
          organization: string;
          outcome: {
            endState?: string;
            error?: string;
            output?: string;
            retryable?: boolean;
            spend?: Record<string, number>;
          };
          ownerHolder: string;
          pool: string;
          taskId: string;
          warmKeys?: Array<string>;
        },
        {
          nextAssignedTaskId: string | null;
          task: {
            affinityKey: string | null;
            assignedAccountId: string | null;
            assignedAt: number | null;
            assignedDeviceId: string | null;
            assignedOwnerHolder: string | null;
            attempt: number;
            claimDeadlineAt: number | null;
            claimedAt: number | null;
            completedAt: number | null;
            createdAt: number;
            flowId: string;
            id: string;
            leaseDeadlineAt: number | null;
            maxAttempts: number;
            outcome: {
              endState?: string;
              error?: string;
              output?: string;
              retryable?: boolean;
              spend?: Record<string, number>;
            } | null;
            payload: string | null;
            pool: string;
            priority: number;
            requirements: {
              labels?: Record<string, string>;
              model?: { model: string; provider: string };
              tools?: Array<string>;
              workflow?: string;
            };
            status:
              | "queued"
              | "assigned"
              | "running"
              | "completed"
              | "failed"
              | "cancelled";
            step: string;
            taskId: string;
            updatedAt: number;
            workflow: string;
          };
        },
        Name
      >;
      createPool: FunctionReference<
        "mutation",
        "internal",
        {
          claimTimeoutMs?: number;
          defaultLeaseMs?: number;
          heartbeatTtlMs?: number;
          now?: number;
          organization: string;
          pool: string;
        },
        {
          claimTimeoutMs: number;
          createdAt: number;
          defaultLeaseMs: number;
          heartbeatTtlMs: number;
          id: string;
          pool: string;
          updatedAt: number;
        },
        Name
      >;
      drainMachine: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          deviceId: string;
          now?: number;
          organization: string;
          ownerHolder: string;
          pool: string;
        },
        {
          accountId: string | null;
          activeCount: number;
          assignedCount: number;
          capabilities: {
            labels: Record<string, string>;
            models: Array<{ model: string; provider: string; tier?: string }>;
            tools: Array<string>;
            workflows: Array<string>;
          };
          deviceId: string;
          expiresAt: number;
          hasFreeSlot: boolean;
          hostKind: "local" | "kubernetes" | "digitalocean" | "other";
          id: string;
          lastAssignedAt: number;
          lastHeartbeatAt: number;
          maxConcurrent: number;
          ownerHolder: string;
          pool: string;
          status: "online" | "draining" | "offline";
          warmKeys: Array<string>;
        },
        Name
      >;
      enqueueTask: FunctionReference<
        "mutation",
        "internal",
        {
          now?: number;
          organization: string;
          spec: {
            affinityKey?: string;
            claimTimeoutMs?: number;
            flowId: string;
            leaseMs?: number;
            maxAttempts?: number;
            payload?: string;
            pool: string;
            priority?: number;
            requirements?: {
              labels?: Record<string, string>;
              model?: { model: string; provider: string };
              tools?: Array<string>;
              workflow?: string;
            };
            step: string;
            taskId: string;
            workflow: string;
          };
        },
        {
          task: {
            affinityKey: string | null;
            assignedAccountId: string | null;
            assignedAt: number | null;
            assignedDeviceId: string | null;
            assignedOwnerHolder: string | null;
            attempt: number;
            claimDeadlineAt: number | null;
            claimedAt: number | null;
            completedAt: number | null;
            createdAt: number;
            flowId: string;
            id: string;
            leaseDeadlineAt: number | null;
            maxAttempts: number;
            outcome: {
              endState?: string;
              error?: string;
              output?: string;
              retryable?: boolean;
              spend?: Record<string, number>;
            } | null;
            payload: string | null;
            pool: string;
            priority: number;
            requirements: {
              labels?: Record<string, string>;
              model?: { model: string; provider: string };
              tools?: Array<string>;
              workflow?: string;
            };
            status:
              | "queued"
              | "assigned"
              | "running"
              | "completed"
              | "failed"
              | "cancelled";
            step: string;
            taskId: string;
            updatedAt: number;
            workflow: string;
          };
        },
        Name
      >;
      failTask: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          deviceId: string;
          error: string;
          now?: number;
          organization: string;
          ownerHolder: string;
          pool: string;
          retryable?: boolean;
          spend?: Record<string, number>;
          taskId: string;
        },
        {
          nextAssignedTaskId: string | null;
          status: "requeued" | "failed";
          task: {
            affinityKey: string | null;
            assignedAccountId: string | null;
            assignedAt: number | null;
            assignedDeviceId: string | null;
            assignedOwnerHolder: string | null;
            attempt: number;
            claimDeadlineAt: number | null;
            claimedAt: number | null;
            completedAt: number | null;
            createdAt: number;
            flowId: string;
            id: string;
            leaseDeadlineAt: number | null;
            maxAttempts: number;
            outcome: {
              endState?: string;
              error?: string;
              output?: string;
              retryable?: boolean;
              spend?: Record<string, number>;
            } | null;
            payload: string | null;
            pool: string;
            priority: number;
            requirements: {
              labels?: Record<string, string>;
              model?: { model: string; provider: string };
              tools?: Array<string>;
              workflow?: string;
            };
            status:
              | "queued"
              | "assigned"
              | "running"
              | "completed"
              | "failed"
              | "cancelled";
            step: string;
            taskId: string;
            updatedAt: number;
            workflow: string;
          };
        },
        Name
      >;
      getMachine: FunctionReference<
        "query",
        "internal",
        { deviceId: string; organization: string; pool: string },
        | {
            resource: {
              accountId: string | null;
              activeCount: number;
              assignedCount: number;
              capabilities: {
                labels: Record<string, string>;
                models: Array<{
                  model: string;
                  provider: string;
                  tier?: string;
                }>;
                tools: Array<string>;
                workflows: Array<string>;
              };
              deviceId: string;
              expiresAt: number;
              hasFreeSlot: boolean;
              hostKind: "local" | "kubernetes" | "digitalocean" | "other";
              id: string;
              lastAssignedAt: number;
              lastHeartbeatAt: number;
              maxConcurrent: number;
              ownerHolder: string;
              pool: string;
              status: "online" | "draining" | "offline";
              warmKeys: Array<string>;
            };
            status: "found";
          }
        | { status: "missing" },
        Name
      >;
      getPool: FunctionReference<
        "query",
        "internal",
        { organization: string; pool: string },
        | {
            resource: {
              claimTimeoutMs: number;
              createdAt: number;
              defaultLeaseMs: number;
              heartbeatTtlMs: number;
              id: string;
              pool: string;
              updatedAt: number;
            };
            status: "found";
          }
        | { status: "missing" },
        Name
      >;
      getTask: FunctionReference<
        "query",
        "internal",
        { organization: string; pool: string; taskId: string },
        | {
            resource: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
            status: "found";
          }
        | { status: "missing" },
        Name
      >;
      heartbeatMachine: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          capabilities?: {
            labels: Record<string, string>;
            models: Array<{ model: string; provider: string; tier?: string }>;
            tools: Array<string>;
            workflows: Array<string>;
          };
          deviceId: string;
          hostKind?: "local" | "kubernetes" | "digitalocean" | "other";
          maxConcurrent?: number;
          now?: number;
          organization: string;
          ownerHolder: string;
          pool: string;
          status?: "online" | "draining" | "offline";
          warmKeys?: Array<string>;
        },
        {
          assignedTaskIds: Array<string>;
          machine: {
            accountId: string | null;
            activeCount: number;
            assignedCount: number;
            capabilities: {
              labels: Record<string, string>;
              models: Array<{ model: string; provider: string; tier?: string }>;
              tools: Array<string>;
              workflows: Array<string>;
            };
            deviceId: string;
            expiresAt: number;
            hasFreeSlot: boolean;
            hostKind: "local" | "kubernetes" | "digitalocean" | "other";
            id: string;
            lastAssignedAt: number;
            lastHeartbeatAt: number;
            maxConcurrent: number;
            ownerHolder: string;
            pool: string;
            status: "online" | "draining" | "offline";
            warmKeys: Array<string>;
          };
        },
        Name
      >;
      listMachines: FunctionReference<
        "query",
        "internal",
        {
          limit?: number;
          organization: string;
          pool: string;
          status?: "online" | "draining" | "offline";
        },
        Array<{
          accountId: string | null;
          activeCount: number;
          assignedCount: number;
          capabilities: {
            labels: Record<string, string>;
            models: Array<{ model: string; provider: string; tier?: string }>;
            tools: Array<string>;
            workflows: Array<string>;
          };
          deviceId: string;
          expiresAt: number;
          hasFreeSlot: boolean;
          hostKind: "local" | "kubernetes" | "digitalocean" | "other";
          id: string;
          lastAssignedAt: number;
          lastHeartbeatAt: number;
          maxConcurrent: number;
          ownerHolder: string;
          pool: string;
          status: "online" | "draining" | "offline";
          warmKeys: Array<string>;
        }>,
        Name
      >;
      listPools: FunctionReference<
        "query",
        "internal",
        { limit?: number; organization: string },
        Array<{
          claimTimeoutMs: number;
          createdAt: number;
          defaultLeaseMs: number;
          heartbeatTtlMs: number;
          id: string;
          pool: string;
          updatedAt: number;
        }>,
        Name
      >;
      listTasks: FunctionReference<
        "query",
        "internal",
        {
          limit?: number;
          organization: string;
          pool: string;
          status?:
            | "queued"
            | "assigned"
            | "running"
            | "completed"
            | "failed"
            | "cancelled";
        },
        Array<{
          affinityKey: string | null;
          assignedAccountId: string | null;
          assignedAt: number | null;
          assignedDeviceId: string | null;
          assignedOwnerHolder: string | null;
          attempt: number;
          claimDeadlineAt: number | null;
          claimedAt: number | null;
          completedAt: number | null;
          createdAt: number;
          flowId: string;
          id: string;
          leaseDeadlineAt: number | null;
          maxAttempts: number;
          outcome: {
            endState?: string;
            error?: string;
            output?: string;
            retryable?: boolean;
            spend?: Record<string, number>;
          } | null;
          payload: string | null;
          pool: string;
          priority: number;
          requirements: {
            labels?: Record<string, string>;
            model?: { model: string; provider: string };
            tools?: Array<string>;
            workflow?: string;
          };
          status:
            | "queued"
            | "assigned"
            | "running"
            | "completed"
            | "failed"
            | "cancelled";
          step: string;
          taskId: string;
          updatedAt: number;
          workflow: string;
        }>,
        Name
      >;
      reassignExpired: FunctionReference<
        "mutation",
        "internal",
        { limit?: number; now?: number; organization: string; pool: string },
        {
          expiredClaims: number;
          expiredLeases: number;
          markedOffline: number;
          reassigned: number;
        },
        Name
      >;
      registerMachine: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          capabilities: {
            labels: Record<string, string>;
            models: Array<{ model: string; provider: string; tier?: string }>;
            tools: Array<string>;
            workflows: Array<string>;
          };
          deviceId: string;
          hostKind: "local" | "kubernetes" | "digitalocean" | "other";
          maxConcurrent: number;
          now?: number;
          organization: string;
          ownerHolder: string;
          pool: string;
          warmKeys?: Array<string>;
        },
        {
          assignedTaskIds: Array<string>;
          machine: {
            accountId: string | null;
            activeCount: number;
            assignedCount: number;
            capabilities: {
              labels: Record<string, string>;
              models: Array<{ model: string; provider: string; tier?: string }>;
              tools: Array<string>;
              workflows: Array<string>;
            };
            deviceId: string;
            expiresAt: number;
            hasFreeSlot: boolean;
            hostKind: "local" | "kubernetes" | "digitalocean" | "other";
            id: string;
            lastAssignedAt: number;
            lastHeartbeatAt: number;
            maxConcurrent: number;
            ownerHolder: string;
            pool: string;
            status: "online" | "draining" | "offline";
            warmKeys: Array<string>;
          };
        },
        Name
      >;
      removeMachineAdmin: FunctionReference<
        "mutation",
        "internal",
        { deviceId: string; organization: string; pool: string },
        boolean,
        Name
      >;
      removePool: FunctionReference<
        "mutation",
        "internal",
        { organization: string; pool: string },
        boolean,
        Name
      >;
      removeTaskAdmin: FunctionReference<
        "mutation",
        "internal",
        { organization: string; pool: string; taskId: string },
        boolean,
        Name
      >;
      renewLease: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          deviceId: string;
          leaseMs?: number;
          now?: number;
          organization: string;
          ownerHolder: string;
          pool: string;
          taskId: string;
        },
        | {
            status: "renewed";
            task: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
          }
        | { reason: string; status: "lostLease" },
        Name
      >;
      unregisterMachine: FunctionReference<
        "mutation",
        "internal",
        {
          accountId?: string;
          deviceId: string;
          now?: number;
          organization: string;
          ownerHolder: string;
          pool: string;
        },
        {
          machine: {
            accountId: string | null;
            activeCount: number;
            assignedCount: number;
            capabilities: {
              labels: Record<string, string>;
              models: Array<{ model: string; provider: string; tier?: string }>;
              tools: Array<string>;
              workflows: Array<string>;
            };
            deviceId: string;
            expiresAt: number;
            hasFreeSlot: boolean;
            hostKind: "local" | "kubernetes" | "digitalocean" | "other";
            id: string;
            lastAssignedAt: number;
            lastHeartbeatAt: number;
            maxConcurrent: number;
            ownerHolder: string;
            pool: string;
            status: "online" | "draining" | "offline";
            warmKeys: Array<string>;
          };
          reassignedTaskIds: Array<string>;
        },
        Name
      >;
      updateMachineAdmin: FunctionReference<
        "mutation",
        "internal",
        {
          capabilities?: {
            labels: Record<string, string>;
            models: Array<{ model: string; provider: string; tier?: string }>;
            tools: Array<string>;
            workflows: Array<string>;
          };
          deviceId: string;
          maxConcurrent?: number;
          now?: number;
          organization: string;
          pool: string;
          status?: "online" | "draining" | "offline";
          warmKeys?: Array<string>;
        },
        | {
            resource: {
              accountId: string | null;
              activeCount: number;
              assignedCount: number;
              capabilities: {
                labels: Record<string, string>;
                models: Array<{
                  model: string;
                  provider: string;
                  tier?: string;
                }>;
                tools: Array<string>;
                workflows: Array<string>;
              };
              deviceId: string;
              expiresAt: number;
              hasFreeSlot: boolean;
              hostKind: "local" | "kubernetes" | "digitalocean" | "other";
              id: string;
              lastAssignedAt: number;
              lastHeartbeatAt: number;
              maxConcurrent: number;
              ownerHolder: string;
              pool: string;
              status: "online" | "draining" | "offline";
              warmKeys: Array<string>;
            };
            status: "ready";
          }
        | { status: "missing" },
        Name
      >;
      updatePool: FunctionReference<
        "mutation",
        "internal",
        {
          claimTimeoutMs?: number;
          defaultLeaseMs?: number;
          heartbeatTtlMs?: number;
          now?: number;
          organization: string;
          pool: string;
        },
        | {
            resource: {
              claimTimeoutMs: number;
              createdAt: number;
              defaultLeaseMs: number;
              heartbeatTtlMs: number;
              id: string;
              pool: string;
              updatedAt: number;
            };
            status: "ready";
          }
        | { status: "missing" },
        Name
      >;
      updateTaskAdmin: FunctionReference<
        "mutation",
        "internal",
        {
          now?: number;
          organization: string;
          pool: string;
          priority?: number;
          requirements?: {
            labels?: Record<string, string>;
            model?: { model: string; provider: string };
            tools?: Array<string>;
            workflow?: string;
          };
          taskId: string;
        },
        | {
            resource: {
              affinityKey: string | null;
              assignedAccountId: string | null;
              assignedAt: number | null;
              assignedDeviceId: string | null;
              assignedOwnerHolder: string | null;
              attempt: number;
              claimDeadlineAt: number | null;
              claimedAt: number | null;
              completedAt: number | null;
              createdAt: number;
              flowId: string;
              id: string;
              leaseDeadlineAt: number | null;
              maxAttempts: number;
              outcome: {
                endState?: string;
                error?: string;
                output?: string;
                retryable?: boolean;
                spend?: Record<string, number>;
              } | null;
              payload: string | null;
              pool: string;
              priority: number;
              requirements: {
                labels?: Record<string, string>;
                model?: { model: string; provider: string };
                tools?: Array<string>;
                workflow?: string;
              };
              status:
                | "queued"
                | "assigned"
                | "running"
                | "completed"
                | "failed"
                | "cancelled";
              step: string;
              taskId: string;
              updatedAt: number;
              workflow: string;
            };
            status: "ready";
          }
        | { status: "missing" },
        Name
      >;
      watchTasks: FunctionReference<
        "query",
        "internal",
        {
          accountId?: string;
          deviceId: string;
          limit?: number;
          organization: string;
          ownerHolder: string;
          pool: string;
        },
        Array<{
          affinityKey: string | null;
          assignedAccountId: string | null;
          assignedAt: number | null;
          assignedDeviceId: string | null;
          assignedOwnerHolder: string | null;
          attempt: number;
          claimDeadlineAt: number | null;
          claimedAt: number | null;
          completedAt: number | null;
          createdAt: number;
          flowId: string;
          id: string;
          leaseDeadlineAt: number | null;
          maxAttempts: number;
          outcome: {
            endState?: string;
            error?: string;
            output?: string;
            retryable?: boolean;
            spend?: Record<string, number>;
          } | null;
          payload: string | null;
          pool: string;
          priority: number;
          requirements: {
            labels?: Record<string, string>;
            model?: { model: string; provider: string };
            tools?: Array<string>;
            workflow?: string;
          };
          status:
            | "queued"
            | "assigned"
            | "running"
            | "completed"
            | "failed"
            | "cancelled";
          step: string;
          taskId: string;
          updatedAt: number;
          workflow: string;
        }>,
        Name
      >;
    };
  };
