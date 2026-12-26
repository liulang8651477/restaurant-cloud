import express from 'express'
import { db } from '../db.js'
import { authRequired, allow, log } from '../auth.js'

const router = express.Router()
const nowISO = () => new Date().toISOString()
const pad = (n) => String(n).padStart(2, '0')
const dateOf = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function nextNo(type = 'dine_in') {
  const date = dateOf()
  const prefix = type === 'takeaway' ? 'W' : 'D'
  const like = prefix + date.replace(/-/g, '') + '%'
  const row = db.prepare('SELECT no FROM orders WHERE no LIKE ? ORDER BY no DESC LIMIT 1').get(like)
  const seq = row ? Number(row.no.slice(-4)) + 1 : 1
  return prefix + date.replace(/-/g, '') + String(seq).padStart(4, '0')
}

function recalc(orderId) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId)
  if (!o) return null
  const subtotal = db.prepare(
    "SELECT COALESCE(SUM(amount),0) AS s FROM order_items WHERE order_id = ? AND status <> 'void'"
  ).get(orderId).s
  const discount = Math.min(o.discount || 0, subtotal)
  const total = subtotal - discount
  db.prepare('UPDATE orders SET subtotal = ?, discount = ?, total = ? WHERE id = ?')
    .run(subtotal, discount, total, orderId)
  return { subtotal, discount, total }
}

function orderDetail(id) {
  const order = db.prepare(`SELECT o.*, t.name AS table_name, a.name AS area_name
    FROM orders o LEFT JOIN tables t ON t.id = o.table_id
    LEFT JOIN areas a ON a.id = t.area_id WHERE o.id = ?`).get(id)
  if (!order) return null
  order.items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(id)
  order.payments = db.prepare('SELECT * FROM payments WHERE order_id = ? ORDER BY id ASC').all(id)
  return order
}

function touchTable(tableId) {
  if (!tableId) return
  const t = db.prepare('SELECT * FROM tables WHERE id = ?').get(tableId)
  if (!t) return
  const open = db.prepare("SELECT id FROM orders WHERE table_id = ? AND status = 'open' LIMIT 1").get(tableId)
  if (open) {
    db.prepare("UPDATE tables SET status = 'occupied', current_order_id = ? WHERE id = ?").run(open.id, tableId)
  } else if (t.status === 'occupied') {
    db.prepare("UPDATE tables SET status = 'free', current_order_id = NULL WHERE id = ?").run(tableId)
  }
}

function addItemRow(orderId, { dishId, comboId, name, price, qty, spec, note, combo }) {
  let finalName = name
  let finalPrice = price
  let comboText = combo || ''
  if (dishId) {
    const dish = db.prepare('SELECT * FROM dishes WHERE id = ?').get(Number(dishId))
    if (!dish) throw new Error('菜品不存在')
    finalName = dish.name
    finalPrice = dish.price + (spec && spec.includes('大份') ? 1000 : 0)
  } else if (comboId) {
    const cb = db.prepare('SELECT * FROM combos WHERE id = ?').get(Number(comboId))
    if (!cb) throw new Error('套餐不存在')
    finalName = cb.name
    finalPrice = cb.price
    try {
      comboText = JSON.parse(cb.items || '[]').map((i) => `${i.name}×${i.qty}`).join('、')
    } catch { comboText = '' }
  }
  const q = Math.max(1, Number(qty) || 1)
  const amount = finalPrice * q
  const id = Number(db.prepare(`INSERT INTO order_items
    (order_id,dish_id,name,price,qty,spec,note,amount,status,combo,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(orderId, dishId ? Number(dishId) : null, finalName, finalPrice, q, spec || '', note || '',
      amount, 'normal', comboText, nowISO()).lastInsertRowid)
  return id
}

/* ================= 顾客扫码（公开接口） ================= */
router.get('/public/table/:token', (req, res) => {
  const t = db.prepare('SELECT * FROM tables WHERE qr_token = ?').get(req.params.token)
  if (!t) return res.status(404).json({ error: '桌台二维码无效，请联系服务员' })
  const shop = Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map((r) => [r.key, r.value]))
  if (shop.mobile_order === '0') return res.status(403).json({ error: '本店暂未开放扫码点餐' })
  const categories = db.prepare('SELECT * FROM categories WHERE active = 1 ORDER BY sort ASC').all()
  const dishes = db.prepare("SELECT id,category_id,name,price,desc,emoji,unit,specs,status FROM dishes WHERE status = 1 ORDER BY sort ASC").all()
    .map((d) => ({ ...d, specs: JSON.parse(d.specs || '[]') }))
  const openOrder = db.prepare("SELECT * FROM orders WHERE table_id = ? AND status = 'open' LIMIT 1").get(t.id)
  let items = []
  if (openOrder) items = db.prepare("SELECT * FROM order_items WHERE order_id = ? AND status <> 'void'").all(openOrder.id)
  res.json({
    table: { id: t.id, name: t.name },
    shop: { name: shop.shop_name || '', phone: shop.shop_phone || '' },
    categories, dishes,
    order: openOrder ? { id: openOrder.id, no: openOrder.no, items } : null
  })
})

router.get('/public/table/:token/status', (req, res) => {
  const t = db.prepare('SELECT * FROM tables WHERE qr_token = ?').get(req.params.token)
  if (!t) return res.status(404).json({ error: '桌台二维码无效' })
  const openOrder = db.prepare("SELECT * FROM orders WHERE table_id = ? AND status = 'open' LIMIT 1").get(t.id)
  res.json({
    items: openOrder ? db.prepare("SELECT id,name,qty,amount,status,spec FROM order_items WHERE order_id = ? AND status <> 'void'").all(openOrder.id) : [],
    total: openOrder ? openOrder.subtotal : 0
  })
})

router.post('/public/table/:token/order', (req, res) => {
  const t = db.prepare('SELECT * FROM tables WHERE qr_token = ?').get(req.params.token)
  if (!t) return res.status(404).json({ error: '桌台二维码无效' })
  const items = Array.isArray(req.body?.items) ? req.body.items : []
  if (!items.length) return res.status(400).json({ error: '请选择菜品' })
  let order = db.prepare("SELECT * FROM orders WHERE table_id = ? AND status = 'open' LIMIT 1").get(t.id)
  if (!order) {
    const id = Number(db.prepare(`INSERT INTO orders
      (no,table_id,type,status,people,waiter_id,waiter_name,subtotal,discount,total,paid_method,paid_at,remark,source,created_at,closed_at,date)
      VALUES (?,?,?,?,?,?,?,0,0,0,'',NULL,'','mobile',?,NULL,?)`)
      .run(nextNo(), t.id, 'dine_in', 'open', Number(req.body?.people) || t.seats, null, '', nowISO(), dateOf()).lastInsertRowid)
    order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
  }
  try {
    items.forEach((it) => addItemRow(order.id, {
      dishId: it.dishId, qty: it.qty, spec: it.spec || '', note: it.note || ''
    }))
  } catch (e) {
    return res.status(400).json({ error: e.message })
  }
  recalc(order.id)
  touchTable(t.id)
  log(null, '顾客扫码下单', `${t.name} 共 ${items.length} 项`)
  const detail = orderDetail(order.id)
  res.json({ orderId: order.id, no: detail.no, total: detail.subtotal })
})

/* ================= 前台接口 ================= */
router.get('/orders', authRequired, (req, res) => {
  const { status = '', date = '', keyword = '', limit = 60, tableId } = req.query
  let sql = `SELECT o.*, t.name AS table_name FROM orders o
             LEFT JOIN tables t ON t.id = o.table_id WHERE 1=1`
  const args = []
  if (status) { sql += ' AND o.status = ?'; args.push(status) }
  if (date) { sql += ' AND o.date = ?'; args.push(date) }
  if (tableId) { sql += ' AND o.table_id = ?'; args.push(Number(tableId)) }
  if (keyword) { sql += ' AND (o.no LIKE ? OR t.name LIKE ?)'; args.push(`%${keyword}%`, `%${keyword}%`) }
  sql += ' ORDER BY o.created_at DESC LIMIT ?'
  args.push(Math.min(Number(limit) || 60, 300))
  res.json(db.prepare(sql).all(...args))
})

router.get('/orders/:id', authRequired, (req, res) => {
  const d = orderDetail(Number(req.params.id))
  if (!d) return res.status(404).json({ error: '订单不存在' })
  res.json(d)
})

// 开台
router.post('/orders', authRequired, (req, res) => {
  const { tableId, people, remark, type = 'dine_in' } = req.body || {}
  if (type === 'dine_in' && !tableId) return res.status(400).json({ error: '请选择桌台' })
  if (tableId) {
    const t = db.prepare('SELECT * FROM tables WHERE id = ?').get(Number(tableId))
    if (!t) return res.status(400).json({ error: '桌台不存在' })
    const exist = db.prepare("SELECT id FROM orders WHERE table_id = ? AND status = 'open'").get(t.id)
    if (exist) return res.status(400).json({ error: '该桌台已有未结账单', orderId: exist.id })
  }
  const id = Number(db.prepare(`INSERT INTO orders
    (no,table_id,type,status,people,waiter_id,waiter_name,subtotal,discount,total,paid_method,paid_at,remark,source,created_at,closed_at,date)
    VALUES (?,?,?,?,?,?,?,0,0,0,'',NULL,?,'pos',?,NULL,?)`)
    .run(nextNo(type), tableId || null, type, 'open', Number(people) || 2,
      req.user.id, req.user.name, remark || '', nowISO(), dateOf()).lastInsertRowid)
  touchTable(tableId ? Number(tableId) : null)
  log(req.user, type === 'takeaway' ? '新建外卖单' : '开台', `订单 ${id}`)
  res.json(orderDetail(id))
})

// 加菜
router.post('/orders/:id/items', authRequired, (req, res) => {
  const id = Number(req.params.id)
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
  if (!o) return res.status(404).json({ error: '订单不存在' })
  if (o.status !== 'open') return res.status(400).json({ error: '订单已结账，不能加菜' })
  const list = Array.isArray(req.body?.items) ? req.body.items : [req.body]
  try {
    list.forEach((it) => addItemRow(id, {
      dishId: it.dishId, comboId: it.comboId, qty: it.qty,
      spec: it.spec || '', note: it.note || ''
    }))
  } catch (e) {
    return res.status(400).json({ error: e.message })
  }
  recalc(id)
  log(req.user, '加菜', `${o.no} +${list.length}`)
  res.json(orderDetail(id))
})

// 改数量 / 退菜 / 上菜
router.patch('/orders/:id/items/:itemId', authRequired, (req, res) => {
  const orderId = Number(req.params.id)
  const itemId = Number(req.params.itemId)
  const item = db.prepare('SELECT * FROM order_items WHERE id = ? AND order_id = ?').get(itemId, orderId)
  if (!item) return res.status(404).json({ error: '菜品项不存在' })
  const b = req.body || {}
  if (b.qty !== undefined) {
    const qty = Math.max(0, Number(b.qty))
    if (qty === 0) {
      db.prepare("UPDATE order_items SET status = 'void' WHERE id = ?").run(itemId)
    } else {
      db.prepare('UPDATE order_items SET qty = ?, amount = ? WHERE id = ?').run(qty, item.price * qty, itemId)
    }
  }
  if (b.status) db.prepare('UPDATE order_items SET status = ? WHERE id = ?').run(b.status, itemId)
  if (b.note !== undefined) db.prepare('UPDATE order_items SET note = ? WHERE id = ?').run(b.note, itemId)
  recalc(orderId)
  if (b.qty === 0) log(req.user, '退菜', item.name)
  res.json(orderDetail(orderId))
})

// 整单折扣
router.post('/orders/:id/discount', authRequired, (req, res) => {
  const id = Number(req.params.id)
  const percent = Number(req.body?.percent)
  const amount = Math.round(Number(req.body?.amount) || 0)
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
  if (!o) return res.status(404).json({ error: '订单不存在' })
  const subtotal = db.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM order_items WHERE order_id = ? AND status <> 'void'").get(id).s
  let discount = amount
  if (percent) discount = Math.round(subtotal * (100 - percent) / 100)
  discount = Math.max(0, Math.min(discount, subtotal))
  db.prepare('UPDATE orders SET discount = ? WHERE id = ?').run(discount, id)
  recalc(id)
  log(req.user, '设置优惠', `${o.no} 减免 ${discount / 100} 元`)
  res.json(orderDetail(id))
})

// 结账
router.post('/orders/:id/checkout', authRequired, allow('manager', 'cashier'), (req, res) => {
  const id = Number(req.params.id)
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
  if (!o) return res.status(404).json({ error: '订单不存在' })
  if (o.status !== 'open') return res.status(400).json({ error: '订单已结账' })
  const subtotal = db.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM order_items WHERE order_id = ? AND status <> 'void'").get(id).s
  if (subtotal <= 0) return res.status(400).json({ error: '订单没有菜品，无法结账' })
  const discount = Math.max(0, Math.min(Math.round(Number(req.body?.discount) || o.discount || 0), subtotal))
  const total = subtotal - discount
  const payments = Array.isArray(req.body?.payments) && req.body.payments.length
    ? req.body.payments
    : [{ method: req.body?.method || '现金', amount: total }]
  const paidSum = payments.reduce((s, p) => s + Math.round(Number(p.amount) || 0), 0)
  if (paidSum < total) return res.status(400).json({ error: `实收金额不足，还需 ${((total - paidSum) / 100).toFixed(2)} 元` })
  const ts = nowISO()
  const insPay = db.prepare('INSERT INTO payments (order_id,method,amount,operator_id,created_at) VALUES (?,?,?,?,?)')
  payments.forEach((p) => insPay.run(id, p.method || '现金', Math.round(Number(p.amount) || 0), req.user.id, ts))
  db.prepare(`UPDATE orders SET status='paid', subtotal=?, discount=?, total=?, paid_method=?, paid_at=?, closed_at=?, waiter_id=?, waiter_name=? WHERE id=?`)
    .run(subtotal, discount, total,
      [...new Set(payments.map((p) => p.method))].join('+'), ts, ts,
      o.waiter_id || req.user.id, o.waiter_name || req.user.name, id)
  touchTable(o.table_id)
  log(req.user, '结账', `${o.no} 实收 ${(total / 100).toFixed(2)} 元 ${payments.map((p) => p.method).join('+')}`)
  res.json(orderDetail(id))
})

// 转台
router.post('/orders/:id/transfer', authRequired, (req, res) => {
  const id = Number(req.params.id)
  const targetId = Number(req.body?.tableId)
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
  if (!o) return res.status(404).json({ error: '订单不存在' })
  if (o.status !== 'open') return res.status(400).json({ error: '订单已结账' })
  const target = db.prepare('SELECT * FROM tables WHERE id = ?').get(targetId)
  if (!target) return res.status(400).json({ error: '目标桌台不存在' })
  const busy = db.prepare("SELECT id FROM orders WHERE table_id = ? AND status = 'open' AND id <> ?").get(targetId, id)
  if (busy) return res.status(400).json({ error: '目标桌台已有未结账单' })
  const oldTable = o.table_id
  db.prepare('UPDATE orders SET table_id = ? WHERE id = ?').run(targetId, id)
  if (oldTable) touchTable(oldTable)
  touchTable(targetId)
  log(req.user, '转台', `${o.no} → ${target.name}`)
  res.json(orderDetail(id))
})

// 并台（把 from 单并入当前单）
router.post('/orders/:id/merge', authRequired, (req, res) => {
  const id = Number(req.params.id)
  const fromId = Number(req.body?.fromOrderId)
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
  const from = db.prepare('SELECT * FROM orders WHERE id = ?').get(fromId)
  if (!o || !from) return res.status(404).json({ error: '订单不存在' })
  if (o.status !== 'open' || from.status !== 'open') return res.status(400).json({ error: '只能合并未结账单' })
  db.prepare('UPDATE order_items SET order_id = ? WHERE order_id = ?').run(id, fromId)
  db.prepare("UPDATE orders SET status='cancelled', closed_at=?, remark=? WHERE id=?")
    .run(nowISO(), `并入 ${o.no}`, fromId)
  touchTable(from.table_id)
  recalc(id)
  log(req.user, '并台', `${from.no} 并入 ${o.no}`)
  res.json(orderDetail(id))
})

// 撤单
router.post('/orders/:id/cancel', authRequired, allow('manager'), (req, res) => {
  const id = Number(req.params.id)
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id)
  if (!o) return res.status(404).json({ error: '订单不存在' })
  if (o.status === 'paid') return res.status(400).json({ error: '已结账订单请走退款流程' })
  db.prepare("UPDATE orders SET status='cancelled', closed_at=?, remark=? WHERE id=?")
    .run(nowISO(), req.body?.reason || '后台撤单', id)
  touchTable(o.table_id)
  log(req.user, '撤单', `${o.no} ${req.body?.reason || ''}`)
  res.json({ ok: true })
})

export default router
