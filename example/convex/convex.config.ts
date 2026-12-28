import { defineApp } from "convex/server";
import workpoolConvex from "jive-connector-workpool-convex/convex.config.js";

const app = defineApp();
app.use(workpoolConvex);

export default app;
