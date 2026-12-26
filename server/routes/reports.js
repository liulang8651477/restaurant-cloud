import express from 'express'
import { db } from '../db.js'
import { authRequired, allow } from '../auth.js'

const router = express.Router()

const pad = (n) => String(n).padStart(2, '0')
const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function range(q) {
  const to = q.to || dstr(new Date())
  const from = q.from || to
  return { from, to }
}

// 首页看板
router.get('/dashboard', authRequired, (req, res) => {
  const today = dstr(new Date())
  const paid = db.prepare("SELECT COUNT(*) AS orders, COALESCE(SUM(total),0) AS amount, COALESCE(SUM(people),0) AS guests FROM orders WHERE status='paid' AND date = ?").get(today)
  const openOrders = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status='open'").get().c
  const openAmount = db.prepare("SELECT COALESCE(SUM(subtotal),0) AS s FROM orders WHERE status='open'").get().s
  const tables = db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status='occupied' THEN 1 ELSE 0 END) AS occupied, SUM(CASE WHEN status='reserved' THEN 1 ELSE 0 END) AS reserved FROM tables").get()
  const dishes = db.prepare('SELECT COUNT(*) AS c FROM dishes').get().c
  const soldOut = db.prepare('SELECT COUNT(*) AS c FROM dishes WHERE status = 0').get().c
  const reservations = db.prepare("SELECT COUNT(*) AS c FROM reservations WHERE substr(time,1,10) = ? AND status='booked'").get(today).c
  const staff = db.prepare('SELECT COUNT(*) AS c FROM users WHERE active = 1').get().c

  const paidRows = db.prepare("SELECT paid_at, total FROM orders WHERE status='paid' AND date = ?").all(today)
  const hmap = new Map()
  paidRows.forEach((r) => {
    const h = String(new Date(r.paid_at).getHours()).padStart(2, '0')
    const cur = hmap.get(h) || { h, orders: 0, amount: 0 }
    cur.orders += 1
    cur.amount += r.total
    hmap.set(h, cur)
  })
  const hourly = [...hmap.values()].sort((a, b) => a.h.localeCompare(b.h))

  const top = db.prepare(`SELECT oi.name, SUM(oi.qty) AS qty, SUM(oi.amount) AS amount
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.status='paid' AND o.date = ? AND oi.status <> 'void'
    GROUP BY oi.name ORDER BY qty DESC LIMIT 6`).all(today)

  const week = db.prepare(`SELECT date, COUNT(*) AS orders, SUM(total) AS amount
    FROM orders WHERE status='paid' AND date >= ? GROUP BY date ORDER BY date`).all(dstr(new Date(Date.now() - 6 * 864e5)))

  res.json({
    today: { ...paid, avg: paid.orders ? Math.round(paid.amount / paid.orders) : 0 },
    openOrders, openAmount,
    tables: { ...tables, rate: tables.total ? Math.round((tables.occupied / tables.total) * 100) : 0 },
    dishes, soldOut, reservations, staff,
    hourly, top, week
  })
})

// 营业汇总
router.get('/summary', authRequired, (req, res) => {
  const { from, to } = range(req.query)
  const s = db.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(total),0) AS amount,
      COALESCE(SUM(discount),0) AS discount, COALESCE(SUM(people),0) AS guests
    FROM orders WHERE status='paid' AND date BETWEEN ? AND ?`).get(from, to)
  const cancelled = db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE status='cancelled' AND date BETWEEN ? AND ?`).get(from, to).c
  const days = Math.max(1, Math.round((new Date(to) - new Date(from)) / 864e5) + 1)
  res.json({ ...s, cancelled, days, avg: s.orders ? Math.round(s.amount / s.orders) : 0, perDay: Math.round(s.amount / days) })
})

// 每日营业额
router.get('/daily', authRequired, (req, res) => {
  const to = req.query.to || dstr(new Date())
  const from = req.query.from || dstr(new Date(Date.now() - 13 * 864e5))
  const rows = db.prepare(`SELECT date, COUNT(*) AS orders, SUM(total) AS amount, SUM(discount) AS discount
    FROM orders WHERE status='paid' AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`).all(from, to)
  const map = new Map(rows.map((r) => [r.date, r]))
  const out = []
  const cur = new Date(from)
  const end = new Date(to)
  while (cur <= end) {
    const d = dstr(cur)
    out.push(map.get(d) || { date: d, orders: 0, amount: 0, discount: 0 })
    cur.setDate(cur.getDate() + 1)
  }
  res.json(out)
})

// 时段分布
router.get('/hourly', authRequired, (req, res) => {
  const date = req.query.date || dstr(new Date())
  const rows = db.prepare("SELECT paid_at, total FROM orders WHERE status='paid' AND date = ?").all(date)
  const map = new Map()
  rows.forEach((r) => {
    const hour = String(new Date(r.paid_at).getHours()).padStart(2, '0')
    const cur = map.get(hour) || { hour, orders: 0, amount: 0 }
    cur.orders += 1
    cur.amount += r.total
    map.set(hour, cur)
  })
  res.json([...map.values()].sort((a, b) => a.hour.localeCompare(b.hour)))
})

// 菜品排行
router.get('/dishes', authRequired, (req, res) => {
  const { from, to } = range(req.query)
  const rows = db.prepare(`SELECT oi.name, SUM(oi.qty) AS qty, SUM(oi.amount) AS amount, COUNT(DISTINCT oi.order_id) AS orders
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.status='paid' AND o.date BETWEEN ? AND ? AND oi.status <> 'void'
    GROUP BY oi.name ORDER BY amount DESC LIMIT 30`).all(from, to)
  res.json(rows)
})

// 支付方式
router.get('/payments', authRequired, (req, res) => {
  const { from, to } = range(req.query)
  const rows = db.prepare(`SELECT p.method, COUNT(*) AS times, SUM(p.amount) AS amount
    FROM payments p JOIN orders o ON o.id = p.order_id
    WHERE o.status='paid' AND o.date BETWEEN ? AND ? AND p.amount > 0
    GROUP BY p.method ORDER BY amount DESC`).all(from, to)
  res.json(rows)
})

// 桌台翻台
router.get('/tables', authRequired, (req, res) => {
  const { from, to } = range(req.query)
  const rows = db.prepare(`SELECT t.name, a.name AS area, COUNT(o.id) AS orders, COALESCE(SUM(o.total),0) AS amount
    FROM tables t LEFT JOIN areas a ON a.id = t.area_id
    LEFT JOIN orders o ON o.table_id = t.id AND o.status='paid' AND o.date BETWEEN ? AND ?
    GROUP BY t.id ORDER BY amount DESC`).all(from, to)
  res.json(rows)
})

// 订单明细导出（CSV 数据）
router.get('/export/orders', authRequired, allow('manager'), (req, res) => {
  const { from, to } = range(req.query)
  const rows = db.prepare(`SELECT o.no, o.date, t.name AS table_name, o.people, o.status,
      o.subtotal, o.discount, o.total, o.paid_method, o.paid_at, o.waiter_name
    FROM orders o LEFT JOIN tables t ON t.id = o.table_id
    WHERE o.date BETWEEN ? AND ? ORDER BY o.created_at DESC`).all(from, to)
  res.json(rows.map((r) => ({
    ...r,
    subtotal: (r.subtotal / 100).toFixed(2),
    discount: (r.discount / 100).toFixed(2),
    total: (r.total / 100).toFixed(2)
  })))
})

export default router
