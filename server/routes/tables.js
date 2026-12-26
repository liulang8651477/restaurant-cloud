import express from 'express'
import { db } from '../db.js'
import { authRequired, allow, log } from '../auth.js'

const router = express.Router()
const now = () => new Date().toISOString()

/* ---------------- 区域 ---------------- */
router.get('/areas', authRequired, (req, res) => {
  const rows = db.prepare(`
    SELECT a.*, (SELECT COUNT(*) FROM tables t WHERE t.area_id = a.id) AS table_count
    FROM areas a ORDER BY a.sort ASC, a.id ASC
  `).all()
  res.json(rows)
})

router.post('/areas', authRequired, allow('manager'), (req, res) => {
  const { name, sort } = req.body || {}
  if (!name) return res.status(400).json({ error: '请填写区域名称' })
  const id = Number(db.prepare('INSERT INTO areas (name,sort) VALUES (?,?)').run(name, Number(sort) || 99).lastInsertRowid)
  log(req.user, '新增区域', name)
  res.json({ id })
})

router.put('/areas/:id', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const cur = db.prepare('SELECT * FROM areas WHERE id = ?').get(id)
  if (!cur) return res.status(404).json({ error: '区域不存在' })
  db.prepare('UPDATE areas SET name = ?, sort = ? WHERE id = ?').run(req.body?.name ?? cur.name, req.body?.sort ?? cur.sort, id)
  res.json({ ok: true })
})

router.delete('/areas/:id', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const c = db.prepare('SELECT COUNT(*) AS c FROM tables WHERE area_id = ?').get(id).c
  if (c > 0) return res.status(400).json({ error: '该区域下还有桌台，不能删除' })
  db.prepare('DELETE FROM areas WHERE id = ?').run(id)
  res.json({ ok: true })
})

/* ---------------- 桌台 ---------------- */
router.get('/', authRequired, (req, res) => {
  const rows = db.prepare(`
    SELECT t.*, a.name AS area_name,
      (SELECT SUM(oi.amount) FROM order_items oi WHERE oi.order_id = t.current_order_id AND oi.status <> 'void') AS open_amount,
      (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = t.current_order_id AND oi.status <> 'void') AS open_items,
      (SELECT created_at FROM orders o WHERE o.id = t.current_order_id) AS opened_at
    FROM tables t LEFT JOIN areas a ON a.id = t.area_id
    ORDER BY a.sort ASC, t.name ASC
  `).all()
  res.json(rows)
})

router.post('/', authRequired, allow('manager'), (req, res) => {
  const { areaId, name, seats } = req.body || {}
  if (!areaId || !name) return res.status(400).json({ error: '区域和桌台号必填' })
  const token = 'T' + Math.random().toString(36).slice(2, 10)
  const id = Number(db.prepare('INSERT INTO tables (area_id,name,seats,status,qr_token) VALUES (?,?,?,?,?)')
    .run(Number(areaId), String(name).trim(), Number(seats) || 4, 'free', token).lastInsertRowid)
  log(req.user, '新增桌台', name)
  res.json({ id, qr_token: token })
})

router.put('/:id', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const cur = db.prepare('SELECT * FROM tables WHERE id = ?').get(id)
  if (!cur) return res.status(404).json({ error: '桌台不存在' })
  const b = req.body || {}
  db.prepare('UPDATE tables SET area_id=?, name=?, seats=? WHERE id=?')
    .run(b.areaId ?? cur.area_id, b.name ?? cur.name, b.seats ?? cur.seats, id)
  res.json({ ok: true })
})

router.delete('/:id', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const t = db.prepare('SELECT * FROM tables WHERE id = ?').get(id)
  if (!t) return res.status(404).json({ error: '桌台不存在' })
  if (t.current_order_id) return res.status(400).json({ error: '该桌台有未结账单，不能删除' })
  db.prepare('DELETE FROM tables WHERE id = ?').run(id)
  log(req.user, '删除桌台', t.name)
  res.json({ ok: true })
})

// 清台
router.post('/:id/clean', authRequired, (req, res) => {
  const id = Number(req.params.id)
  const t = db.prepare('SELECT * FROM tables WHERE id = ?').get(id)
  if (!t) return res.status(404).json({ error: '桌台不存在' })
  if (t.current_order_id) return res.status(400).json({ error: '该桌台还有未结账单' })
  db.prepare("UPDATE tables SET status = 'free' WHERE id = ?").run(id)
  res.json({ ok: true })
})

/* ---------------- 预订 ---------------- */
router.get('/reservations/list', authRequired, (req, res) => {
  const { date, status } = req.query
  let sql = `SELECT r.*, t.name AS table_name, a.name AS area_name
             FROM reservations r
             LEFT JOIN tables t ON t.id = r.table_id
             LEFT JOIN areas a ON a.id = t.area_id WHERE 1=1`
  const args = []
  if (date) { sql += ' AND substr(r.time,1,10) = ?'; args.push(date) }
  if (status) { sql += ' AND r.status = ?'; args.push(status) }
  sql += ' ORDER BY r.time ASC'
  res.json(db.prepare(sql).all(...args))
})

router.post('/reservations', authRequired, (req, res) => {
  const { tableId, customer, phone, people, time, note } = req.body || {}
  if (!customer || !time) return res.status(400).json({ error: '请填写客人姓名和到店时间' })
  const id = Number(db.prepare(`INSERT INTO reservations (table_id,customer,phone,people,time,status,note,created_at)
    VALUES (?,?,?,?,?,?,?,?)`).run(tableId || null, customer, phone || '', Number(people) || 2,
    time, 'booked', note || '', now()).lastInsertRowid)
  if (tableId) {
    const t = db.prepare('SELECT * FROM tables WHERE id = ?').get(Number(tableId))
    if (t && t.status === 'free') db.prepare("UPDATE tables SET status = 'reserved' WHERE id = ?").run(Number(tableId))
  }
  log(req.user, '新增预订', `${customer} ${time}`)
  res.json({ id })
})

router.put('/reservations/:id', authRequired, (req, res) => {
  const id = Number(req.params.id)
  const cur = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id)
  if (!cur) return res.status(404).json({ error: '预订不存在' })
  const b = req.body || {}
  db.prepare('UPDATE reservations SET customer=?,phone=?,people=?,time=?,status=?,note=? WHERE id=?')
    .run(b.customer ?? cur.customer, b.phone ?? cur.phone, b.people ?? cur.people,
      b.time ?? cur.time, b.status ?? cur.status, b.note ?? cur.note, id)
  if ((b.status ?? cur.status) === 'arrived' && (b.tableId ?? cur.table_id)) {
    db.prepare("UPDATE tables SET status = 'occupied' WHERE id = ?").run(b.tableId ?? cur.table_id)
  }
  if ((b.status ?? cur.status) === 'cancelled' && cur.table_id) {
    const t = db.prepare('SELECT * FROM tables WHERE id = ?').get(cur.table_id)
    if (t && t.status === 'reserved' && !t.current_order_id) {
      db.prepare("UPDATE tables SET status = 'free' WHERE id = ?").run(cur.table_id)
    }
  }
  log(req.user, '更新预订', `${b.status ?? cur.status}`)
  res.json({ ok: true })
})

router.delete('/reservations/:id', authRequired, (req, res) => {
  db.prepare('DELETE FROM reservations WHERE id = ?').run(Number(req.params.id))
  res.json({ ok: true })
})

export default router
