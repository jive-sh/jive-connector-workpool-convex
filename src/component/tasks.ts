import { connector } from "./connector";

export const { create, get, list, update, remove, resolve, enqueue, watch, claim, renewLease, complete, fail, cancel, reassignExpired } =
  connector.resourceType("task");
