import { randomUUID } from 'node:crypto';
import { pool } from './db.js';
import { hashPassword, validEmail, validPassword, verifyPassword } from './security.js';

type Configuration = { SEED_EMAIL?: string; SEED_PASSWORD?: string; SEED_NAME?: string; SEED_ROLE?: string };
export type StartupAdminResult =
  | { status: 'not-configured' }
  | { status: 'created'; id: string }
  | { status: 'existing'; id: string; active: boolean; isAdmin: boolean; passwordMatches: boolean };

// These values bootstrap a missing account. Existing database credentials remain
// authoritative, including passwords changed through account recovery/settings.
export async function ensureStartupAdmin(configuration: Configuration = process.env): Promise<StartupAdminResult> {
  const password = configuration.SEED_PASSWORD;
  if (!password || (configuration.SEED_ROLE || 'admin') !== 'admin') return { status: 'not-configured' };
  const email = configuration.SEED_EMAIL?.trim().toLowerCase();
  if (!validEmail(email)) throw new Error('Set a valid SEED_EMAIL in Web/backend/.env to create the startup administrator.');
  const existing = async () => {
    const row = (await pool.query('SELECT id,role,active,password_hash FROM users WHERE email=$1', [email])).rows[0];
    if (!row) return undefined;
    return { status: 'existing' as const, id: row.id as string, active: Boolean(row.active), isAdmin: row.role === 'admin', passwordMatches: await verifyPassword(password, row.password_hash) };
  };
  const current = await existing();
  if (current) return current;
  if (!validPassword(password)) throw new Error('SEED_PASSWORD must contain 12–128 characters to create the startup administrator.');
  const name = configuration.SEED_NAME?.trim();
  if (!name || name.length > 200) throw new Error('Set SEED_NAME to a display name of 1–200 characters in Web/backend/.env.');
  const result = await pool.query(
    "INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,$3,'admin',$4) ON CONFLICT(email) DO NOTHING RETURNING id",
    [randomUUID(), email, name, await hashPassword(password)],
  );
  if (result.rows[0]) return { status: 'created', id: result.rows[0].id };
  // Another startup may have inserted the account while its hash was derived.
  const concurrent = await existing();
  if (!concurrent) throw new Error('Startup administrator changed during provisioning. Start the backend again.');
  return concurrent;
}

export function startupAdminProblem(result: StartupAdminResult) {
  if (result.status === 'not-configured') return 'Set SEED_EMAIL, SEED_NAME, SEED_ROLE=admin and SEED_PASSWORD in Web/backend/.env for the startup administrator.';
  if (result.status === 'created') return '';
  if (!result.isAdmin) return 'SEED_EMAIL belongs to an existing non-admin account. Choose a different email for the startup administrator.';
  if (!result.active) return 'The account configured by SEED_EMAIL is disabled. Contact an active administrator to restore access.';
  if (!result.passwordMatches) return 'The existing startup administrator has a different saved password. Editing SEED_PASSWORD does not reset an existing account; use password recovery or its current password.';
  return '';
}
