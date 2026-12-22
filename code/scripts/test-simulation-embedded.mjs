// Uses a fresh local PostgreSQL cluster; never reads the configured DATABASE_URL.
import { spawn, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  existsSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import pg from "../Web/backend/node_modules/pg/lib/index.js";
const root = fileURLToPath(new URL("..", import.meta.url));
const uploadsOnly = process.argv.includes("--uploads-only");
const simulationUiOnly = process.argv.includes('--simulation-ui-only');
const uiOnly = process.argv.includes('--ui-only') || simulationUiOnly;
const fleetOnly = process.argv.includes('--fleet-only');
const demoOnly = process.argv.includes('--demo-only');
const backend = join(root, "Web/backend"),
  windows = process.platform === "win32";
const pgBin = process.env.TEST_POSTGRES_BIN || "";
const pgTool = (name) =>
  pgBin ? join(pgBin, name + (windows ? ".exe" : "")) : name;
const python =
  process.env.TRAFFIC_SIM_PYTHON ||
  [join(root,'Simulation/.venv'),join(backend,'inference/.venv')].map(directory=>join(directory,windows?'Scripts/python.exe':'bin/python')).find(existsSync) || (windows?'python':'python3');
const directory = mkdtempSync(join(tmpdir(), "smart-traffic-test-db-")),
  data = join(directory, "data");
const pathKey =
  Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ||
  "PATH";
const toolPaths =
  windows && existsSync("C:/msys64/ucrt64/bin") ? ["C:/msys64/ucrt64/bin"] : [];
const env = {
  ...process.env,
  [pathKey]: [...toolPaths, process.env[pathKey] || ""].join(delimiter),
  TRAFFIC_SIM_PYTHON: python,
  SIMULATION_REQUIRE_FIXTURES: "1",
  NODE_ENV: "development",
};
delete env.DATABASE_URL;
let postgres,
  logs = "",
  pool;
async function run(command, args, cwd = root) {
  console.log(`Running ${command} ${args.join(" ")}`);
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: "inherit",
    windowsHide: true,
  });
  await new Promise((done, reject) => {
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0
        ? done()
        : reject(new Error(`Check failed (${code}): ${command}`)),
    );
  });
}
try {
  const probe = createServer();
  await new Promise((r) => probe.listen(0, "127.0.0.1", r));
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  await run(pgTool("initdb"), [
    "-D",
    data,
    "-U",
    "traffic_test",
    "--auth=trust",
    "--no-sync",
    "--encoding=UTF8",
    "--no-locale",
  ]);
  postgres = spawn(
    pgTool("postgres"),
    ["-D", data, "-p", String(port), "-h", "127.0.0.1", "-F"],
    { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  postgres.on("error", (error) => {
    logs = error.message;
  });
  for (const stream of [postgres.stdout, postgres.stderr])
    stream.on("data", (chunk) => {
      logs = (logs + chunk).slice(-4000);
    });
  const connectionString = `postgres://traffic_test@127.0.0.1:${port}/postgres`;
  pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 500,
    max: 1,
  });
  const deadline = Date.now() + 30000;
  let ready = false;
  while (Date.now() < deadline) {
    try {
      await pool.query("SELECT 1");
      ready = true;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  if (!ready) throw new Error("Isolated PostgreSQL failed to start: " + logs);
  await pool.query("CREATE DATABASE traffic_test");
  await pool.end();
  env.DATABASE_URL = `postgres://traffic_test@127.0.0.1:${port}/traffic_test`;
  pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 1 });
  for (const file of readdirSync(join(backend, "sql"))
    .filter((file) => /^\d+.*\.sql$/.test(file))
    .sort())
    await pool.query(readFileSync(join(backend, "sql", file), "utf8"));
  await pool.end();
  pool = undefined;
  if (!uploadsOnly && !uiOnly && !fleetOnly && !demoOnly) {
    await run(
      process.execPath,
      ["scripts/build.mjs"],
      join(root, "Simulation"),
    );
    await run(
      python,
      ["tests/make_policy_fixture.py"],
      join(root, "Simulation"),
    );
    await run(python, ['tests/reward_profile_test.py'], join(root, 'Simulation'));
    await run(
      process.execPath,
      [
        "--test",
        "tests/companion.test.cjs",
        "tests/lifecycle.test.cjs",
        "tests/runtime.test.cjs",
        "tests/demo.test.cjs",
        "tests/reward-contract.test.cjs",
      ],
      join(root, "Simulation"),
    );
    await run(process.execPath, ["test-timer.mjs"], join(root, "Embedded"));
    await run(
      process.execPath,
      [
        "--import",
        "tsx",
        "--test",
        "src/simulation.integration.ts",
        "src/embedded.integration.ts",
      ],
      backend,
    );
  }
  if (demoOnly) {
    await run(process.execPath, ['--import', 'tsx', '--test', 'src/prepared-demo.integration.ts'], backend);
    await run(process.execPath, ['scripts/start-demo.mjs', '--check']);
  }
  if (fleetOnly || (!uploadsOnly && !uiOnly && !demoOnly)) await run(process.execPath,['--import','tsx','--test','src/fleet.integration.ts'],backend);
  if (uploadsOnly || process.argv.includes("--stress-uploads"))
    await run(
      process.execPath,
      [
        "--max-old-space-size=2048",
        "--import",
        "tsx",
        "--test",
        "src/uploads.integration.ts",
      ],
      backend,
    );
  if (uiOnly || process.argv.includes("--ui")) {
    const npmCli = windows
      ? join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js")
      : process.env.npm_execpath;
    if (!npmCli)
      throw new Error("Set npm_execpath to npm-cli.js for UI checks");
    for (const check of [
      ...(simulationUiOnly ? [] : ["test:smoke"]),
      "test:simulation",
      "test:simulation-web",
    ])
      await run(
        process.execPath,
        [npmCli, "run", check],
        join(root, "Desktop"),
      );
  }
  console.log(
    uiOnly ? 'PASS isolated browser / Desktop UI verification.' : uploadsOnly
      ? "PASS isolated maximum-size upload verification."
      : "PASS isolated simulation / ESP32 verification (policy fixtures required; no fixture skips).",
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool?.end();
  if (postgres) {
    spawnSync(pgTool("pg_ctl"), ["-D", data, "-m", "fast", "-w", "stop"], {
      env,
      windowsHide: true,
      stdio: "ignore",
      timeout: 30000,
    });
    if (postgres.exitCode === null) {
      const exited = new Promise((r) => postgres.once("exit", r));
      postgres.kill();
      await exited;
    }
  }
  if (
    dirname(resolve(directory)) !== resolve(tmpdir()) ||
    !directory.startsWith(join(tmpdir(), "smart-traffic-test-db-"))
  )
    throw new Error("Invalid database cleanup directory");
  rmSync(directory, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  });
}
