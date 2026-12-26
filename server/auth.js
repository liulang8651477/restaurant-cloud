import jwt from 'jsonwebtoken'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { db } from './db.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data')

function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET
  const f = path.join(DATA_DIR, 'jwt.secret')
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim()
  const s = crypto.randomBytes(32).toString('hex')
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(f, s, 'utf8')
  return s
}

export const SECRET = loadSecret()
export const TOKEN_TTL = '12h'

export const ROLES = {
  admin: '超级管理员',
  manager: '店长',
  cashier: '收银员',
  waiter: '服务员'
}

export function sign(user) {
  return jwt.sign(
    { id: user.id, username: user.username, name: user.name, role: user.role },
    SECRET,
    { expiresIn: TOKEN_TTL }
  )
}

export function authRequired(req, res, next) {
  const header = req.headers.authorization || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : (req.query.token || '')
  if (!token) return res.status(401).json({ error: '请先登录' })
  try {
    const payload = jwt.verify(token, SECRET)
    const user = db.prepare('SELECT id, username, name, role, active FROM users WHERE id = ?').get(payload.id)
    if (!user || !user.active) return res.status(401).json({ error: '账号已停用，请重新登录' })
    req.user = user
    next()
  } catch {
    return res.status(401).json({ error: '登录已过期，请重新登录' })
  }
}

export function allow(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: '请先登录' })
    if (req.user.role === 'admin') return next()
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: '没有操作权限' })
    next()
  }
}

export function log(user, action, detail = '') {
  db.prepare('INSERT INTO logs (user_id,user_name,action,detail,created_at) VALUES (?,?,?,?,?)')
    .run(user ? user.id : null, user ? user.name : '系统', action, detail, new Date().toISOString())
}
