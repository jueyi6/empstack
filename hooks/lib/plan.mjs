// The task list a session keeps: the desktop app's update_plan and wrap_up, or
// Claude Code's TodoWrite, TaskCreate and TaskUpdate. Nothing here needs Node,
// so the finish check replays a transcript with it and the hooks module follows
// live tool calls with it.
export const UPDATE_PLAN = "mcp__ccd_turn__update_plan";
export const WRAP_UP = "mcp__ccd_turn__wrap_up";
export const PLAN_TOOLS = [UPDATE_PLAN, WRAP_UP, "TodoWrite", "TaskCreate", "TaskUpdate"];

// `items` is the app's or TodoWrite's list, `tasks` the CLI tasks by id.
export const emptyPlan = () => ({ items: [], tasks: new Map() });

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
    if (Array.isArray(input?.todos)) plan.items = copy(input.todos);
  } else if (name === WRAP_UP) {
    // The wrap-up checks off the whole list.
    for (const item of plan.items) item.status = "completed";
  } else if (name === UPDATE_PLAN && input) {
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

// The list's items, then the tasks in the order they were made.
export const planItems = (plan) => [...plan.items, ...plan.tasks.values()];
