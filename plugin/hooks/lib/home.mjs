import { homedir } from "node:os";
import * as paths from "./paths.mjs";

export const claudeDir = (env = process.env) => paths.claudeDir(env, homedir());
export const teHome = (env = process.env) => paths.teHome(env, homedir());
export const activeTeHome = (env = process.env) => paths.activeTeHome(env, homedir());
