// `node usage-totals.mjs <state folder> <projects folder>` prints what lib/usage-totals.mjs adds up, as JSON.
import { refresh } from "./lib/usage-totals.mjs";

const [state, projects] = process.argv.slice(2);
process.stdout.write(JSON.stringify(await refresh({ projects, state })));
