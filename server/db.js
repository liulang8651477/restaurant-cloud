import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data')
fs.mkdirSync(DATA_DIR, { recursive: true })

export const DB_PATH = path.join(DATA_DIR, 'restaurant.db')
export const db = new DatabaseSync(DB_PATH)

db.exec('PRAGMA journal_mode = WAL;')
db.exec('PRAGMA foreign_keys = ON;')

export function initSchema() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'waiter',
    phone TEXT DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS dishes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    cost INTEGER NOT NULL DEFAULT 0,
    unit TEXT DEFAULT '份',
    desc TEXT DEFAULT '',
    emoji TEXT DEFAULT '🍽️',
    specs TEXT DEFAULT '[]',
    status INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS combos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    price INTEGER NOT NULL DEFAULT 0,
    desc TEXT DEFAULT '',
    emoji TEXT DEFAULT '🎁',
    items TEXT DEFAULT '[]',
    status INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS areas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS tables (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    area_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    seats INTEGER NOT NULL DEFAULT 4,
    status TEXT NOT NULL DEFAULT 'free',
    qr_token TEXT UNIQUE NOT NULL,
    current_order_id INTEGER
  );

  CREATE TABLE IF NOT EXISTS reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    table_id INTEGER,
    customer TEXT NOT NULL,
    phone TEXT DEFAULT '',
    people INTEGER NOT NULL DEFAULT 2,
    time TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'booked',
    note TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    no TEXT UNIQUE NOT NULL,
    table_id INTEGER,
    type TEXT NOT NULL DEFAULT 'dine_in',
    status TEXT NOT NULL DEFAULT 'open',
    people INTEGER NOT NULL DEFAULT 2,
    waiter_id INTEGER,
    waiter_name TEXT DEFAULT '',
    subtotal INTEGER NOT NULL DEFAULT 0,
    discount INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    paid_method TEXT DEFAULT '',
    paid_at TEXT,
    remark TEXT DEFAULT '',
    source TEXT NOT NULL DEFAULT 'pos',
    created_at TEXT NOT NULL,
    closed_at TEXT,
    date TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    dish_id INTEGER,
    name TEXT NOT NULL,
    price INTEGER NOT NULL,
    qty INTEGER NOT NULL DEFAULT 1,
    spec TEXT DEFAULT '',
    note TEXT DEFAULT '',
    amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'normal',
    combo TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    method TEXT NOT NULL,
    amount INTEGER NOT NULL,
    operator_id INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    user_name TEXT DEFAULT '',
    start_at TEXT NOT NULL,
    end_at TEXT,
    opening_cash INTEGER DEFAULT 0,
    closing_cash INTEGER DEFAULT 0,
    sales INTEGER DEFAULT 0,
    orders INTEGER DEFAULT 0,
    note TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    user_name TEXT DEFAULT '',
    action TEXT NOT NULL,
    detail TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_orders_date ON orders(date);
  CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
  CREATE INDEX IF NOT EXISTS idx_tables_area ON tables(area_id);
  `)
}

const now = () => new Date().toISOString()
const dayStr = (d) => {
  const x = new Date(d)
  const p = (n) => String(n).padStart(2, '0')
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`
}

function seed() {
  const has = db.prepare('SELECT COUNT(*) AS c FROM users').get().c
  if (has > 0) return

  const hash = (p) => bcrypt.hashSync(p, 10)
  const addUser = db.prepare(
    'INSERT INTO users (username,password,name,role,phone,active,created_at) VALUES (?,?,?,?,?,1,?)'
  )
  addUser.run('admin', hash('888888'), '张伟', 'admin', '13800000001', now())
  addUser.run('manager', hash('888888'), '李娜', 'manager', '13800000002', now())
  addUser.run('cashier', hash('888888'), '王芳', 'cashier', '13800000003', now())
  addUser.run('waiter01', hash('888888'), '刘强', 'waiter', '13800000004', now())
  addUser.run('waiter02', hash('888888'), '陈静', 'waiter', '13800000005', now())

  const addArea = db.prepare('INSERT INTO areas (name,sort) VALUES (?,?)')
  const areaIds = {}
  ;[
    ['大厅A区', 1],
    ['大厅B区', 2],
    ['包间', 3],
    ['二楼', 4]
  ].forEach(([n, s]) => {
    areaIds[n] = Number(addArea.run(n, s).lastInsertRowid)
  })

  const addTable = db.prepare(
    'INSERT INTO tables (area_id,name,seats,status,qr_token) VALUES (?,?,?,?,?)'
  )
  const tables = []
  const mk = (area, prefix, count, seats, start = 1) => {
    for (let i = 0; i < count; i++) {
      const name = prefix + String(start + i).padStart(2, '0')
      const token = 'T' + Math.random().toString(36).slice(2, 10)
      tables.push({ id: Number(addTable.run(areaIds[area], name, seats, 'free', token).lastInsertRowid), name, area, seats })
    }
  }
  mk('大厅A区', 'A', 8, 4)
  mk('大厅B区', 'B', 6, 6)
  mk('包间', 'V', 4, 10)
  mk('二楼', 'C', 6, 4)

  const addCat = db.prepare('INSERT INTO categories (name,sort) VALUES (?,?)')
  const cats = {}
  ;['热菜', '凉菜', '汤羹', '主食', '饮品', '酒水', '套餐'].forEach((n, i) => {
    cats[n] = Number(addCat.run(n, i + 1).lastInsertRowid)
  })

  const addDish = db.prepare(
    'INSERT INTO dishes (category_id,name,price,cost,unit,desc,emoji,specs,status,sort,created_at) VALUES (?,?,?,?,?,?,?,?,1,?,?)'
  )
  const spicy = JSON.stringify([{ name: '辣度', options: ['微辣', '中辣', '特辣'] }])
  const portion = JSON.stringify([{ name: '份量', options: ['小份', '大份'] }])
  const dishes = [
    ['热菜', '宫保鸡丁', 3800, 1600, '份', '花生脆香，鸡丁滑嫩，经典川味', '🍗', spicy],
    ['热菜', '麻婆豆腐', 2600, 900, '份', '麻辣鲜香，豆腐嫩滑', '🌶️', spicy],
    ['热菜', '水煮鱼', 6800, 3200, '份', '鲜椒现泼，鱼片嫩滑', '🐟', spicy],
    ['热菜', '铁板牛柳', 5800, 2800, '份', '铁板滋滋作响，牛肉多汁', '🥩', portion],
    ['热菜', '红烧肉', 4800, 2200, '份', '冰糖上色，入口即化', '🍖', portion],
    ['热菜', '清蒸鲈鱼', 7800, 3800, '条', '活鱼现蒸，鲜嫩回甘', '🐠', '[]'],
    ['热菜', '干锅花菜', 3200, 1200, '份', '腊肉同炒，焦香下饭', '🥦', spicy],
    ['热菜', '辣子鸡', 4200, 1900, '份', '干香麻辣，越嚼越香', '🍗', spicy],
    ['凉菜', '拍黄瓜', 1600, 400, '份', '蒜香爽口', '🥒', '[]'],
    ['凉菜', '口水鸡', 3200, 1400, '份', '红油鲜香，皮爽肉嫩', '🍗', spicy],
    ['凉菜', '夫妻肺片', 3600, 1600, '份', '麻辣鲜香，牛杂入味', '🥩', spicy],
    ['凉菜', '凉拌木耳', 1800, 600, '份', '爽脆解腻', '🍄', '[]'],
    ['汤羹', '番茄蛋汤', 1800, 500, '份', '家常暖胃', '🍅', '[]'],
    ['汤羹', '酸辣汤', 2000, 600, '份', '开胃酸辣', '🥣', '[]'],
    ['汤羹', '老鸭汤', 5800, 2600, '盅', '慢炖三小时，汤色清亮', '🍲', '[]'],
    ['主食', '米饭', 200, 50, '碗', '五常大米', '🍚', '[]'],
    ['主食', '蛋炒饭', 1800, 600, '份', '粒粒分明', '🍳', '[]'],
    ['主食', '手工水饺', 2200, 900, '份', '现包现煮，12只', '🥟', '[]'],
    ['主食', '葱油拌面', 1600, 500, '份', '葱油喷香', '🍜', '[]'],
    ['饮品', '鲜榨橙汁', 1800, 700, '扎', '当日鲜榨', '🍊', '[]'],
    ['饮品', '酸梅汤', 1000, 300, '扎', '自熬解腻', '🧋', '[]'],
    ['酒水', '青岛啤酒', 800, 400, '瓶', '冰镇', '🍺', '[]'],
    ['酒水', '雪花勇闯天涯', 1000, 500, '瓶', '冰镇', '🍺', '[]']
  ]
  dishes.forEach((d, i) => {
    addDish.run(cats[d[0]], d[1], d[2], d[3], d[4], d[5], d[6], d[7], i + 1, now())
  })

  const addCombo = db.prepare(
    'INSERT INTO combos (name,price,desc,emoji,items,status,created_at) VALUES (?,?,?,?,?,1,?)'
  )
  addCombo.run('双人精选套餐', 12800, '2荤1素1汤+米饭2份', '🎁', JSON.stringify([
    { name: '宫保鸡丁', qty: 1 }, { name: '麻婆豆腐', qty: 1 }, { name: '拍黄瓜', qty: 1 }, { name: '番茄蛋汤', qty: 1 }, { name: '米饭', qty: 2 }
  ]), now())
  addCombo.run('家庭四人餐', 26800, '4荤2素1汤+米饭4份+饮品2扎', '🎉', JSON.stringify([
    { name: '水煮鱼', qty: 1 }, { name: '红烧肉', qty: 1 }, { name: '铁板牛柳', qty: 1 }, { name: '辣子鸡', qty: 1 },
    { name: '干锅花菜', qty: 1 }, { name: '拍黄瓜', qty: 1 }, { name: '老鸭汤', qty: 1 }, { name: '米饭', qty: 4 }, { name: '鲜榨橙汁', qty: 2 }
  ]), now())

  db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('shop_name', '饭当家 · 湘味小馆')
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('shop_address', '盘锦市兴隆台区石油大街 88 号')
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('shop_phone', '0427-8888888')
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('service_rate', '0')
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('auto_print', '1')
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run('mobile_order', '1')

  seedHistory(cats, tables)
}

// 生成最近 7 天的历史订单，让报表/看板开箱就有数据
function seedHistory(cats, tables) {
  const dishRows = db.prepare('SELECT id,name,price FROM dishes').all()
  const addOrder = db.prepare(`INSERT INTO orders
    (no,table_id,type,status,people,waiter_id,waiter_name,subtotal,discount,total,paid_method,paid_at,remark,source,created_at,closed_at,date)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  const addItem = db.prepare(`INSERT INTO order_items
    (order_id,dish_id,name,price,qty,spec,note,amount,status,combo,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
  const addPay = db.prepare('INSERT INTO payments (order_id,method,amount,operator_id,created_at) VALUES (?,?,?,?,?)')

  let seq = 0
  for (let d = 6; d >= 0; d--) {
    const day = new Date()
    day.setDate(day.getDate() - d)
    const isToday = d === 0
    const count = isToday ? 9 : 14 + Math.floor(Math.random() * 8)
    for (let i = 0; i < count; i++) {
      seq++
      const hour = 11 + Math.floor(Math.random() * 10)
      const minute = Math.floor(Math.random() * 60)
      const created = new Date(day)
      created.setHours(hour, minute, 0, 0)
      const table = tables[Math.floor(Math.random() * tables.length)]
      const items = []
      const n = 2 + Math.floor(Math.random() * 4)
      let subtotal = 0
      for (let k = 0; k < n; k++) {
        const dish = dishRows[Math.floor(Math.random() * dishRows.length)]
        const qty = 1 + Math.floor(Math.random() * 2)
        const amount = dish.price * qty
        subtotal += amount
        items.push({ dish, qty, amount })
      }
      const discount = Math.random() > 0.85 ? 1000 : 0
      const total = subtotal - discount
      const dateStr = dayStr(created)
      const no = `D${dateStr.replace(/-/g, '')}${String(seq).padStart(4, '0')}`
      const paidAt = new Date(created.getTime() + (45 + Math.floor(Math.random() * 40)) * 60000).toISOString()
      const method = ['现金', '微信', '支付宝', '银行卡'][Math.floor(Math.random() * 4)]
      const orderId = Number(addOrder.run(
        no, table.id, 'dine_in', 'paid', 2 + Math.floor(Math.random() * 4), 3, '王芳',
        subtotal, discount, total, method, paidAt, '', 'pos', created.toISOString(), paidAt, dateStr
      ).lastInsertRowid)
      items.forEach((it) => {
        addItem.run(orderId, it.dish.id, it.dish.name, it.dish.price, it.qty, '', '', it.amount, 'served', '', created.toISOString())
      })
      addPay.run(orderId, method, total, 3, paidAt)
    }
  }

  // 一张正在进行中的台，方便演示
  const t = tables[0]
  const openOrder = addOrder.run(
    `D${dayStr(new Date()).replace(/-/g, '')}9001`, t.id, 'dine_in', 'open', 4, 4, '刘强',
    0, 0, 0, '', null, '', 'pos', now(), null, dayStr(new Date())
  )
  const oid = Number(openOrder.lastInsertRowid)
  const pick = (name, qty) => {
    const d = db.prepare('SELECT * FROM dishes WHERE name = ?').get(name)
    if (!d) return
    addItem.run(oid, d.id, d.name, d.price, qty, '', '', d.price * qty, 'normal', '', now())
  }
  pick('宫保鸡丁', 1)
  pick('麻婆豆腐', 1)
  pick('拍黄瓜', 1)
  pick('米饭', 4)
  pick('酸梅汤', 1)
  const sum = db.prepare("SELECT COALESCE(SUM(amount),0) AS s FROM order_items WHERE order_id = ?").get(oid).s
  db.prepare('UPDATE orders SET subtotal = ?, total = ? WHERE id = ?').run(sum, sum, oid)
  db.prepare('UPDATE tables SET status = ?, current_order_id = ? WHERE id = ?')
    .run('occupied', oid, t.id)
}

initSchema()
seed()
