import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { pool } from "./db.js";
import { hashPassword, validEmail, validPassword } from "./security.js";
import { ensureStartupAdmin, startupAdminProblem } from './startup-admin.js';
try {
  if (process.argv[2] === "migrate") {
    await pool.query(await readFile("sql/001_auth.sql", "utf8"));
    await pool.query(await readFile("sql/002_traffic.sql", "utf8"));
    await pool.query(await readFile("sql/003_recovery_requests.sql", "utf8"));
    await pool.query(await readFile("sql/004_embedded.sql", "utf8"));
    await pool.query(await readFile("sql/005_embedded_management.sql", "utf8"));
    await pool.query(await readFile("sql/006_simulation_fleet.sql", "utf8"));
    const { rows } = await pool.query("SELECT to_regclass('embedded_simulation_links') IS NOT NULL AS ready");
    if (!rows[0]?.ready) throw new Error('Database setup did not create the simulation device links table.');
    console.log("Database ready, including Wokwi simulation device links.");
  } else if (process.argv[2] === 'startup-admin') {
    const result = await ensureStartupAdmin();
    const problem = startupAdminProblem(result);
    if (problem && process.argv.includes('--required')) throw new Error(problem);
    if (problem) console.warn(problem);
    else console.log(result.status === 'created' ? 'Configured startup administrator created.' : 'Startup administrator is active and the configured credentials match.');
  } else if (process.argv[2] === "check") {
    const { SEED_EMAIL: email, SEED_PASSWORD: password } = process.env;
    if (!validEmail(email) || !password)
      throw new Error(
        "Set SEED_EMAIL and SEED_PASSWORD to check the seed account.",
      );
    const { rows } = await pool.query(
      "SELECT active,role,password_hash FROM users WHERE email=$1",
      [email.trim().toLowerCase()],
    );
    const user = rows[0];
    const { verifyPassword } = await import("./security.js");
    console.log(
      JSON.stringify(
        {
          accountExists: Boolean(user),
          seedNameConfigured: Boolean(process.env.SEED_NAME),
          seedRoleValid: ["admin", "user"].includes(
            process.env.SEED_ROLE || "admin",
          ),
          seedPasswordMeetsPolicy: validPassword(password),
          accountActive: user?.active ?? false,
          accountIsAdmin: user?.role === 'admin',
          seedPasswordMatches: user
            ? await verifyPassword(password, user.password_hash)
            : false,
          loginUses: "SEED_EMAIL, not SEED_NAME",
        },
        null,
        2,
      ),
    );
  } else if (process.argv[2] === "user") {
    const {
      SEED_EMAIL: email,
      SEED_PASSWORD: password,
      SEED_NAME: name,
      SEED_ROLE: role = "admin",
    } = process.env;
    if (!validEmail(email))
      throw new Error("SEED_EMAIL must be a valid email address.");
    if (!validPassword(password))
      throw new Error(
        "SEED_PASSWORD must contain 12–128 characters. Update backend/.env, then run npm run user:create again.",
      );
    if (!name)
      throw new Error(
        "Set SEED_NAME in backend/.env (the display name, not the login identifier).",
      );
    if (!["admin", "user"].includes(role))
      throw new Error("SEED_ROLE must be admin or user.");
    const result = await pool.query(
      "INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,$3,$4,$5) ON CONFLICT(email) DO NOTHING RETURNING id",
      [
        randomUUID(),
        email.toLowerCase(),
        name,
        role,
        await hashPassword(password),
      ],
    );
    console.log(
      result.rowCount
        ? "User created."
        : "User already exists; password unchanged.",
    );
  } else throw new Error("Expected migrate, user, startup-admin or check");
} catch (error) {
  console.error(error instanceof Error && error.message ? error.message : "Command failed. Check PostgreSQL and the backend configuration.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
