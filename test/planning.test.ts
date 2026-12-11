import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ContractValidationError,
  checkRole,
  parsePlanningProfile,
  parseTaskSpec,
  profileOf,
  type PlanningProfile,
} from "../dist/index.js";

const RASTER: unknown = {
  version: "1.0",
  operation: "zonal_statistics",
  result_role: "table",
  input_roles: { raster: ["analytic_raster"], zones: ["analytic_vector"] },
  quantities: ["population"],
  units: ["count"],
  checks: ["statistics_arithmetic", "table_rows"],
  numeric_bounds: { total: [0, 1e9] },
  claim_status: "declared",
};

test("parsePlanningProfile accepts a well-formed profile", () => {
  const profile = parsePlanningProfile(RASTER);
  assert.equal(profile.result_role, "table");
  assert.deepEqual(profile.input_roles?.["raster"], ["analytic_raster"]);
  assert.equal(profile.claim_status, "declared");
});

test("parsePlanningProfile defaults version and claim status", () => {
  const { version: _v, claim_status: _c, ...rest } = RASTER as Record<string, unknown>;
  const profile = parsePlanningProfile(rest);
  assert.equal(profile.version, "1.0");
  // 未声明时不应被默认成 "declared"：声明与否是评审时的重要信息
  assert.equal(profile.claim_status, undefined);
});

test("parsePlanningProfile reports every problem, not just the first", () => {
  assert.throws(
    () =>
      parsePlanningProfile({
        version: "2.0",
        operation: "x".repeat(101),
        result_role: "raster", // not a role
        checks: ["provenance", "magic"],
        surprise: true,
      }),
    (err: unknown) => {
      assert.ok(err instanceof ContractValidationError);
      const text = err.errors.join("\n");
      assert.match(text, /version/);
      assert.match(text, /operation: length/);
      assert.match(text, /result_role/);
      assert.match(text, /magic/);
      assert.match(text, /surprise: unknown field/);
      return true;
    },
  );
});

test("parseTaskSpec requires identity fields and validates revision", () => {
  const spec = parseTaskSpec({
    id: "t1",
    project_id: "p1",
    conversation_id: "c1",
    goal: "assess flood exposure",
    revision: 3,
    intent: "flood_exposure",
  });
  assert.equal(spec.revision, 3);
  assert.equal(spec.intent, "flood_exposure");

  assert.throws(() => parseTaskSpec({ id: "t1", goal: "g" }), ContractValidationError);
  assert.throws(
    () =>
      parseTaskSpec({
        id: "t",
        project_id: "p",
        conversation_id: "c",
        goal: "g",
        revision: 0,
      }),
    ContractValidationError,
  );
});

test("profileOf prefers the binding over the card", () => {
  const card = { "x-geonexus": { planning: RASTER } };
  const binding = {
    planning: { ...(RASTER as object), operation: "narrowed", result_role: "report" },
  };
  assert.equal(profileOf(card)?.operation, "zonal_statistics");
  assert.equal(profileOf(card, binding)?.operation, "narrowed");
  assert.equal(profileOf({}), undefined);
});

test("checkRole rejects a footprint feeding an analytic raster slot", () => {
  const upstream: PlanningProfile = parsePlanningProfile({
    operation: "catalogue",
    result_role: "footprint",
  });
  const downstream = parsePlanningProfile(RASTER);

  assert.throws(() => checkRole(upstream, downstream, "raster"), /footprint\/catalogue/);
  // 未声明 input_roles 的参数不设限
  assert.doesNotThrow(() => checkRole(upstream, downstream, "unlisted"));
});

test("checkRole accepts a role the downstream declares", () => {
  const upstream = parsePlanningProfile({ operation: "clip", result_role: "analytic_raster" });
  const downstream = parsePlanningProfile(RASTER);
  assert.doesNotThrow(() => checkRole(upstream, downstream, "raster"));
});