import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, win32 } from "node:path";
import { safetyError } from "../core/errors.js";
import type { TargetPaths } from "../core/types.js";

// Do not pass project names and paths through cmd.exe. Resolve only the desktop
// launcher's known Electron entry point and keep each user argument separate.
export function windowsCliEntry(script: string) {
  const match = /^"([^"\r\n]+)" "([^"\r\n]+)" %\*\r?$/mu.exec(script);
  const executable = match?.[1];
  const entry = match?.[2];
  if (!executable || !entry || !win32.isAbsolute(executable) ||
      !/^T3 Code(?: \([a-z]+\))?\.exe$/iu.test(win32.basename(executable)) ||
      entry !== win32.join(win32.dirname(executable), "resources", "server.asar", "apps", "server", "dist", "bin.mjs")) {
    throw safetyError("Unsupported T3 desktop CLI launcher. Update T3 Code or install t3.exe.");
  }
  return { executable, entry };
}

export function serviceCli(baseDir: string): string | undefined {
  const statePath = join(baseDir, "runtime", "service-state.json");
  if (!existsSync(statePath)) return undefined;
  let version: unknown;
  try {
    version = JSON.parse(readFileSync(statePath, "utf8"))?.activeVersion;
  } catch {
    return undefined;
  }
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[\da-z.-]+)?$/iu.test(version)) return undefined;
  const executable = join(baseDir, "runtime", "versions", version, "t3");
  try {
    accessSync(executable, constants.X_OK);
    return statSync(executable).isFile() ? executable : undefined;
  } catch {
    return undefined;
  }
}

export function runT3Cli(paths: TargetPaths, args: string[]): string {
  const installHome = join(homedir(), ".t3");
  const bin = join(installHome, "bin");
  const bundled = join(bin, process.platform === "win32" ? "t3.exe" : "t3");
  const launcher = join(bin, "t3.cmd");
  const env: NodeJS.ProcessEnv = { ...process.env, T3CODE_HOME: paths.t3Home };
  const service = process.platform === "win32" ? undefined : serviceCli(installHome);
  let command = existsSync(bundled) ? bundled : service ?? "t3";
  const argv = [...args, "--base-dir", paths.t3Home];
  if (process.platform === "win32" && command === "t3" && existsSync(launcher)) {
    const { executable, entry } = windowsCliEntry(readFileSync(launcher, "utf8"));
    command = executable;
    argv.unshift(entry);
    Object.assign(env, { ELECTRON_RUN_AS_NODE: "1", T3CODE_DESKTOP_CLI_LAUNCHER: "1", T3CODE_CLI_PATH: launcher });
  }
  return execFileSync(command, argv, { encoding: "utf8", stdio: "pipe", timeout: 30_000, env });
}
