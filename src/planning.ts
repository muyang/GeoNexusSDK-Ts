/**
 * Transport-neutral planning contracts (v1.1.4).
 *
 * These mirror the Python `geonexus.planning` module and exist for one reason:
 * Platform and GeoHarness must agree on what a task *is* and what a capability
 * *promises* before either of them can plan. The contracts are deliberately
 * small — no model, no map, no execution.
 *
 * Two rules carried over verbatim, because breaking them is silent:
 *   1. A profile describes a **claim**, never a permission or a proof.
 *   2. `result_role` must match `input_roles` at composition time. A footprint
 *      is not an analytic raster, and pretending otherwise produces a plausible
 *      but meaningless overlay.
 */

import { ContractValidationError } from "./errors.js";

export const PLANNING_ROLES = [
  "catalogue",
  "footprint",
  "analytic_raster",
  "analytic_vector",
  "table",
  "visualization",
  "report",
] as const;

export const PLANNING_CHECKS = [
  "provenance",
  "artifact_hash",
  "raster_metadata",
  "statistics_arithmetic",
  "vector_features",
  "table_rows",
  "table_integrity",
] as const;

export type PlanningRole = (typeof PLANNING_ROLES)[number];
export type PlanningCheck = (typeof PLANNING_CHECKS)[number];

export interface PlanningProfile {
  version: "1.0";
  operation: string;
  result_role: PlanningRole;
  input_roles?: Record<string, PlanningRole[]>;
  quantities?: string[];
  units?: string[];
  spatial_scope?: string;
  temporal_scope?: string;
  method?: string;
  limitations?: string[];
  evidence?: string[];
  checks?: PlanningCheck[];
  table_keys?: Record<string, string[]>;
  expected_rows?: Record<string, number>;
  numeric_bounds?: Record<string, number[]>;
  claim_status?: "declared" | "reviewed_adapter";
}

export type TaskIntent = "general" | "zonal_statistics" | "flood_exposure";
export type TaskStatus =
  | "needs_clarification"
  | "ready"
  | "running"
  | "not_verified"
  | "accepted";

export interface TaskSpec {
  version: "1.0";
  id: string;
  project_id: string;
  conversation_id: string;
  revision?: number;
  goal: string;
  intent?: TaskIntent;
  user_messages?: string[];
  scope?: string;
  partition?: string;
  time?: string;
  event?: string;
  evidence?: Record<string, string>;
  deliverables?: string[];
  missing?: string[];
  status?: TaskStatus;
}

/** Collect every problem instead of throwing on the first one. */
class Checker {
  readonly errors: string[] = [];

  constructor(private readonly where: string) {}

  string(value: unknown, field: string, required = false): string | undefined {
    if (value === undefined || value === null) {
      if (required) this.errors.push(`${this.where}.${field}: required`);
      return undefined;
    }
    if (typeof value !== "string") {
      this.errors.push(`${this.where}.${field}: expected string, got ${typeof value}`);
      return undefined;
    }
    return value;
  }

  enum<T extends string>(value: unknown, field: string, allowed: readonly T[]): T | undefined {
    const raw = this.string(value, field);
    if (raw === undefined) return undefined;
    if (!(allowed as readonly string[]).includes(raw)) {
      this.errors.push(`${this.where}.${field}: ${JSON.stringify(raw)} not in ${allowed.join("|")}`);
      return undefined;
    }
    return raw as T;
  }

  stringArray(value: unknown, field: string, max?: number): string[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value)) {
      this.errors.push(`${this.where}.${field}: expected array`);
      return undefined;
    }
    if (max !== undefined && value.length > max) {
      this.errors.push(`${this.where}.${field}: at most ${max} entries`);
    }
    const bad = value.findIndex((v) => typeof v !== "string");
    if (bad >= 0) this.errors.push(`${this.where}.${field}[${bad}]: expected string`);
    return value.filter((v): v is string => typeof v === "string");
  }

  forbidUnknown(value: Record<string, unknown>, allowed: readonly string[]) {
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) this.errors.push(`${this.where}.${key}: unknown field`);
    }
  }
}

const PROFILE_FIELDS = [
  "version",
  "operation",
  "result_role",
  "input_roles",
  "quantities",
  "units",
  "spatial_scope",
  "temporal_scope",
  "method",
  "limitations",
  "evidence",
  "checks",
  "table_keys",
  "expected_rows",
  "numeric_bounds",
  "claim_status",
] as const;

/** Validate a planning profile. Throws {@link ContractValidationError} listing every problem. */
export function parsePlanningProfile(value: unknown): PlanningProfile {
  const c = new Checker("planning_profile");
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ContractValidationError("PlanningProfile", ["profile: expected object"]);
  }
  const raw = value as Record<string, unknown>;
  c.forbidUnknown(raw, PROFILE_FIELDS);

  const version = c.string(raw["version"], "version") ?? "1.0";
  if (version !== "1.0") c.errors.push(`version: expected "1.0", got ${JSON.stringify(version)}`);
  const operation = c.string(raw["operation"], "operation", true);
  if (operation !== undefined && (operation.length < 1 || operation.length > 100)) {
    c.errors.push("operation: length must be 1..100");
  }
  const resultRole = c.enum(raw["result_role"], "result_role", PLANNING_ROLES);
  if (resultRole === undefined) c.errors.push("result_role: required");

  const inputRoles: Record<string, PlanningRole[]> = {};
  const rawInputs = raw["input_roles"];
  if (rawInputs !== undefined) {
    if (typeof rawInputs !== "object" || rawInputs === null || Array.isArray(rawInputs)) {
      c.errors.push("input_roles: expected object");
    } else {
      for (const [param, roles] of Object.entries(rawInputs as Record<string, unknown>)) {
        if (!Array.isArray(roles)) {
          c.errors.push(`input_roles.${param}: expected array`);
          continue;
        }
        const parsed: PlanningRole[] = [];
        roles.forEach((role, i) => {
          if ((PLANNING_ROLES as readonly unknown[]).includes(role)) {
            parsed.push(role as PlanningRole);
          } else {
            c.errors.push(`input_roles.${param}[${i}]: ${JSON.stringify(role)} is not a role`);
          }
        });
        inputRoles[param] = parsed;
      }
    }
  }

  const checks: PlanningCheck[] = [];
  if (raw["checks"] !== undefined) {
    if (!Array.isArray(raw["checks"])) c.errors.push("checks: expected array");
    else {
      raw["checks"].forEach((check, i) => {
        if ((PLANNING_CHECKS as readonly unknown[]).includes(check)) checks.push(check as PlanningCheck);
        else c.errors.push(`checks[${i}]: ${JSON.stringify(check)} is not a check`);
      });
    }
  }

  const tableKeys: Record<string, string[]> = {};
  if (raw["table_keys"] !== undefined) {
    if (typeof raw["table_keys"] !== "object" || raw["table_keys"] === null) {
      c.errors.push("table_keys: expected object");
    } else {
      for (const [k, v] of Object.entries(raw["table_keys"] as Record<string, unknown>)) {
        const list = c.stringArray(v, `table_keys.${k}`);
        if (list) tableKeys[k] = list;
      }
    }
  }

  const expectedRows: Record<string, number> = {};
  if (raw["expected_rows"] !== undefined) {
    if (typeof raw["expected_rows"] !== "object" || raw["expected_rows"] === null) {
      c.errors.push("expected_rows: expected object");
    } else {
      for (const [k, v] of Object.entries(raw["expected_rows"] as Record<string, unknown>)) {
        if (typeof v === "number") expectedRows[k] = v;
        else c.errors.push(`expected_rows.${k}: expected number`);
      }
    }
  }

  const bounds: Record<string, number[]> = {};
  if (raw["numeric_bounds"] !== undefined) {
    if (typeof raw["numeric_bounds"] !== "object" || raw["numeric_bounds"] === null) {
      c.errors.push("numeric_bounds: expected object");
    } else {
      for (const [k, v] of Object.entries(raw["numeric_bounds"] as Record<string, unknown>)) {
        if (Array.isArray(v) && v.every((n) => typeof n === "number")) bounds[k] = v as number[];
        else c.errors.push(`numeric_bounds.${k}: expected number[]`);
      }
    }
  }

  if (c.errors.length > 0 || operation === undefined || resultRole === undefined) {
    throw new ContractValidationError("PlanningProfile", c.errors.length ? c.errors : ["invalid profile"]);
  }

  const profile: PlanningProfile = {
    version: "1.0",
    operation,
    result_role: resultRole,
  };
  if (Object.keys(inputRoles).length) profile.input_roles = inputRoles;
  const quantities = c.stringArray(raw["quantities"], "quantities");
  if (quantities) profile.quantities = quantities;
  const units = c.stringArray(raw["units"], "units");
  if (units) profile.units = units;
  for (const key of ["spatial_scope", "temporal_scope", "method"] as const) {
    const v = c.string(raw[key], key);
    if (v !== undefined) profile[key] = v;
  }
  const limitations = c.stringArray(raw["limitations"], "limitations");
  if (limitations) profile.limitations = limitations;
  const evidence = c.stringArray(raw["evidence"], "evidence");
  if (evidence) profile.evidence = evidence;
  if (checks.length) profile.checks = checks;
  if (Object.keys(tableKeys).length) profile.table_keys = tableKeys;
  if (Object.keys(expectedRows).length) profile.expected_rows = expectedRows;
  if (Object.keys(bounds).length) profile.numeric_bounds = bounds;
  const claim = c.enum(raw["claim_status"], "claim_status", ["declared", "reviewed_adapter"] as const);
  if (claim) profile.claim_status = claim;
  return profile;
}

const TASK_FIELDS = [
  "version",
  "id",
  "project_id",
  "conversation_id",
  "revision",
  "goal",
  "intent",
  "user_messages",
  "scope",
  "partition",
  "time",
  "event",
  "evidence",
  "deliverables",
  "missing",
  "status",
] as const;

/** Validate a task specification. */
export function parseTaskSpec(value: unknown): TaskSpec {
  const c = new Checker("task_spec");
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ContractValidationError("TaskSpec", ["task: expected object"]);
  }
  const raw = value as Record<string, unknown>;
  c.forbidUnknown(raw, TASK_FIELDS);

  const version = c.string(raw["version"], "version") ?? "1.0";
  if (version !== "1.0") c.errors.push(`version: expected "1.0", got ${JSON.stringify(version)}`);
  const id = c.string(raw["id"], "id", true);
  const project = c.string(raw["project_id"], "project_id", true);
  const conversation = c.string(raw["conversation_id"], "conversation_id", true);
  const goal = c.string(raw["goal"], "goal", true);

  let revision = 1;
  if (raw["revision"] !== undefined) {
    const r = raw["revision"];
    if (typeof r === "number" && Number.isInteger(r) && r >= 1) revision = r;
    else c.errors.push("revision: expected integer >= 1");
  }

  const intent = c.enum(raw["intent"], "intent", [
    "general",
    "zonal_statistics",
    "flood_exposure",
  ] as const);
  const status = c.enum(raw["status"], "status", [
    "needs_clarification",
    "ready",
    "running",
    "not_verified",
    "accepted",
  ] as const);

  const evidence: Record<string, string> = {};
  if (raw["evidence"] !== undefined) {
    if (typeof raw["evidence"] !== "object" || raw["evidence"] === null) {
      c.errors.push("evidence: expected object");
    } else {
      for (const [k, v] of Object.entries(raw["evidence"] as Record<string, unknown>)) {
        if (typeof v === "string") evidence[k] = v;
        else c.errors.push(`evidence.${k}: expected string`);
      }
    }
  }

  if (c.errors.length || !id || !project || !conversation || !goal) {
    throw new ContractValidationError("TaskSpec", c.errors.length ? c.errors : ["missing identity"]);
  }

  const spec: TaskSpec = {
    version: "1.0",
    id,
    project_id: project,
    conversation_id: conversation,
    goal,
    revision,
  };
  if (intent) spec.intent = intent;
  if (status) spec.status = status;
  for (const key of ["scope", "partition", "time", "event"] as const) {
    const v = c.string(raw[key], key);
    if (v !== undefined) spec[key] = v;
  }
  const messages = c.stringArray(raw["user_messages"], "user_messages");
  if (messages) spec.user_messages = messages;
  const deliverables = c.stringArray(raw["deliverables"], "deliverables");
  if (deliverables) spec.deliverables = deliverables;
  const missing = c.stringArray(raw["missing"], "missing");
  if (missing) spec.missing = missing;
  if (Object.keys(evidence).length) spec.evidence = evidence;
  return spec;
}

/**
 * Read the planning profile attached to a card or binding.
 *
 * A binding wins over the card: adapters may narrow a promise, never widen it.
 */
export function profileOf(card: unknown, binding?: unknown): PlanningProfile | undefined {
  const fromBinding =
    binding && typeof binding === "object"
      ? (binding as Record<string, unknown>)["planning"]
      : undefined;
  const fromCard =
    card && typeof card === "object"
      ? ((card as Record<string, unknown>)["x-geonexus"] as Record<string, unknown> | undefined)?.[
          "planning"
        ]
      : undefined;
  const value = fromBinding ?? fromCard;
  return value === undefined || value === null ? undefined : parsePlanningProfile(value);
}

/**
 * Check that an upstream result can feed a downstream parameter.
 *
 * `downstream.input_roles[parameter]` lists acceptable roles; when the list is
 * absent any role is accepted. Throws with the same wording as the Python SDK so
 * that error logs read the same across languages.
 */
export function checkRole(
  upstream: PlanningProfile | undefined,
  downstream: PlanningProfile | undefined,
  parameter: string,
): void {
  const allowed = downstream?.input_roles?.[parameter];
  if (!allowed || allowed.length === 0) return;
  const actual = upstream?.result_role;
  if (!actual || !allowed.includes(actual)) {
    throw new Error(
      `${parameter}: requires ${JSON.stringify(allowed)}; received ${actual ?? "unknown"}. ` +
        "A footprint/catalogue is not an analytic raster.",
    );
  }
}