// Where a package's name may be asked about. One that comes from a registry of the person's own stays with that registry.

// The public registries, and mirrors that hold only what those do.
const PUBLIC = /^(registry\.(npmjs\.org|yarnpkg\.com|npmmirror\.com)|pypi\.org|pypi\.tuna\.tsinghua\.edu\.cn|mirrors\.aliyun\.com|download\.pytorch\.org)$/i;
export const isPublic = (url) => PUBLIC.test(/^https?:\/\/(?:[^/@]*@)?([^/:]+)/i.exec(url)?.[1] ?? "");

const PIP_FILES = [".config/pip/pip.conf", ".pip/pip.conf", "AppData/Roaming/pip/pip.ini", "pip/pip.ini", "Library/Application Support/pip/pip.conf"];

const inNpmrc = (text) => [...text.matchAll(/^\s*(?:(@[^:\s]+):)?registry\s*=\s*["']?([^\s"']+)/gm)].map(([, scope = "", url]) => [scope, url]);

const SERVER = /^\s*npmRegistryServer:\s*["']?([^\s"']+)/m;
function inYarnrc(text) {
  const [before, scopes = ""] = text.split(/^npmScopes:.*$/m);
  const [own, ...after] = scopes.split(/^(?=\S)/m);
  const found = [...own.matchAll(/^ {2}["']?([^\s"':]+)["']?:.*\n((?: {3,}.*\n?)*)/gm)].map(([, scope, body]) => [`@${scope}`, SERVER.exec(body)?.[1]]);
  return [["", SERVER.exec(before + after.join(""))?.[1]], ...found].filter(([, url]) => url);
}

// The registries set for an install, by scope, with "" for every other name: in the environment, then in the nearest file, then in the home folder's.
export async function registriesFor(ecosystem, folders, home, io) {
  const read = async (path) => {
    const bytes = await io.bytes(path);
    return bytes ? new TextDecoder().decode(bytes) : "";
  };
  const set = io.registries?.[ecosystem];
  const found = set ? [["", set]] : [];
  if (ecosystem === "PyPI") for (const text of await Promise.all(PIP_FILES.map((file) => read(`${home}/${file}`)))) found.push(...[/^\s*index[-_]url\s*[=:]\s*(\S+)/m.exec(text)].filter(Boolean).map(([, url]) => ["", url]));
  else
    for (const [npmrc, yarnrc] of await Promise.all([...folders, home].map((at) => Promise.all([read(`${at}/.npmrc`), read(`${at}/.yarnrc.yml`)])))) found.push(...inNpmrc(npmrc), ...inYarnrc(yarnrc));
  // The first one set counts.
  return Object.fromEntries(found.reverse());
}

export function isOwn(name, registries) {
  const url = registries[name.startsWith("@") ? name.split("/")[0] : ""] ?? registries[""];
  return url !== undefined && !isPublic(url);
}
