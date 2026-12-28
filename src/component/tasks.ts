import { connector } from "./connector";

export const { create, get, list, update, remove, enqueue, watch, claim, renewLease, complete, fail, cancel, reassignExpired } = connector.resourceType("task");
