import { connector } from "./connector";

export const { create, get, list, update, remove, resolve, register, heartbeat, drain, unregister } = connector.resourceType("machine");
