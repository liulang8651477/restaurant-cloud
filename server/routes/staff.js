import express from 'express'
import bcrypt from 'bcryptjs'
import { db } from '../db.js'
import { authRequired, allow, log, ROLES } from '../auth.js'

const router = express.Router()
const now = () => new Date().toISOString()

router.get('/', authRequired, (req, res) => {
  const rows = db.prepare(`SELECT id,username,name,role,phone,active,created_at FROM users ORDER BY id ASC`).all()
    .map((u) => ({ ...u, roleText: ROLES[u.role] }))
  res.json(rows)
})

router.post('/', authRequired, allow('manager'), (req, res) => {
  const b = req.body || {}
  if (!b.username || !b.name || !b.role) return res.status(400).json({ error: '账号、姓名、角色必填' })
  const dup = db.prepare('SELECT id FROM users WHERE username = ?').get(String(b.username).trim())
  if (dup) return res.status(400).json({ error: '该账号已存在' })
  const id = Number(db.prepare('INSERT INTO users (username,password,name,role,phone,active,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(String(b.username).trim(), bcrypt.hashSync(String(b.password || '888888'), 10),
      String(b.name).trim(), b.role, b.phone || '', b.active === 0 ? 0 : 1, now()).lastInsertRowid)
  log(req.user, '新增员工', `${b.name}（${ROLES[b.role] || b.role}）`)
  res.json({ id })
})

router.put('/:id', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const cur = db.prepare('SELECT * FROM users WHERE id = ?').get(id)
  if (!cur) return res.status(404).json({ error: '员工不存在' })
  if (cur.role === 'admin' && id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '不能修改超级管理员' })
  }
  const b = req.body || {}
  db.prepare('UPDATE users SET name=?, role=?, phone=?, active=? WHERE id=?')
    .run(b.name ?? cur.name, b.role ?? cur.role, b.phone ?? cur.phone,
      b.active !== undefined ? (b.active ? 1 : 0) : cur.active, id)
  log(req.user, '修改员工', b.name ?? cur.name)
  res.json({ ok: true })
})

router.post('/:id/password', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const pwd = String(req.body?.password || '')
  if (pwd.length < 6) return res.status(400).json({ error: '密码至少 6 位' })
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id)
  if (!u) return res.status(404).json({ error: '员工不存在' })
  db.prepare('UPDATE users SET password = ? WHERE id = ?').run(bcrypt.hashSync(pwd, 10), id)
  log(req.user, '重置密码', u.name)
  res.json({ ok: true })
})

router.delete('/:id', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id)
  if (!u) return res.status(404).json({ error: '员工不存在' })
  if (u.role === 'admin') return res.status(400).json({ error: '超级管理员不能删除' })
  if (u.id === req.user.id) return res.status(400).json({ error: '不能删除自己' })
  db.prepare('DELETE FROM users WHERE id = ?').run(id)
  log(req.user, '删除员工', u.name)
  res.json({ ok: true })
})

/* ------------- 交接班 ------------- */
router.get('/shifts/list', authRequired, (req, res) => {
  res.json(db.prepare('SELECT * FROM shifts ORDER BY id DESC LIMIT 60').all())
})

router.get('/shifts/current', authRequired, (req, res) => {
  const row = db.prepare('SELECT * FROM shifts WHERE user_id = ? AND end_at IS NULL ORDER BY id DESC LIMIT 1').get(req.user.id)
  res.json(row || null)
})

router.post('/shifts/start', authRequired, (req, res) => {
  const cur = db.prepare('SELECT * FROM shifts WHERE user_id = ? AND end_at IS NULL ORDER BY id DESC LIMIT 1').get(req.user.id)
  if (cur) return res.json(cur)
  const id = Number(db.prepare('INSERT INTO shifts (user_id,user_name,start_at,opening_cash) VALUES (?,?,?,?)')
    .run(req.user.id, req.user.name, now(), Math.round(Number(req.body?.openingCash) || 0)).lastInsertRowid)
  log(req.user, '开始交接班')
  res.json(db.prepare('SELECT * FROM shifts WHERE id = ?').get(id))
})

router.post('/shifts/end', authRequired, (req, res) => {
  const s = db.prepare('SELECT * FROM shifts WHERE user_id = ? AND end_at IS NULL ORDER BY id DESC LIMIT 1').get(req.user.id)
  if (!s) return res.status(400).json({ error: '当前没有进行中的班次' })
  const stat = db.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(total),0) AS sales FROM orders
    WHERE status='paid' AND paid_at >= ? AND paid_at <= ?`).get(s.start_at, now())
  db.prepare('UPDATE shifts SET end_at=?, closing_cash=?, sales=?, orders=? WHERE id=?')
    .run(now(), Math.round(Number(req.body?.closingCash) || 0), stat.sales, stat.orders, s.id)
  log(req.user, '结束交接班', `营业额 ${(stat.sales / 100).toFixed(2)}`)
  res.json(db.prepare('SELECT * FROM shifts WHERE id = ?').get(s.id))
})

/* ------------- 操作日志 ------------- */
router.get('/logs/list', authRequired, allow('manager'), (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 300)
  res.json(db.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT ?').all(limit))
})

export default router
