import type { ConnectorIdentity } from "jive-abstract-connector";

/**
 * Identity of the default Convex-native workpool connector.
 *
 * All state lives inside the organization's own Convex component tables with zero external API keys or OAuth
 * credentials required.
 */
export const workpoolConvexIdentity: ConnectorIdentity = {
  system: "workpool-convex",
  name: "Convex Workpool",
  signIn: { _tag: "None" },
  reach: "account",
  passkeySites: [],
};
