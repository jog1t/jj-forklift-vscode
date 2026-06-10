// Typed model of `forklift status --json`.
//
// Field names mirror the Rust `StatusReport` struct in jj-forklift
// (src/workflows/types.rs) exactly: snake_case, `Option` -> `null`, no serde
// renaming. Keep this in sync with that struct; if a field you need is missing
// from the live output, it must be added on the Rust side first.

import { runForklift } from "./cli";

export type OwnedAction = "create" | "update" | "unchanged" | "blocked";

export interface StatusAliasState {
  frozen_heads: string | null;
  immutable_heads: string | null;
  base_immutable_heads: string | null;
  actions_needed: string[];
}

export interface StatusOwnedPr {
  change_id: string;
  commit_id: string;
  title: string;
  head_branch: string;
  base_branch: string;
  pr_number: number | null;
  action: OwnedAction | string;
  bookmark_problem: string | null;
}

export interface StatusFrozenDependency {
  bookmark: string;
  pr_number: number;
  change_id: string;
  commit_id: string;
  title: string;
  head_branch: string | null;
  state: string;
  problem: string | null;
}

export interface StatusReport {
  repo: string;
  username: string;
  remote: string;
  trunk: string;
  branch_prefix: string;
  require_approval: boolean;
  startup_aliases: StatusAliasState;
  owned_prs: StatusOwnedPr[];
  frozen_dependencies: StatusFrozenDependency[];
  first_owned_base_branch: string | null;
  merge_blockers: string[];
  bookmark_problems: string[];
  problems: string[];
  suggested_next_command: string;
}

export class StatusError extends Error {
  constructor(message: string, readonly stderr?: string) {
    super(message);
    this.name = "StatusError";
  }
}

/**
 * Run `forklift status --json` in `cwd` and parse the result.
 * Throws {@link StatusError} on non-zero exit or unparseable output.
 */
export async function fetchStatus(cwd: string): Promise<StatusReport> {
  const result = await runForklift(["status", "--json"], cwd);
  if (result.exitCode !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new StatusError(
      `forklift status exited with code ${result.exitCode}`,
      detail
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (err) {
    throw new StatusError(
      `Could not parse 'forklift status --json' output: ${
        (err as Error).message
      }`,
      result.stdout
    );
  }

  if (!isStatusReport(parsed)) {
    throw new StatusError(
      "Unexpected shape from 'forklift status --json'. The forklift version may be newer than this extension supports.",
      result.stdout
    );
  }
  return parsed;
}

function isStatusReport(value: unknown): value is StatusReport {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    typeof v.repo === "string" &&
    typeof v.trunk === "string" &&
    Array.isArray(v.owned_prs) &&
    Array.isArray(v.frozen_dependencies) &&
    Array.isArray(v.problems) &&
    typeof v.suggested_next_command === "string"
  );
}
