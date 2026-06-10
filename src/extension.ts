import * as vscode from "vscode";
import { StackTreeProvider, StackNode, nodePrereq } from "./stackTreeProvider";
import { registerCommands } from "./commands";
import { disposeTerminal } from "./cli";

let refreshTimer: NodeJS.Timeout | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const getCwd = (): string | undefined =>
    vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

  let treeView: vscode.TreeView<StackNode> | undefined;
  const provider = new StackTreeProvider(getCwd, () => treeView);

  treeView = vscode.window.createTreeView("forkliftStack", {
    treeDataProvider: provider,
    showCollapseAll: false,
  });
  context.subscriptions.push(treeView);

  // Debounced refresh shared by terminal mutations and the file watcher.
  // forklift status reaches GitHub via gh, so we never refresh on a tight loop.
  const scheduleRefresh = (delayMs = 1500): void => {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
    }
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      provider.refresh();
    }, delayMs);
  };

  registerCommands(context, { provider, getCwd, scheduleRefresh });

  setupJjWatcher(context, scheduleRefresh);
  reactToConfigChanges(context, provider);
  surfacePrereqProblem(provider);

  context.subscriptions.push({ dispose: disposeTerminal });
}

export function deactivate(): void {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
  }
  disposeTerminal();
}

/**
 * Watch jj's op-heads and bookmark state to catch external `jj` edits. We avoid
 * watching every file (jj snapshots on each save) and debounce hard, because
 * status calls hit the network.
 */
function setupJjWatcher(
  context: vscode.ExtensionContext,
  scheduleRefresh: (delayMs?: number) => void
): void {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    return;
  }

  const enabled = () =>
    vscode.workspace
      .getConfiguration("forklift")
      .get<boolean>("autoRefreshOnJjChange", true);

  // op_heads moves on every jj operation; bookmarks move when refs change.
  const pattern = new vscode.RelativePattern(
    folder,
    ".jj/repo/op_heads/**"
  );
  const watcher = vscode.workspace.createFileSystemWatcher(pattern);
  const onChange = () => {
    if (enabled()) {
      scheduleRefresh(2000);
    }
  };
  watcher.onDidCreate(onChange);
  watcher.onDidChange(onChange);
  watcher.onDidDelete(onChange);
  context.subscriptions.push(watcher);
}

function reactToConfigChanges(
  context: vscode.ExtensionContext,
  provider: StackTreeProvider
): void {
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("forklift.path") || e.affectsConfiguration("forklift.jjPath")) {
        provider.refresh();
      }
    })
  );
}

/**
 * On first load, if the root node is a prereq problem, raise a notification
 * with a docs link so the user isn't left staring at a tree placeholder.
 */
function surfacePrereqProblem(provider: StackTreeProvider): void {
  provider
    .getChildren()
    .then((nodes) => {
      const prereq = nodes.map(nodePrereq).find((p) => p !== undefined);
      if (!prereq) {
        return;
      }
      const buttons = prereq.url ? ["Open Docs"] : [];
      vscode.window
        .showWarningMessage(`Forklift: ${prereq.detail}`, ...buttons)
        .then((choice) => {
          if (choice === "Open Docs" && prereq.url) {
            vscode.env.openExternal(vscode.Uri.parse(prereq.url));
          }
        });
    })
    .then(undefined, () => {
      /* ignore: tree will show its own error placeholder */
    });
}
