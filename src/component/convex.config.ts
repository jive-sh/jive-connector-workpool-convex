import { defineComponent } from "convex/server";

/**
 * Default Convex-native workpool component (`auth: "none"`).
 *
 * Stores all pool, machine, and task state directly inside the organization's Convex deployment with zero external
 * credentials or `CONNECTION_KEY` configuration.
 */
export default defineComponent("workpoolConvex");
