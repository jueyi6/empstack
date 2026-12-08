export const UPDATE_PLAN = "mcp__ccd_turn__update_plan";
export const WRAP_UP = "mcp__ccd_turn__wrap_up";
export const PLAN_TOOLS = [UPDATE_PLAN, WRAP_UP, "TodoWrite", "TaskCreate", "TaskUpdate"];

export const emptyPlan = () => ({ items: [], tasks: new Map(), wrapped: false, app: false });

const copy = (list) => list.map((t) => ({ content: t?.content, status: t?.status }));

// Applies one call. `taskId` is the id a TaskCreate's result assigned; a
// TaskCreate without one is not tracked.
export function planStep(plan, name, input, taskId) {
  const at = (n) => plan.items[n - 1];
  if (name === "TaskCreate") {
    if (taskId !== undefined) plan.tasks.set(String(taskId), { content: input?.subject, status: "pending" });
  } else if (name === "TaskUpdate") {
    const task = plan.tasks.get(String(input?.taskId));
    if (task && input?.status) task.status = input.status;
    if (task && typeof input?.subject === "string") task.content = input.subject;
  } else if (name === "TodoWrite") {
    plan.wrapped = false;
    plan.app = false;
    if (Array.isArray(input?.todos)) plan.items = copy(input.todos);
  } else if (name === WRAP_UP) {
    // The wrap-up shows the whole list checked off, but the app keeps each step's status, so a later update goes on from them.
    plan.wrapped = true;
  } else if (name === UPDATE_PLAN && input) {
    plan.wrapped = false;
    plan.app = true;
    if (Array.isArray(input.items)) plan.items = copy(input.items);
    // advance completes the step in progress and starts the next pending one.
    if (input.advance) {
      const current = plan.items.findIndex((t) => t.status === "in_progress");
      if (current >= 0) plan.items[current].status = "completed";
      const next = plan.items.findIndex((t, i) => i > current && t.status === "pending");
      if (next >= 0) plan.items[next].status = "in_progress";
    }
    for (const n of Array.isArray(input.done) ? input.done : []) if (at(n)) at(n).status = "completed";
    if (at(input.start)) at(input.start).status = "in_progress";
  }
  return plan;
}

// The app checks off its list's last step when the turn ends normally, so that step may stay in progress until then.
export function endTurn(plan) {
  const last = plan.items.at(-1);
  if (plan.app && last?.status === "in_progress" && plan.items.slice(0, -1).every((t) => t.status === "completed")) last.status = "completed";
  return plan;
}

export const planItems = (plan) => [
  ...(plan.wrapped ? plan.items.map((t) => ({ ...t, status: "completed" })) : plan.items),
  ...plan.tasks.values(),
];
