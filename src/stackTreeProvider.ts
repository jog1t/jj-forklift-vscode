// Renders the forklift stack as an ordered chain (tip at top, matching the jj
// convention). Forklift enforces a single linear owned stack, so this is a
// ladder, not a DAG: frozen dependencies (the base) sit below the owned
// changes.

import * as vscode from "vscode";
import {
  fetchStatus,
  StatusError,
  StatusFrozenDependency,
  StatusOwnedPr,
  StatusReport,
} from "./status";
import { PrereqProblem, checkPrereqs } from "./prereqs";

export type StackNodeKind =
  | "ownedPr"
  | "ownedPrUnsubmitted"
  | "frozenDep"
  | "suggested"
  | "problemsHeader"
  | "problem"
  | "placeholder";

export class StackNode extends vscode.TreeItem {
  constructor(
    readonly kind: StackNodeKind,
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState = vscode
      .TreeItemCollapsibleState.None,
    /** Children for expandable nodes (e.g. the Problems section). */
    readonly children: StackNode[] = []
  ) {
    super(label, collapsibleState);
  }

  /** PR number when this node maps to a pull request. */
  prNumber?: number;
  /** jj change id when this node maps to a change. */
  changeId?: string;
  /** Bookmark/branch identifier for frozen dependencies. */
  target?: string;
}

export class StackTreeProvider implements vscode.TreeDataProvider<StackNode> {
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<
    StackNode | undefined
  >();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private cache: StackNode[] | undefined;
  private loading = false;

  /** Last successfully fetched status, for commands that need context. */
  private lastReport: StatusReport | undefined;

  constructor(
    private readonly getCwd: () => string | undefined,
    private readonly view: () => vscode.TreeView<StackNode> | undefined
  ) {}

  get report(): StatusReport | undefined {
    return this.lastReport;
  }

  refresh(): void {
    this.cache = undefined;
    this._onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: StackNode): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: StackNode): Promise<StackNode[]> {
    if (element) {
      return element.children;
    }
    if (this.cache) {
      return this.cache;
    }
    this.cache = await this.buildRoot();
    return this.cache;
  }

  private setViewMessage(message: string | undefined): void {
    const v = this.view();
    if (v) {
      v.message = message;
    }
  }

  private async buildRoot(): Promise<StackNode[]> {
    const cwd = this.getCwd();
    if (!cwd) {
      this.setViewMessage(undefined);
      return [placeholder("Open a folder to use Forklift.")];
    }

    this.loading = true;
    this.setViewMessage("Loading…");
    try {
      const prereq = await checkPrereqs(cwd);
      if (prereq) {
        return [prereqPlaceholder(prereq)];
      }

      const report = await fetchStatus(cwd);
      this.lastReport = report;
      this.setViewMessage(this.headerMessage(report));
      return this.buildNodes(report);
    } catch (err) {
      this.setViewMessage(undefined);
      return [this.errorPlaceholder(err)];
    } finally {
      this.loading = false;
    }
  }

  private headerMessage(report: StatusReport): string {
    return `${report.repo} · ${report.username} · trunk: ${report.trunk}`;
  }

  private buildNodes(report: StatusReport): StackNode[] {
    const nodes: StackNode[] = [];

    // Suggested next command (run via inline action).
    if (report.suggested_next_command) {
      const suggested = new StackNode(
        "suggested",
        report.suggested_next_command
      );
      suggested.description = "suggested";
      suggested.iconPath = new vscode.ThemeIcon("lightbulb");
      suggested.tooltip = "Run the suggested forklift command";
      suggested.command = {
        command: "forklift.runSuggestedCommand",
        title: "Run Suggested Command",
        arguments: [report.suggested_next_command],
      };
      nodes.push(suggested);
    }

    // Owned changes: bottom-to-top in the report; reverse so the tip is on top.
    const owned = [...report.owned_prs].reverse();
    for (const pr of owned) {
      nodes.push(ownedNode(pr));
    }

    // Frozen dependencies form the base of the stack, below owned changes.
    for (const dep of report.frozen_dependencies) {
      nodes.push(frozenNode(dep));
    }

    if (nodes.length === 0 || owned.length === 0) {
      nodes.push(
        placeholder(
          "No owned changes. Create one with jj, then Submit.",
          "info"
        )
      );
    }

    // Problems section (superset including merge blockers).
    if (report.problems.length > 0) {
      const children = report.problems.map((p) => {
        const node = new StackNode("problem", p);
        node.iconPath = new vscode.ThemeIcon(
          "warning",
          new vscode.ThemeColor("list.warningForeground")
        );
        node.tooltip = p;
        return node;
      });
      const header = new StackNode(
        "problemsHeader",
        `Problems (${report.problems.length})`,
        vscode.TreeItemCollapsibleState.Expanded,
        children
      );
      header.iconPath = new vscode.ThemeIcon("alert");
      nodes.push(header);
    }

    return nodes;
  }

  private errorPlaceholder(err: unknown): StackNode {
    let label = "Failed to load forklift status";
    let detail = "";
    if (err instanceof StatusError) {
      label = err.message;
      detail = err.stderr ?? "";
    } else if (err instanceof Error) {
      detail = err.message;
    }
    const node = placeholder(label, "error");
    node.tooltip = detail || label;
    return node;
  }

  get isLoading(): boolean {
    return this.loading;
  }
}

function placeholder(
  label: string,
  icon: "info" | "error" | "warning" = "info"
): StackNode {
  const node = new StackNode("placeholder", label);
  const map = { info: "info", error: "error", warning: "warning" } as const;
  node.iconPath = new vscode.ThemeIcon(map[icon]);
  node.tooltip = label;
  return node;
}

function prereqPlaceholder(problem: PrereqProblem): StackNode {
  const node = new StackNode("placeholder", problem.summary);
  node.iconPath = new vscode.ThemeIcon("error");
  node.tooltip = problem.detail;
  // Stash for the activation-time notification.
  (node as unknown as { prereq: PrereqProblem }).prereq = problem;
  return node;
}

export function nodePrereq(node: StackNode): PrereqProblem | undefined {
  return (node as unknown as { prereq?: PrereqProblem }).prereq;
}

function ownedNode(pr: StatusOwnedPr): StackNode {
  const submitted = pr.pr_number != null;
  const node = new StackNode(
    submitted ? "ownedPr" : "ownedPrUnsubmitted",
    pr.title || "(no description)"
  );
  node.changeId = pr.change_id;
  node.prNumber = pr.pr_number ?? undefined;

  const ref = submitted ? `#${pr.pr_number}` : "new";
  node.description = `${ref} · ${pr.action}`;
  node.iconPath = ownedIcon(pr);

  const lines = [
    pr.title,
    "",
    `change: ${pr.change_id}`,
    `commit: ${pr.commit_id}`,
    `branch: ${pr.base_branch} → ${pr.head_branch}`,
    `action: ${pr.action}`,
  ];
  if (pr.bookmark_problem) {
    lines.push("", `⚠ ${pr.bookmark_problem}`);
  }
  node.tooltip = new vscode.MarkdownString(lines.join("\n"));

  if (submitted) {
    node.command = {
      command: "forklift.openPr",
      title: "Open Pull Request",
      arguments: [node],
    };
  }
  return node;
}

function ownedIcon(pr: StatusOwnedPr): vscode.ThemeIcon {
  if (pr.bookmark_problem || pr.action === "blocked") {
    return new vscode.ThemeIcon(
      "error",
      new vscode.ThemeColor("list.errorForeground")
    );
  }
  switch (pr.action) {
    case "create":
      return new vscode.ThemeIcon("git-pull-request-create");
    case "update":
      return new vscode.ThemeIcon("git-pull-request-draft");
    case "unchanged":
      return new vscode.ThemeIcon("git-pull-request");
    default:
      return new vscode.ThemeIcon("git-pull-request");
  }
}

function frozenNode(dep: StatusFrozenDependency): StackNode {
  const node = new StackNode("frozenDep", dep.title || dep.bookmark);
  node.prNumber = dep.pr_number;
  node.changeId = dep.change_id;
  node.target = dep.bookmark;
  node.description = `#${dep.pr_number} · frozen · ${dep.state}`;
  node.iconPath = new vscode.ThemeIcon("lock");

  const lines = [
    dep.title,
    "",
    `bookmark: ${dep.bookmark}`,
    `change: ${dep.change_id}`,
    `commit: ${dep.commit_id}`,
    `state: ${dep.state}`,
  ];
  if (dep.problem) {
    lines.push("", `⚠ ${dep.problem}`);
  }
  node.tooltip = new vscode.MarkdownString(lines.join("\n"));
  node.command = {
    command: "forklift.openPr",
    title: "Open Pull Request",
    arguments: [node],
  };
  return node;
}
