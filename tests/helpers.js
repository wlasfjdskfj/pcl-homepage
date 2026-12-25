export function normSql(sql) {
  return String(sql).replace(/\s+/g, ' ').trim();
}

// 覆盖本项目测试涉及的最小 D1 SQL 子集（Map 模拟表数据）
export class FakeD1 {
  constructor() {
    this.sessions = new Map();
    this.loginLimits = new Map();
    this.failSessionInsert = null;
  }

  prepare(sql) {
    const db = this;
    const s = normSql(sql);
    let args = [];
    const stmt = {
      bind(...values) { args = values; return stmt; },
      async first() { return stmt._first(); },
      async run() { return stmt._run(); },
      async all() { return { results: [] }; },
      _first() {
        if (s.startsWith('SELECT token FROM admin_sessions')) {
          const exp = db.sessions.get(args[0]);
          return exp && exp > args[1] ? { token: args[0] } : null;
        }
        if (s.startsWith('SELECT locked_until FROM admin_login_limits')) {
          const row = db.loginLimits.get(args[0]);
          return row ? { locked_until: row.locked_until } : null;
        }
        if (s.startsWith('SELECT fails, locked_until FROM admin_login_limits')) {
          const row = db.loginLimits.get(args[0]);
          return row ? { fails: row.fails, locked_until: row.locked_until } : null;
        }
        return null;
      },
      _run() {
        if (s.startsWith('CREATE TABLE')) return { success: true };
        if (s.startsWith('INSERT INTO admin_sessions')) {
          if (db.failSessionInsert) throw db.failSessionInsert;
          db.sessions.set(args[0], Number(args[1]));
          return { success: true };
        }
        if (s.startsWith('DELETE FROM admin_sessions WHERE token = ?')) {
          db.sessions.delete(args[0]);
          return { success: true };
        }
        if (s.startsWith('DELETE FROM admin_sessions WHERE expires < ?')) {
          for (const [token, exp] of db.sessions) if (exp < args[0]) db.sessions.delete(token);
          return { success: true };
        }
        if (s.startsWith('INSERT INTO admin_login_limits')) {
          // args: ip, window_start(bucketStart), now, now
          const [ip, bucket, nowA, nowB] = args;
          const row = db.loginLimits.get(ip);
          if (!row) {
            db.loginLimits.set(ip, { ip, window_start: bucket, fails: 1, locked_until: 0, updated_at: nowA });
          } else {
            const reset = row.window_start !== bucket || (row.locked_until > 0 && row.locked_until <= nowB);
            row.fails = reset ? 1 : row.fails + 1;
            row.window_start = bucket;
            row.updated_at = nowA;
          }
          return { success: true };
        }
        if (s.startsWith('UPDATE admin_login_limits SET locked_until')) {
          const [maxFails, lockUntil, ip] = args;
          const row = db.loginLimits.get(ip);
          if (row) row.locked_until = row.fails >= maxFails ? lockUntil : 0;
          return { success: true };
        }
        if (s.startsWith('DELETE FROM admin_login_limits WHERE ip = ?')) {
          db.loginLimits.delete(args[0]);
          return { success: true };
        }
        return { success: true };
      },
    };
    return stmt;
  }

  async batch(stmts) {
    return stmts.map((st) => st._run());
  }
}

export class FakeKV {
  constructor(initial = {}) {
    this.data = new Map(Object.entries(initial));
    this.getCalls = [];
    this.putCalls = [];
    this.deleted = [];
  }
  async get(key) {
    this.getCalls.push(key);
    return this.data.has(key) ? this.data.get(key) : null;
  }
  async put(key, value, opts) {
    this.putCalls.push({ key, value, opts });
    this.data.set(key, String(value));
  }
  async delete(key) {
    this.deleted.push(key);
    this.data.delete(key);
  }
  async list() {
    return { keys: [...this.data.keys()].map((name) => ({ name })) };
  }
}

export function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
