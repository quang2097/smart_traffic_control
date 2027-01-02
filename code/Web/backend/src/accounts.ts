import { Router, type Request } from 'express';
import { pool } from './db.js';
import { digest } from './security.js';

export function accountsRouter(sessionToken: (req: Request) => string) {
  const router = Router();
  router.use('/users', async (req, res, next) => {
    const token = sessionToken(req);
    const actor = token && (await pool.query('SELECT u.id,u.role FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active=true', [digest(token)])).rows[0];
    if (!actor) { res.status(401).json({ message: 'Vui lòng đăng nhập.' }); return; }
    if (actor.role !== 'admin') { res.status(403).json({ message: 'Chỉ quản trị viên được quản lý tài khoản.' }); return; }
    next();
  });
  router.get('/users', async (_req, res) => {
    const result = await pool.query('SELECT id,email,name,role,active,created_at FROM users ORDER BY created_at DESC,id');
    res.json({ users: result.rows });
  });
  router.post('/users/:id/:action', async (req, res) => {
    const { id, action } = req.params;
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id) || !['lock', 'unlock', 'delete'].includes(action)) {
      res.status(400).json({ message: 'Thao tác tài khoản không hợp lệ.' }); return;
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Lock in a consistent order so competing administrators cannot disable
      // each other based on stale authorization or leave no active admin.
      await client.query('SELECT id FROM users ORDER BY id FOR UPDATE');
      const actor = (await client.query('SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active=true AND u.role=\'admin\'', [digest(sessionToken(req))])).rows[0];
      const reject = async (status: number, message: string) => { await client.query('ROLLBACK'); res.status(status).json({ message }); };
      if (!actor) { await reject(401, 'Phiên quản trị đã hết hạn.'); return; }
      if (actor.id === id.toLowerCase()) { await reject(409, 'Không thể khóa hoặc xóa tài khoản đang sử dụng.'); return; }
      const target = (await client.query('SELECT email FROM users WHERE id=$1', [id])).rows[0];
      if (!target) { await reject(404, 'Không tìm thấy tài khoản.'); return; }
      if (action === 'delete' && req.body?.email !== target.email) { await reject(400, 'Nhập đúng email để xác nhận xóa tài khoản.'); return; }
      if (action === 'delete') await client.query('DELETE FROM users WHERE id=$1', [id]);
      else await client.query('UPDATE users SET active=$2 WHERE id=$1', [id, action === 'unlock']);
      if (action !== 'unlock') {
        for (const table of ['sessions', 'email_otps', 'password_resets']) await client.query(`DELETE FROM ${table} WHERE user_id=$1`, [id]);
      }
      await client.query('COMMIT');
      res.json({ message: action === 'delete' ? 'Đã xóa tài khoản.' : action === 'lock' ? 'Đã khóa tài khoản và thu hồi phiên đăng nhập.' : 'Đã mở khóa tài khoản.' });
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  });
  return router;
}
