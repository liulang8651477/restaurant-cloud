import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data')
for (const f of ['restaurant.db', 'restaurant.db-wal', 'restaurant.db-shm']) {
  const p = path.join(DATA_DIR, f)
  if (fs.existsSync(p)) fs.unlinkSync(p)
}
console.log('数据库已清空，重新启动服务会自动写入演示数据。')
