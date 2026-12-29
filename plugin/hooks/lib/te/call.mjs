// plugin/hosts.py, for Claude Code: one finished tool call as the loop guard reads it.
import { EXIT_CODE } from "./patterns.mjs";
import { clip, isObject } from "./py.mjs";
import { canonTool } from "./spiral.mjs";
import { exitStatusCovers } from "./turn.mjs";

const TEXT_MAX = 20000;
const TEXT_KEYS = ["stdout", "stderr", "output", "aggregated_output", "formatted_output", "content", "result", "error", "message", "text_result_for_llm"];
const CODE_KEYS = ["exit_code", "exitCode", "returncode", "status_code"];
const texts = (items) => items.filter(isObject).map((x) => String(x.text ?? "")).join("\n");

function textOf(response) {
  if (response == null) return "";
  if (Array.isArray(response)) return response.map((x) => (isObject(x) ? String(x.text ?? "") : String(x))).join("\n");
  if (!isObject(response)) return String(response);
  if ("structuredPatch" in response) return "";
  return TEXT_KEYS.flatMap((key) => (typeof response[key] === "string" && response[key] ? [response[key]] : Array.isArray(response[key]) ? [texts(response[key])] : [])).join("\n");
}

function exitCode(response) {
  const named = isObject(response) ? [...CODE_KEYS.map((key) => response[key]), response.metadata?.exit_code].find(Number.isInteger) : undefined;
  if (named !== undefined) return named;
  const text = typeof response === "string" ? response : [response?.output, response?.text_result_for_llm].find((v) => typeof v === "string");
  const found = text && EXIT_CODE().exec(clip(text, 400));
  return found ? Number(found[1]) : undefined;
}

// A failed call comes as PostToolUseFailure with an `error` text and no response. Claude Code gives a shell call that succeeded no exit status, and one in the background has none yet.
export function toolCall(input, roles) {
  const tool = canonTool(String(input.tool_name || ""), roles);
  const args = isObject(input.tool_input) ? input.tool_input : {};
  const command = tool === "bash" && typeof args.command === "string" ? args.command : "";
  const isFailure = input.tool_response == null && input.tool_result == null && input.error != null;
  const response = isFailure ? (typeof input.error === "string" ? input.error : JSON.stringify(input.error)) : input.tool_response;
  let code = exitCode(response);
  if (code === undefined && !isFailure && tool === "bash" && !response?.interrupted && !response?.backgroundTaskId && exitStatusCovers(command)) code = 0;
  return { tool, args, command, text: clip(textOf(response), TEXT_MAX), code };
}
