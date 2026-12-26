import express from 'express'
import { db } from '../db.js'
import { authRequired, allow, log } from '../auth.js'

const router = express.Router()

const MODES = { zhongcan: '中餐（桌台）', kuaican: '快餐（即点即结）' }

// 经营模式切换：中餐 / 快餐（收银台与后台都可切，全员可操作，写审计日志）
router.post('/mode', authRequired, (req, res) => {
  const mode = String(req.body?.mode || '')
  if (!MODES[mode]) return res.status(400).json({ error: '不支持的模式，可选 zhongcan / kuaican' })
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run('biz_mode', mode)
  log(req.user, '切换经营模式', MODES[mode])
  res.json({ mode, modeText: MODES[mode] })
})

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
