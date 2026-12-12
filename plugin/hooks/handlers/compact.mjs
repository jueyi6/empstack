import { afterCompaction } from "../lib/compact.mjs";
import { nodeIo } from "../lib/node-io.mjs";

export const SessionStart = (input) => afterCompaction(input, nodeIo());
