import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ContractValidationError,
  parseAgentProfile,
  parseAgentResult,
  parseAgentTask,
} from "../dist/index.js";

const HEX = "0123456789abcdef0123456789abcdef";

const TASK = {
  parent_task_id: HEX,
  subtask_id: "sub-1",
  expected_revision: 2,
  lease_epoch: 7,
  agent_id: "agent://eo/ndvi",
  idempotency_key: "run-42-sub-1",
  deadline: "2026-12-31T23:59:59Z",
  grant_ref: HEX,
  input_refs: ["artifact://a1"],
  budget_allocation: { cpu_seconds: 60 },
};

test("agent profile is a claim with defaults", () => {
  const profile = parseAgentProfile({
    id: "agent://eo/ndvi",
    domain: "earth_observation",
    operations: ["ndvi", "zonal_statistics"],
  });
  assert.equal(profile.adapter, "local");
  assert.equal(profile.version, "1.0");
});

test("agent profile rejects unknown domain and over-long operation lists", () => {
  assert.throws(
    () => parseAgentProfile({ id: "a", domain: "weather", operations: [] }),
    ContractValidationError,
  );
  assert.throws(
    () =>
      parseAgentProfile({
        id: "a",
        domain: "learning",
        operations: Array.from({ length: 31 }, (_, i) => `op-${i}`),
      }),
    ContractValidationError,
  );
});

test("agent task requires 32-hex digests for parent and grant", () => {
  const task = parseAgentTask(TASK);
  assert.equal(task.depth, 1);
  assert.deepEqual(task.budget_allocation, { cpu_seconds: 60 });

  assert.throws(
    () => parseAgentTask({ ...TASK, parent_task_id: "parent-1" }),
    /parent_task_id/,
  );
  assert.throws(() => parseAgentTask({ ...TASK, grant_ref: "grant" }), /grant_ref/);
  assert.throws(() => parseAgentTask({ ...TASK, depth: 2 }), /depth/);
});

test("agent task rejects negative budget", () => {
  assert.throws(
    () => parseAgentTask({ ...TASK, budget_allocation: { cpu_seconds: -1 } }),
    ContractValidationError,
  );
});

test("agent result carries status and optional evidence", () => {
  const result = parseAgentResult({
    parent_task_id: HEX,
    subtask_id: "sub-1",
    expected_revision: 2,
    lease_epoch: 7,
    status: "completed",
    evidence_refs: ["evidence://sha256/abc"],
    uncertainties: ["cloud cover not quantified"],
  });
  assert.equal(result.status, "completed");
  assert.equal(result.evidence_refs?.length, 1);

  assert.throws(
    () =>
      parseAgentResult({
        parent_task_id: HEX,
        subtask_id: "s",
        expected_revision: 1,
        lease_epoch: 1,
        status: "almost_done",
      }),
    ContractValidationError,
  );
});