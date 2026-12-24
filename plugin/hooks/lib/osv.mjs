// OSV, the public list of reported packages. A report whose id starts with MAL- calls the release malware.
const BATCH = 1000;
const AT_ONCE = 8;

export async function eachOf(list, run) {
  const waiting = [...list];
  const worker = async () => {
    while (waiting.length) await run(waiting.pop());
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}

export const inBatches = (list) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH));

const query = ({ ecosystem = "npm", name, version }) => ({ package: { name, ecosystem }, version });

async function ask(path, body, io) {
  const reply = await io.fetchJson(`https://api.osv.dev/v1/${path}`, body);
  if (reply.status !== 200) throw new Error(`OSV answered ${reply.status}`);
  return reply.body;
}

// The releases with a report, each with its ids and the one that calls it malware. Throws where OSV gives no full answer.
export async function reported(releases, io) {
  const parts = inBatches(releases);
  const answers = await Promise.all(parts.map((part) => ask("querybatch", { queries: part.map(query) }, io)));
  return parts.flatMap((part, i) =>
    part.flatMap((release, j) => {
      const ids = (answers[i].results[j].vulns ?? []).map(({ id }) => id);
      return ids.length ? [{ ...release, id: ids.find((id) => id.startsWith("MAL-")) }] : [];
    }),
  );
}

// Older hijacks are listed only among ordinary weaknesses, under CWE-506, "embedded malicious code". Registries took those down long ago.
export async function oldHijack(release, io) {
  const { vulns = [] } = await ask("query", query(release), io);
  return vulns.find((v) => v.database_specific?.cwe_ids?.includes("CWE-506"))?.id;
}
