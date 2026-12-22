import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, delimiter, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "smart-traffic-timer-"));
const compiler =
  process.env.CXX ||
  (process.platform === "win32" && existsSync("C:/msys64/ucrt64/bin/g++.exe")
    ? "C:/msys64/ucrt64/bin/g++.exe"
    : "g++");
const pathKey =
  Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ||
  "PATH";
const env = {
  ...process.env,
  [pathKey]: dirname(compiler) + delimiter + (process.env[pathKey] || ""),
};
const run = (command, args) => {
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    stdio: "inherit",
    windowsHide: true,
    timeout: 60000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} failed (${result.status})`);
};
try {
  const binary = join(
    directory,
    process.platform === "win32"
      ? "strict_timer_test.exe"
      : "strict_timer_test",
  );
  run(compiler, [
    "-std=c++17",
    ...(process.platform === "win32" ? ["-static"] : []),
    join(root, "strict_timer_test.cpp"),
    "-o",
    binary,
  ]);
  run(binary, []);
} finally {
  if (
    dirname(resolve(directory)) !== resolve(tmpdir()) ||
    !directory.startsWith(join(tmpdir(), "smart-traffic-timer-"))
  )
    throw new Error("Invalid test cleanup directory");
  rmSync(directory, { recursive: true, force: true });
}
