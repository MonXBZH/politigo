// Part 3 of tests/batonqueue.server.test.mjs, in its own process and port (see BQ_PART there).
process.env.BQ_PART="3";
await import("./batonqueue.server.test.mjs");
