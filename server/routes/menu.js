import express from 'express'
import { db } from '../db.js'
import { authRequired, allow, log } from '../auth.js'

const router = express.Router()
const now = () => new Date().toISOString()

/* ---------------- 分类 ---------------- */
router.get('/categories', authRequired, (req, res) => {
  const rows = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM dishes d WHERE d.category_id = c.id) AS dish_count
    FROM categories c ORDER BY c.sort ASC, c.id ASC
  `).all()
  res.json(rows)
})

router.post('/categories', authRequired, allow('manager', 'cashier'), (req, res) => {
  const { name, sort } = req.body || {}
  if (!name) return res.status(400).json({ error: '请填写分类名称' })
  const id = Number(db.prepare('INSERT INTO categories (name,sort) VALUES (?,?)')
    .run(String(name).trim(), Number(sort) || 99).lastInsertRowid)
  log(req.user, '新增菜品分类', name)
  res.json({ id })
})

router.put('/categories/:id', authRequired, allow('manager'), (req, res) => {
  const { name, sort, active } = req.body || {}
  const id = Number(req.params.id)
  const cur = db.prepare('SELECT * FROM categories WHERE id = ?').get(id)
  if (!cur) return res.status(404).json({ error: '分类不存在' })
  db.prepare('UPDATE categories SET name = ?, sort = ?, active = ? WHERE id = ?')
    .run(name ?? cur.name, sort ?? cur.sort, active ?? cur.active, id)
  log(req.user, '修改菜品分类', name ?? cur.name)
  res.json({ ok: true })
})

router.delete('/categories/:id', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const used = db.prepare('SELECT COUNT(*) AS c FROM dishes WHERE category_id = ?').get(id).c
  if (used > 0) return res.status(400).json({ error: `该分类下还有 ${used} 个菜品，不能删除` })
  db.prepare('DELETE FROM categories WHERE id = ?').run(id)
  log(req.user, '删除菜品分类', String(id))
  res.json({ ok: true })
})

/* ---------------- 菜品 ---------------- */
function parseSpecs(v) {
  if (Array.isArray(v)) return v
  try { return JSON.parse(v || '[]') } catch { return [] }
}

router.get('/dishes', authRequired, (req, res) => {
  const { categoryId, keyword, status } = req.query
  let sql = `SELECT d.*, c.name AS category_name FROM dishes d
             LEFT JOIN categories c ON c.id = d.category_id WHERE 1=1`
  const args = []
  if (categoryId) { sql += ' AND d.category_id = ?'; args.push(Number(categoryId)) }
  if (keyword) { sql += ' AND d.name LIKE ?'; args.push(`%${keyword}%`) }
  if (status !== undefined && status !== '') { sql += ' AND d.status = ?'; args.push(Number(status)) }
  sql += ' ORDER BY d.sort ASC, d.id ASC'
  const rows = db.prepare(sql).all(...args).map((r) => ({ ...r, specs: parseSpecs(r.specs) }))
  res.json(rows)
})

router.post('/dishes', authRequired, allow('manager'), (req, res) => {
  const b = req.body || {}
  if (!b.name || !b.categoryId) return res.status(400).json({ error: '菜品名称和分类必填' })
  const id = Number(db.prepare(`INSERT INTO dishes
    (category_id,name,price,cost,unit,desc,emoji,specs,status,sort,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
    Number(b.categoryId), String(b.name).trim(), Math.round(Number(b.price) || 0),
    Math.round(Number(b.cost) || 0), b.unit || '份', b.desc || '', b.emoji || '🍽️',
    JSON.stringify(parseSpecs(b.specs)), Number(b.status ?? 1), Number(b.sort) || 99, now()
  ).lastInsertRowid)
  log(req.user, '新增菜品', b.name)
  res.json({ id })
})

router.put('/dishes/:id', authRequired, allow('manager', 'cashier'), (req, res) => {
  const id = Number(req.params.id)
  const cur = db.prepare('SELECT * FROM dishes WHERE id = ?').get(id)
  if (!cur) return res.status(404).json({ error: '菜品不存在' })
  const b = req.body || {}
  db.prepare(`UPDATE dishes SET category_id=?,name=?,price=?,cost=?,unit=?,desc=?,emoji=?,specs=?,status=?,sort=? WHERE id=?`)
    .run(
      b.categoryId ?? cur.category_id, b.name ?? cur.name,
      b.price !== undefined ? Math.round(Number(b.price)) : cur.price,
      b.cost !== undefined ? Math.round(Number(b.cost)) : cur.cost,
      b.unit ?? cur.unit, b.desc ?? cur.desc, b.emoji ?? cur.emoji,
      b.specs !== undefined ? JSON.stringify(parseSpecs(b.specs)) : cur.specs,
      b.status !== undefined ? Number(b.status) : cur.status,
      b.sort !== undefined ? Number(b.sort) : cur.sort, id
    )
  log(req.user, '修改菜品', b.name ?? cur.name)
  res.json({ ok: true })
})

// 快捷沽清 / 恢复
router.patch('/dishes/:id/status', authRequired, allow('manager', 'cashier', 'waiter'), (req, res) => {
  const id = Number(req.params.id)
  const cur = db.prepare('SELECT * FROM dishes WHERE id = ?').get(id)
  if (!cur) return res.status(404).json({ error: '菜品不存在' })
  const status = Number(req.body?.status ?? (cur.status ? 0 : 1))
  db.prepare('UPDATE dishes SET status = ? WHERE id = ?').run(status, id)
  log(req.user, status ? '恢复在售' : '标记沽清', cur.name)
  res.json({ ok: true, status })
})

router.delete('/dishes/:id', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const d = db.prepare('SELECT * FROM dishes WHERE id = ?').get(id)
  if (!d) return res.status(404).json({ error: '菜品不存在' })
  db.prepare('DELETE FROM dishes WHERE id = ?').run(id)
  log(req.user, '删除菜品', d.name)
  res.json({ ok: true })
})

/* ---------------- 套餐 ---------------- */
router.get('/combos', authRequired, (req, res) => {
  const rows = db.prepare('SELECT * FROM combos ORDER BY id DESC').all()
    .map((r) => ({ ...r, items: parseSpecs(r.items) }))
  res.json(rows)
})

router.post('/combos', authRequired, allow('manager'), (req, res) => {
  const b = req.body || {}
  if (!b.name) return res.status(400).json({ error: '请填写套餐名称' })
  const id = Number(db.prepare('INSERT INTO combos (name,price,desc,emoji,items,status,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(String(b.name).trim(), Math.round(Number(b.price) || 0), b.desc || '', b.emoji || '🎁',
      JSON.stringify(parseSpecs(b.items)), Number(b.status ?? 1), now()).lastInsertRowid)
  log(req.user, '新增套餐', b.name)
  res.json({ id })
})

router.put('/combos/:id', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const cur = db.prepare('SELECT * FROM combos WHERE id = ?').get(id)
  if (!cur) return res.status(404).json({ error: '套餐不存在' })
  const b = req.body || {}
  db.prepare('UPDATE combos SET name=?,price=?,desc=?,emoji=?,items=?,status=? WHERE id=?')
    .run(b.name ?? cur.name, b.price !== undefined ? Math.round(Number(b.price)) : cur.price,
      b.desc ?? cur.desc, b.emoji ?? cur.emoji,
      b.items !== undefined ? JSON.stringify(parseSpecs(b.items)) : cur.items,
      b.status !== undefined ? Number(b.status) : cur.status, id)
  log(req.user, '修改套餐', b.name ?? cur.name)
  res.json({ ok: true })
})

router.delete('/combos/:id', authRequired, allow('manager'), (req, res) => {
  db.prepare('DELETE FROM combos WHERE id = ?').run(Number(req.params.id))
  log(req.user, '删除套餐', String(req.params.id))
  res.json({ ok: true })
})

export default router
