import { defineConnector } from "jive-abstract-connector";
import { workpool } from "jive-resource-provider-workpool";
import type { DataModel } from "./_generated/dataModel";
import { workpoolConvexSystem } from "./system";

export const connector: ReturnType<typeof defineConnector<readonly [typeof workpool], never, DataModel>> = defineConnector({
  providers: [workpool],
  system: workpoolConvexSystem,
  requireAccountActivation: () => false,
});
