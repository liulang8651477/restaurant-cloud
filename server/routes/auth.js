import express from 'express'
import bcrypt from 'bcryptjs'
import { db } from '../db.js'
import { sign, authRequired, log, ROLES } from '../auth.js'

const router = express.Router()

router.post('/login', (req, res) => {
  const { username, password } = req.body || {}
  if (!username || !password) return res.status(400).json({ error: '请输入账号和密码' })
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username).trim())
  if (!user || !bcrypt.compareSync(String(password), user.password)) {
    return res.status(401).json({ error: '账号或密码错误' })
  }
  if (!user.active) return res.status(403).json({ error: '该账号已停用，请联系管理员' })
  log(user, '登录系统')
  res.json({
    token: sign(user),
    user: { id: user.id, username: user.username, name: user.name, role: user.role, roleText: ROLES[user.role] }
  })
})

router.get('/me', authRequired, (req, res) => {
  res.json({ user: { ...req.user, roleText: ROLES[req.user.role] } })
})

router.post('/password', authRequired, (req, res) => {
  const { oldPassword, newPassword } = req.body || {}
  if (!newPassword || String(newPassword).length < 6) return res.status(400).json({ error: '新密码至少 6 位' })
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)
  if (!bcrypt.compareSync(String(oldPassword || ''), user.password)) {
    return res.status(400).json({ error: '原密码不正确' })
  }
  db.prepare('UPDATE users SET password = ? WHERE id = ?').run(bcrypt.hashSync(String(newPassword), 10), req.user.id)
  log(req.user, '修改本人密码')
  res.json({ ok: true })
})

export default router
