#!/usr/bin/env node
import { main } from "../src/cli.mjs";

main().catch((error) => {
  process.stderr.write(`peen: ${error?.message ?? error}\n`);
  if (process.env.DEBUG) console.error(error);
  process.exitCode = 1;
});
