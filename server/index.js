import 'dotenv/config'
import express from 'express'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import QRCode from 'qrcode'

import './db.js'
import { db } from './db.js'
import { authRequired } from './auth.js'
import authRoutes from './routes/auth.js'
import menuRoutes from './routes/menu.js'
import tableRoutes from './routes/tables.js'
import orderRoutes from './routes/orders.js'
import staffRoutes from './routes/staff.js'
import reportRoutes from './routes/reports.js'
import settingsRoutes from './routes/settings.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')
const app = express()

app.disable('x-powered-by')
app.use(express.json({ limit: '2mb' }))

// 简单请求日志
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) {
    const t = Date.now()
    res.on('finish', () => {
      if (res.statusCode >= 400) console.log(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - t}ms`)
    })
  }
  next()
})

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString(), version: '1.0.0' }))

app.use('/api/auth', authRoutes)
app.use('/api/menu', menuRoutes)
app.use('/api/tables', tableRoutes)
app.use('/api/staff', staffRoutes)
app.use('/api/reports', reportRoutes)
app.use('/api/settings', settingsRoutes)
app.use('/api', orderRoutes)

// 桌台二维码（给顾客扫码用）
app.get('/api/qr/:tableId', authRequired, async (req, res) => {
  const t = db.prepare('SELECT * FROM tables WHERE id = ?').get(Number(req.params.tableId))
  if (!t) return res.status(404).json({ error: '桌台不存在' })
  const base = req.query.base || `${req.protocol}://${req.get('host')}`
  const url = `${base}/m?t=${t.qr_token}`
  const dataUrl = await QRCode.toDataURL(url, { width: 480, margin: 1, color: { dark: '#1b1f24', light: '#ffffff' } })
  res.json({ url, dataUrl, table: t.name })
})

// 前端静态资源
app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'], maxAge: '1h' }))

// 单页应用回退
app.get(['/pos', '/admin', '/m', '/login', '/'], (req, res) => {
  res.sendFile(path.join(ROOT, 'public', 'index.html'))
})

app.use((req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: '接口不存在' })
  res.status(404).sendFile(path.join(ROOT, 'public', 'index.html'))
})

// 统一错误处理
app.use((err, req, res, next) => {
  console.error(err)
  if (res.headersSent) return next(err)
  res.status(500).json({ error: '服务器开小差了，请稍后重试' })
})

const PORT = Number(process.env.PORT) || 3000
const HOST = process.env.HOST || '0.0.0.0'
app.listen(PORT, HOST, () => {
  console.log(`\n  饭当家 · 餐饮云已启动`)
  console.log(`  前台收银  http://localhost:${PORT}/pos`)
  console.log(`  后台管理  http://localhost:${PORT}/admin`)
  console.log(`  手机点餐  http://localhost:${PORT}/m?t=<桌台二维码token>`)
  console.log(`  默认账号  admin / 888888\n`)
})
