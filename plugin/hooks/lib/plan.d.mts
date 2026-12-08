export type PlanItem = { content: unknown; status: unknown }
export type Plan = { items: PlanItem[]; tasks: Map<string, PlanItem>; wrapped: boolean; app: boolean }
export declare const UPDATE_PLAN: 'mcp__ccd_turn__update_plan'
export declare const WRAP_UP: 'mcp__ccd_turn__wrap_up'
export declare const PLAN_TOOLS: ['mcp__ccd_turn__update_plan', 'mcp__ccd_turn__wrap_up', 'TodoWrite', 'TaskCreate', 'TaskUpdate']
export declare function emptyPlan(): Plan
export declare function planStep(plan: Plan, name: string, input: unknown, taskId?: unknown): Plan
export declare function endTurn(plan: Plan): Plan
export declare function planItems(plan: Plan): PlanItem[]
