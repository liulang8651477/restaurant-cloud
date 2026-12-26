import express from 'express'
import { db } from '../db.js'
import { authRequired, allow, log } from '../auth.js'

const router = express.Router()

router.get('/', authRequired, (req, res) => {
  const rows = db.prepare('SELECT key,value FROM settings').all()
  res.json(Object.fromEntries(rows.map((r) => [r.key, r.value])))
})

router.put('/', authRequired, allow('manager'), (req, res) => {
  const body = req.body || {}
  const stmt = db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  Object.entries(body).forEach(([k, v]) => stmt.run(k, String(v)))
  log(req.user, '修改系统设置', Object.keys(body).join(','))
  res.json({ ok: true })
})

export default router
