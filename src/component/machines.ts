import { connector } from "./connector";

export const { create, get, list, update, remove, register, heartbeat, drain, unregister } = connector.resourceType("machine");
