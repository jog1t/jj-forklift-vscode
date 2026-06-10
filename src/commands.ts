// Command handlers. Forklift mutations and jj primitives run in the integrated
// terminal (live output + interactive prompts); read-only "open PR" runs
// detached. The tree refreshes after a mutating run completes.

import * as vscode from "vscode";
import { runForklift, runInTerminal, jjBinary, forkliftBinary } from "./cli";
import { StackNode } from "./stackTreeProvider";
import { StackTreeProvider } from "./stackTreeProvider";

export interface CommandContext {
  provider: StackTreeProvider;
  getCwd: () => string | undefined;
  /** Schedule a debounced refresh after a terminal mutation likely finished. */
  scheduleRefresh: () => void;
}

async function requireCwd(
  ctx: CommandContext
): Promise<string | undefined> {
  const cwd = ctx.getCwd();
  if (!cwd) {
    vscode.window.showWarningMessage(
      "Forklift: open a folder containing a jj repository first."
    );
    return undefined;
  }
  return cwd;
}

/** Run a forklift mutation in the terminal and schedule a refresh. */
function forkliftInTerminal(ctx: CommandContext, args: string[]): void {
  runInTerminal(forkliftBinary(), args);
  ctx.scheduleRefresh();
}

function jjInTerminal(ctx: CommandContext, args: string[]): void {
  runInTerminal(jjBinary(), args);
  ctx.scheduleRefresh();
}

export function registerCommands(
  context: vscode.ExtensionContext,
  ctx: CommandContext
): void {
  const register = (id: string, handler: (...args: any[]) => any) => {
    context.subscriptions.push(vscode.commands.registerCommand(id, handler));
  };

  register("forklift.refresh", () => ctx.provider.refresh());

  register("forklift.submit", async () => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    forkliftInTerminal(ctx, ["submit"]);
  });

  register("forklift.submitYes", async () => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    forkliftInTerminal(ctx, ["submit", "--yes"]);
  });

  register("forklift.sync", async () => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    forkliftInTerminal(ctx, ["sync"]);
  });

  register("forklift.syncSubmit", async () => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    forkliftInTerminal(ctx, ["sync", "--submit"]);
  });

  register("forklift.merge", async () => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    await handleMerge(ctx);
  });

  register("forklift.get", async () => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    const target = await vscode.window.showInputBox({
      title: "Forklift: Get Stack",
      prompt: "PR number, PR URL, head branch, or jj change-id prefix",
      placeHolder: "123",
      ignoreFocusOut: true,
    });
    if (!target) {
      return;
    }
    forkliftInTerminal(ctx, ["get", target.trim()]);
  });

  register("forklift.repair", async (node?: StackNode) => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    const target = await resolveTarget(
      node,
      "Forklift: Repair",
      "PR number, branch, or change-id prefix"
    );
    if (target === undefined) {
      return;
    }
    forkliftInTerminal(ctx, target ? ["repair", target] : ["repair"]);
  });

  register("forklift.unfreeze", async (node?: StackNode) => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    const target = node?.target ?? node?.changeId;
    const resolved =
      target ??
      (await vscode.window.showInputBox({
        title: "Forklift: Unfreeze Revision",
        prompt: "Bookmark, branch, or change-id of the frozen revision",
        ignoreFocusOut: true,
      }));
    if (!resolved) {
      return;
    }
    forkliftInTerminal(ctx, ["unfreeze", resolved]);
  });

  register("forklift.openPr", async (node?: StackNode) => {
    const cwd = await requireCwd(ctx);
    if (!cwd) {
      return;
    }
    // `forklift pr` opens a browser and exits; run detached, no terminal noise.
    const args = ["pr"];
    if (node?.prNumber != null) {
      args.push(String(node.prNumber));
    }
    const result = await runForklift(args, cwd);
    if (result.exitCode !== 0) {
      vscode.window.showErrorMessage(
        `forklift pr failed: ${(result.stderr || result.stdout).trim()}`
      );
    }
  });

  register("forklift.runSuggestedCommand", async (command?: string) => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    const cmd = command ?? ctx.provider.report?.suggested_next_command;
    if (!cmd) {
      return;
    }
    const args = parseForkliftSuggestion(cmd);
    if (!args) {
      vscode.window.showInformationMessage(
        `Suggested command: ${cmd}`
      );
      return;
    }
    forkliftInTerminal(ctx, args);
  });

  // jj primitives ---------------------------------------------------------

  register("forklift.jjNew", async () => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    jjInTerminal(ctx, ["new"]);
  });

  register("forklift.jjDescribe", async (node?: StackNode) => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    const message = await vscode.window.showInputBox({
      title: "jj: Describe Change",
      prompt: "Commit message",
      ignoreFocusOut: true,
    });
    if (!message) {
      return;
    }
    const args = ["describe"];
    if (node?.changeId) {
      args.push(node.changeId);
    }
    args.push("-m", message);
    jjInTerminal(ctx, args);
  });

  register("forklift.jjEdit", async (node?: StackNode) => {
    if (!(await requireCwd(ctx))) {
      return;
    }
    const changeId =
      node?.changeId ??
      (await vscode.window.showInputBox({
        title: "jj: Edit Change",
        prompt: "Change id to edit",
        ignoreFocusOut: true,
      }));
    if (!changeId) {
      return;
    }
    jjInTerminal(ctx, ["edit", changeId]);
  });
}

async function handleMerge(ctx: CommandContext): Promise<void> {
  const report = ctx.provider.report;
  const blockers = report?.merge_blockers ?? [];
  const confirmEnabled = vscode.workspace
    .getConfiguration("forklift")
    .get<boolean>("confirmBeforeMerge", true);

  if (blockers.length > 0) {
    const detail = blockers.map((b) => `• ${b}`).join("\n");
    const choice = await vscode.window.showWarningMessage(
      "Forklift reports merge blockers. Merge anyway?",
      { modal: true, detail },
      "Merge anyway"
    );
    if (choice !== "Merge anyway") {
      return;
    }
  } else if (confirmEnabled) {
    const choice = await vscode.window.showWarningMessage(
      "Merge the stack by fast-forwarding trunk?",
      { modal: true },
      "Merge"
    );
    if (choice !== "Merge") {
      return;
    }
  }
  forkliftInTerminal(ctx, ["merge"]);
}

/**
 * Resolve a target from a node, otherwise prompt. Returns:
 *  - a non-empty string target,
 *  - "" when the user confirmed an empty (defaulted) target,
 *  - undefined when cancelled.
 */
async function resolveTarget(
  node: StackNode | undefined,
  title: string,
  prompt: string
): Promise<string | undefined> {
  if (node?.prNumber != null) {
    return String(node.prNumber);
  }
  if (node?.changeId) {
    return node.changeId;
  }
  const value = await vscode.window.showInputBox({
    title,
    prompt,
    ignoreFocusOut: true,
  });
  if (value === undefined) {
    return undefined;
  }
  return value.trim();
}

/**
 * Parse a `suggested_next_command` string (e.g. "forklift submit") into
 * forklift args. Returns undefined if it isn't a recognizable forklift command
 * (the extension only runs known subcommands; anything else is shown as info).
 */
function parseForkliftSuggestion(command: string): string[] | undefined {
  const parts = command.trim().split(/\s+/);
  if (parts.length === 0 || parts[0] !== "forklift") {
    return undefined;
  }
  const args = parts.slice(1);
  const known = new Set([
    "submit",
    "sync",
    "merge",
    "get",
    "repair",
    "unfreeze",
    "status",
    "pr",
  ]);
  if (args.length === 0 || !known.has(args[0])) {
    return undefined;
  }
  return args;
}
