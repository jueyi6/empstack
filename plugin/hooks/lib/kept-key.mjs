// The Gemini API key the person gave once, kept for every later session: on Windows encrypted for their account alone (DPAPI), on a Mac in the
// Keychain, and on Linux, or where those fail, in a file only they can read. `folder` is empstack's data folder; gemini-key.json there holds the
// key or says where it is. The key is on no command line.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";

import { outputOf, startPowershell } from "./powershell.mjs";

const dpapi = (method, from, to) => `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $in=[Console]::In.ReadToEnd().Trim(); $out=[Security.Cryptography.ProtectedData]::${method}(${from},$null,'CurrentUser'); [Console]::Out.Write(${to})`;
const PROTECT = dpapi("Protect", "[Text.Encoding]::UTF8.GetBytes($in)", "[Convert]::ToBase64String($out)");
const UNPROTECT = dpapi("Unprotect", "[Convert]::FromBase64String($in)", "[Text.Encoding]::UTF8.GetString($out)");

// A folder each, so a second setup's key does not overwrite the first's.
const service = (folder) => `empstack-gemini-${createHash("sha256").update(folder).digest("hex").slice(0, 8)}`;
const keychain = (args) => spawn("security", args, { stdio: ["pipe", "pipe", "ignore"] });

const STORES = {
  win32: {
    async put(key) {
      return { dpapi: await outputOf(startPowershell(PROTECT), key) };
    },
  },
  darwin: {
    async put(key, folder) {
      await outputOf(keychain(["-i"]), `add-generic-password -U -a "${userInfo().username}" -s "${service(folder)}" -w "${key}"\n`);
      // `security -i` ends with 0 whatever its commands did.
      if ((await fromKeychain(folder)) !== key) throw new Error("the Keychain did not keep the key");
      return { keychain: service(folder) };
    },
  },
};
const fromKeychain = (folder) => outputOf(keychain(["find-generic-password", "-a", userInfo().username, "-s", service(folder), "-w"]));

const fileIn = (folder) => join(folder, "gemini-key.json");

// What a key may hold, so it can stand in a command and a header.
export const isKeyText = (text) => /^[\w.-]{20,400}$/.test(text);

// Gives what the person should know of how it is kept.
export async function keepKey(folder, key, platform = process.platform) {
  const held = await STORES[platform]?.put(key, folder).catch(() => undefined);
  await mkdir(folder, { recursive: true });
  await writeFile(fileIn(folder), JSON.stringify(held ?? { key }), { mode: 0o600 });
  // `mode` counts only for a new file.
  await chmod(fileIn(folder), 0o600);
  if (STORES[platform] && !held) return `the key is kept, but not encrypted: ${platform === "win32" ? "Windows" : "the Keychain"} did not take it, so it is in a file in your user folder`;
}

// undefined where none is kept, or where it can no longer be opened.
export async function keptKey(folder) {
  try {
    const held = JSON.parse(await readFile(fileIn(folder), "utf8"));
    if (held.dpapi) return await outputOf(startPowershell(UNPROTECT), held.dpapi);
    if (held.keychain) return await fromKeychain(folder);
    return held.key;
  } catch {
    return undefined;
  }
}

export async function dropKey(folder) {
  const held = await readFile(fileIn(folder), "utf8").catch(() => "");
  if (held.includes('"keychain"')) await outputOf(keychain(["delete-generic-password", "-a", userInfo().username, "-s", service(folder)])).catch(() => undefined);
  await rm(fileIn(folder), { force: true });
}
