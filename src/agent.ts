/**
 * Delegation contracts between agents (v1.1.4).
 *
 * Mirrors Python `geonexus.agent_contracts`. The single sentence that matters:
 * **a profile never grants permissions.** It records what an agent claims it can
 * do; the host still authorizes every call.
 *
 * The id fields use 32 hex characters because they are derived digests, not
 * human-assigned names — a typo should fail validation rather than address a
 * different task.
 */

import { ContractValidationError } from "./errors.js";

export type AgentDomain = "earth_observation" | "sustainability" | "learning";
export type AgentAdapter = "local" | "bound_remote";
export type AgentResultStatus =
  | "completed"
  | "failed"
  | "needs_input"
  | "unavailable"
  | "cancelled";

export interface AgentProfile {
  version: "1.0";
  id: string;
  domain: AgentDomain;
  operations: string[];
  adapter?: AgentAdapter;
  limitations?: string[];
}

export interface AgentTask {
  version: "1.0";
  parent_task_id: string;
  subtask_id: string;
  expected_revision: number;
  lease_epoch: number;
  agent_id: string;
  idempotency_key: string;
  deadline: string;
  grant_ref: string;
  input_refs?: string[];
  budget_allocation?: Record<string, number>;
  depth?: 1;
}

export interface AgentResult {
  version: "1.0";
  parent_task_id: string;
  subtask_id: string;
  expected_revision: number;
  lease_epoch: number;
  status: AgentResultStatus;
  artifact_refs?: Record<string, unknown>[];
  evidence_refs?: string[];
  checks?: Record<string, unknown>[];
  uncertainties?: string[];
  remote_job_refs?: string[];
}

const HEX32 = /^[a-f0-9]{32}$/;

function requireObject(value: unknown, contract: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ContractValidationError(contract, [`${contract}: expected object`]);
  }
  return value as Record<string, unknown>;
}

function fail(contract: string, errors: string[]): never {
  throw new ContractValidationError(contract, errors);
}

function checkVersion(raw: Record<string, unknown>, errors: string[]): void {
  const version = raw["version"] ?? "1.0";
  if (version !== "1.0") errors.push(`version: expected "1.0", got ${JSON.stringify(version)}`);
}

function checkString(
  value: unknown,
  field: string,
  errors: string[],
  { min = 0, max = Infinity, pattern }: { min?: number; max?: number; pattern?: RegExp } = {},
): string | undefined {
  if (typeof value !== "string") {
    errors.push(`${field}: expected string`);
    return undefined;
  }
  if (value.length < min || value.length > max) {
    errors.push(`${field}: length must be ${min}..${max === Infinity ? "∞" : max}`);
    return undefined;
  }
  if (pattern && !pattern.test(value)) {
    errors.push(`${field}: must match ${pattern}`);
    return undefined;
  }
  return value;
}

function checkInt(
  value: unknown,
  field: string,
  errors: string[],
  min = 1,
): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min) {
    errors.push(`${field}: expected integer >= ${min}`);
    return undefined;
  }
  return value;
}

function checkStringArray(
  value: unknown,
  field: string,
  errors: string[],
  max: number,
): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    errors.push(`${field}: expected array`);
    return undefined;
  }
  if (value.length > max) errors.push(`${field}: at most ${max} entries`);
  const bad = value.findIndex((v) => typeof v !== "string");
  if (bad >= 0) {
    errors.push(`${field}[${bad}]: expected string`);
    return undefined;
  }
  return value as string[];
}

function checkObjectArray(
  value: unknown,
  field: string,
  errors: string[],
  max: number,
): Record<string, unknown>[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    errors.push(`${field}: expected array`);
    return undefined;
  }
  if (value.length > max) errors.push(`${field}: at most ${max} entries`);
  const bad = value.findIndex((v) => typeof v !== "object" || v === null || Array.isArray(v));
  if (bad >= 0) {
    errors.push(`${field}[${bad}]: expected object`);
    return undefined;
  }
  return value as Record<string, unknown>[];
}

/** Validate an agent profile (a claim, never a permission). */
export function parseAgentProfile(value: unknown): AgentProfile {
  const raw = requireObject(value, "AgentProfile");
  const errors: string[] = [];
  checkVersion(raw, errors);

  const id = checkString(raw["id"], "id", errors, { min: 1, max: 120 });
  const domain = raw["domain"];
  if (domain !== "earth_observation" && domain !== "sustainability" && domain !== "learning") {
    errors.push(`domain: ${JSON.stringify(domain)} is not an agent domain`);
  }
  const operations = checkStringArray(raw["operations"], "operations", errors, 30);
  if (operations === undefined) errors.push("operations: required");

  const adapter = raw["adapter"] ?? "local";
  if (adapter !== "local" && adapter !== "bound_remote") {
    errors.push(`adapter: ${JSON.stringify(adapter)} is not an adapter kind`);
  }
  const limitations = checkStringArray(raw["limitations"], "limitations", errors, 20);

  if (errors.length) fail("AgentProfile", errors);
  return {
    version: "1.0",
    id: id as string,
    domain: domain as AgentDomain,
    operations: operations as string[],
    adapter: adapter as AgentAdapter,
    ...(limitations ? { limitations } : {}),
  };
}

/** Validate a delegated subtask. */
export function parseAgentTask(value: unknown): AgentTask {
  const raw = requireObject(value, "AgentTask");
  const errors: string[] = [];
  checkVersion(raw, errors);

  const parent = checkString(raw["parent_task_id"], "parent_task_id", errors, { pattern: HEX32 });
  const subtask = checkString(raw["subtask_id"], "subtask_id", errors, { min: 1, max: 80 });
  const expectedRevision = checkInt(raw["expected_revision"], "expected_revision", errors, 1);
  const leaseEpoch = checkInt(raw["lease_epoch"], "lease_epoch", errors, 1);
  const agentId = checkString(raw["agent_id"], "agent_id", errors, { min: 1, max: 120 });
  const idempotencyKey = checkString(raw["idempotency_key"], "idempotency_key", errors, {
    min: 1,
    max: 160,
  });
  const deadline = checkString(raw["deadline"], "deadline", errors, { min: 1 });
  const grantRef = checkString(raw["grant_ref"], "grant_ref", errors, { pattern: HEX32 });
  const inputRefs = checkStringArray(raw["input_refs"], "input_refs", errors, 8);

  const budget: Record<string, number> = {};
  if (raw["budget_allocation"] !== undefined) {
    if (typeof raw["budget_allocation"] !== "object" || raw["budget_allocation"] === null) {
      errors.push("budget_allocation: expected object");
    } else {
      for (const [k, v] of Object.entries(raw["budget_allocation"] as Record<string, unknown>)) {
        if (typeof v === "number" && Number.isInteger(v) && v >= 0) budget[k] = v;
        else errors.push(`budget_allocation.${k}: expected integer >= 0`);
      }
    }
  }

  const depth = raw["depth"] ?? 1;
  if (depth !== 1) errors.push("depth: only 1 is supported");

  if (errors.length) fail("AgentTask", errors);
  return {
    version: "1.0",
    parent_task_id: parent as string,
    subtask_id: subtask as string,
    expected_revision: expectedRevision as number,
    lease_epoch: leaseEpoch as number,
    agent_id: agentId as string,
    idempotency_key: idempotencyKey as string,
    deadline: deadline as string,
    grant_ref: grantRef as string,
    ...(inputRefs ? { input_refs: inputRefs } : {}),
    ...(Object.keys(budget).length ? { budget_allocation: budget } : {}),
    depth: 1,
  };
}

const RESULT_STATUS: readonly AgentResultStatus[] = [
  "completed",
  "failed",
  "needs_input",
  "unavailable",
  "cancelled",
];

/** Validate a subtask result. */
export function parseAgentResult(value: unknown): AgentResult {
  const raw = requireObject(value, "AgentResult");
  const errors: string[] = [];
  checkVersion(raw, errors);

  const parent = checkString(raw["parent_task_id"], "parent_task_id", errors, { pattern: HEX32 });
  const subtask = checkString(raw["subtask_id"], "subtask_id", errors, { min: 1, max: 80 });
  const expectedRevision = checkInt(raw["expected_revision"], "expected_revision", errors, 1);
  const leaseEpoch = checkInt(raw["lease_epoch"], "lease_epoch", errors, 1);
  const status = raw["status"];
  if (typeof status !== "string" || !RESULT_STATUS.includes(status as AgentResultStatus)) {
    errors.push(`status: ${JSON.stringify(status)} is not a result status`);
  }

  const artifactRefs = checkObjectArray(raw["artifact_refs"], "artifact_refs", errors, 20);
  const evidenceRefs = checkStringArray(raw["evidence_refs"], "evidence_refs", errors, 30);
  const checks = checkObjectArray(raw["checks"], "checks", errors, 100);
  const uncertainties = checkStringArray(raw["uncertainties"], "uncertainties", errors, 30);
  const remoteRefs = checkStringArray(raw["remote_job_refs"], "remote_job_refs", errors, 8);

  if (errors.length) fail("AgentResult", errors);
  return {
    version: "1.0",
    parent_task_id: parent as string,
    subtask_id: subtask as string,
    expected_revision: expectedRevision as number,
    lease_epoch: leaseEpoch as number,
    status: status as AgentResultStatus,
    ...(artifactRefs ? { artifact_refs: artifactRefs } : {}),
    ...(evidenceRefs ? { evidence_refs: evidenceRefs } : {}),
    ...(checks ? { checks } : {}),
    ...(uncertainties ? { uncertainties } : {}),
    ...(remoteRefs ? { remote_job_refs: remoteRefs } : {}),
  };
}