// Process invocation helpers.
//
// Read commands (status --json) run via execFile and return captured output.
// Mutating commands run in an integrated terminal so the user sees live output
// and can answer any interactive prompts.

import { execFile } from "child_process";
import * as vscode from "vscode";

export interface CliResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function config() {
  return vscode.workspace.getConfiguration("forklift");
}

export function forkliftBinary(): string {
  return config().get<string>("path", "forklift");
}

export function jjBinary(): string {
  return config().get<string>("jjPath", "jj");
}

/**
 * Run an executable without a shell and capture its output. Never rejects on a
 * non-zero exit; the caller inspects `exitCode`. Rejects only when the binary
 * cannot be spawned at all (e.g. ENOENT).
 */
export function run(
  file: string,
  args: string[],
  cwd: string
): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { cwd, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error && typeof (error as NodeJS.ErrnoException).code === "string") {
          // Spawn failure (binary not found, not executable, etc).
          reject(error);
          return;
        }
        const exitCode =
          error && typeof (error as { code?: number }).code === "number"
            ? (error as { code: number }).code
            : 0;
        resolve({ stdout, stderr, exitCode });
      }
    );
  });
}

export function runForklift(args: string[], cwd: string): Promise<CliResult> {
  return run(forkliftBinary(), args, cwd);
}

export function runJj(args: string[], cwd: string): Promise<CliResult> {
  return run(jjBinary(), args, cwd);
}

let sharedTerminal: vscode.Terminal | undefined;

function getTerminal(): vscode.Terminal {
  if (!sharedTerminal || sharedTerminal.exitStatus !== undefined) {
    sharedTerminal = vscode.window.createTerminal({ name: "Forklift" });
  }
  return sharedTerminal;
}

export function disposeTerminal(): void {
  sharedTerminal?.dispose();
  sharedTerminal = undefined;
}

/**
 * Quote an argument for a POSIX-ish shell. Terminals run through a shell, so
 * arguments with spaces or special characters must be quoted. Single-quote and
 * escape embedded single quotes.
 */
function shellQuote(arg: string): string {
  if (/^[A-Za-z0-9_./:@%+=-]+$/.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * Send a command line to the shared Forklift terminal and reveal it. Used for
 * mutating forklift/jj commands so the user sees output and prompts.
 */
export function runInTerminal(binary: string, args: string[]): void {
  const terminal = getTerminal();
  terminal.show(true);
  const line = [binary, ...args].map(shellQuote).join(" ");
  terminal.sendText(line, true);
}
