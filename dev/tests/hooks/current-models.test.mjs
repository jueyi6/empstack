import assert from "node:assert/strict";
import test from "node:test";

import { currentModels } from "../../../plugin/hooks/lib/current-models.mjs";

// What the two companies listed on 2026-12-23.
const GPT = ["gpt-6-luna", "gpt-5.6-luna"];
const GEMINI = "gemini-helium gemini-flash-latest gemini-flash-lite-latest gemini-pro-latest gemini-2.5-pro gemini-2.5-flash gemini-2.5-flash-lite gemini-3-flash-preview gemini-3.1-pro-preview gemini-3.1-pro-preview-customtools gemini-3.1-flash-lite-preview gemini-3.1-flash-lite gemini-3.5-flash gemini-3.5-flash-lite gemini-3.6-flash gemini-3.7-flash gemini-3.8-flash gemini-4-argon gemini-4-carbon gemini-4-hydrogen gemini-4-neon gemini-4-helium gemini-robotics-er-2-preview gemma-4-26b-a4b-it gemma-4-31b-it".split(" ");

test("only the newest model of each kind is listed, without the ones for a robot or one way of calling tools", () => {
  assert.deepEqual(currentModels(GPT), ["gpt-6-luna"]);
  assert.deepEqual(currentModels(GEMINI), ["gemini-3.1-pro-preview", "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-4-argon", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-4-neon", "gemini-4-helium", "gemma-4-26b-a4b-it", "gemma-4-31b-it"]);
});

test("a model in use or set by the person stays listed however old, and one the company no longer has does not come back", () => {
  assert.deepEqual(currentModels(GPT, ["gpt-5.6-luna", undefined, "gpt-5-gone"]), GPT);
});

test("versions compare as numbers, a release beats its preview, and a name with no version stands when it is the only one", () => {
  assert.deepEqual(currentModels(["gemini-4.10-neon", "gemini-4.9-neon"]), ["gemini-4.10-neon"]);
  assert.deepEqual(currentModels(["gemini-5-neon-preview", "gemini-5-neon"]), ["gemini-5-neon"]);
  assert.deepEqual(currentModels(["gemini-6-neon-preview", "gemini-5-neon"]), ["gemini-6-neon-preview"]);
  assert.deepEqual(currentModels(["gemini-flash-latest"]), ["gemini-flash-latest"]);
});
