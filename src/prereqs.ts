// Prerequisite checks. Forklift needs jj (colocated repo), gh (authenticated),
// and forklift itself. We surface a single actionable message rather than
// crashing when something is missing.

import * as fs from "fs";
import * as path from "path";
import { forkliftBinary, jjBinary, run } from "./cli";

export interface PrereqProblem {
  /** Short human-readable summary, used as a tree placeholder. */
  summary: string;
  /** Longer guidance, used in notifications/tooltips. */
  detail: string;
  /** Optional docs/help link offered as a notification button. */
  url?: string;
}

const FORKLIFT_INSTALL =
  "cargo install --git https://github.com/rivet-dev/jj-forklift.git";

/** True if `dir` (or an ancestor) is a colocated jj repo (.jj next to .git). */
export function isColocatedJjRepo(dir: string): boolean {
  let current = dir;
  // Walk up to the filesystem root looking for a `.jj` entry.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (fs.existsSync(path.join(current, ".jj"))) {
      return true;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return false;
    }
    current = parent;
  }
}

async function canRun(file: string, args: string[], cwd: string): Promise<boolean> {
  try {
    const result = await run(file, args, cwd);
    return result.exitCode === 0;
  } catch {
    return false;
  }
}

/**
 * Check all prerequisites for `cwd`. Returns the first blocking problem, or
 * `undefined` if everything looks good.
 */
export async function checkPrereqs(
  cwd: string
): Promise<PrereqProblem | undefined> {
  if (!isColocatedJjRepo(cwd)) {
    return {
      summary: "Not a Jujutsu repository",
      detail:
        "No .jj directory found. Forklift requires a colocated jj repo (.jj next to .git). Run 'jj git init --colocate' in your repository.",
      url: "https://github.com/jj-vcs/jj",
    };
  }

  if (!(await canRun(jjBinary(), ["--version"], cwd))) {
    return {
      summary: "jj not found",
      detail:
        "The jj (Jujutsu) executable could not be run. Install it, or set 'forklift.jjPath' to its location.",
      url: "https://github.com/jj-vcs/jj",
    };
  }

  if (!(await canRun(forkliftBinary(), ["--version"], cwd))) {
    return {
      summary: "forklift not found",
      detail: `The forklift executable could not be run. Install it with:\n${FORKLIFT_INSTALL}\nor set 'forklift.path' to its location.`,
      url: "https://github.com/rivet-dev/jj-forklift",
    };
  }

  if (!(await canRun("gh", ["--version"], cwd))) {
    return {
      summary: "GitHub CLI (gh) not found",
      detail:
        "The GitHub CLI 'gh' could not be run. Install it and authenticate with 'gh auth login'.",
      url: "https://cli.github.com/",
    };
  }

  if (!(await canRun("gh", ["auth", "status"], cwd))) {
    return {
      summary: "GitHub CLI not authenticated",
      detail: "Run 'gh auth login' to authenticate the GitHub CLI.",
      url: "https://cli.github.com/manual/gh_auth_login",
    };
  }

  return undefined;
}
