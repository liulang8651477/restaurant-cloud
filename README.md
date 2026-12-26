# 饭当家 · 餐饮云（Restaurant Cloud）

一套可直接私有化部署的大型餐饮管理系统：**收银台 POS + 手机扫码点餐 + 云后台管理**，三端共享同一套 REST API 与 SQLite 数据库。

- 后端：Node.js 22 + Express 5 + `node:sqlite`（内置，无需编译原生模块）
- 鉴权：JWT（12h）+ bcrypt 密码散列
- 前端：原生 ES Module，零前端构建，无框架依赖
- 部署：裸机 / PM2 + Nginx / Docker Compose

---

## 一、功能一览

### 1. 前台收银台（`/pos`）深色触摸屏风格

| 模块 | 能力 |
| --- | --- |
| 桌台图 | 按区域筛选、状态色条（空闲绿 / 用餐中橙 / 已预订蓝 / 待清台紫）、金额与开台时长实时展示、搜索桌台 |
| 开台 | 人数、服务员归属，自动生成流水号 |
| 点菜 | 按分类分页取菜、菜品多规格加价（如「大份 +10 元」）、套餐、口味备注 |
| 改单 | 加菜、减菜、退菜（退菜走作废标记，保留审计痕迹） |
| 优惠 | 整单折扣（9 折 / 8.8 折 / 自定义百分比）、抹零 |
| 结账 | 微信 / 支付宝 / 现金 / 银行卡 / 挂账；现金键盘输入 + 自动找零；支持一单多次支付 |
| 桌务 | 转台、并台、撤单（未结账回收）、预结单 |
| 小票 | 80mm 热敏小票版式，直接调浏览器打印 |
| 待处理面板 | 侧边栏实时列进行中订单，今日营业额 / 单量 / 客单价一览 |
| 刷新 | 12 秒轮询，三端同步 |

### 2. 手机扫码点餐（`/m?t=<桌台token>`）

顾客扫桌台二维码 → 看菜单 → 选规格 → 加购物车 → 提交；订单直接写入该桌台的进行中订单，收银台即时可见；下单后可查看「制作中 / 已上菜」状态。

### 3. 后台管理（`/admin`）浅色管理台

| 页面 | 能力 |
| --- | --- |
| 概览 | 今日营业额、订单数、客单价、翻台率（活跃桌台 / 总桌台）、营业中订单、待处理预订；时段营业额柱图、本周趋势线、热销 Top6 |
| 菜品管理 | 分类增删改；菜品增删改（价格 / 成本 / 单位 / 状态 / 推荐 / 估清）；套餐管理（内含菜品与数量） |
| 桌台与预订 | 区域管理、桌台二维码生成与打印（`qrcode`）、预订登记 / 到店 / 取消、桌台状态手工切换 |
| 订单 | 全量订单检索（日期 / 状态 / 关键字）、订单详情、退单单、CSV 导出 |
| 营业报表 | 营业汇总、逐日营业额、时段分布（按本地时区）、菜品排行、支付方式占比、桌台翻台排行；区间 CSV 导出 |
| 员工与权限 | 账号增删改、角色分配、重置密码、启用 / 禁用；交接班（开班金额 / 交班金额 / 班次营业额）；操作日志 |
| 系统设置 | 店铺信息、小票抬头与尾注、服务费 / 折扣开关、数据重置 |

### 4. 权限模型

| 角色 | 说明 | 权限 |
| --- | --- | --- |
| `admin` | 超级管理员 | 全权 |
| `manager` | 店长 | 菜品 / 桌台 / 预订 / 报表 / 员工 / 设置 |
| `cashier` | 收银员 | 开台 / 点菜 / 结账 / 订单查询（**不能**建菜品，接口返回 403） |
| `waiter` | 服务员 | 开台 / 点菜 / 传菜状态 |

后端所有写接口都经 `authRequired` + `allow(...)` 中间件拦截，前端隐藏入口只是体验层，不作为安全边界。

---

## 二、快速开始

```bash
cd restaurant-cloud
npm install
npm run dev          # 开发（node --watch）
npm start            # 生产
# 打开 http://localhost:3000
```

首次启动会自动建表并灌入演示数据（区域 / 24 张桌台 / 23 道菜 / 2 个套餐 / 近 7 天历史订单 / 1 张进行中的 A01 台）。

### 演示账号（密码统一 `888888`）

| 账号 | 姓名 | 角色 |
| --- | --- | --- |
| `admin` | 张伟 | 超级管理员 |
| `manager` | 李娜 | 店长 |
| `cashier` | 王芳 | 收银员 |
| `waiter01` | 刘强 | 服务员 |
| `waiter02` | 陈静 | 服务员 |

### 三端入口

- 收银台：`/pos`
- 后台：`/admin`
- 手机点餐：`/m?t=<桌台 qr_token>`（后台「桌台与预订」页可直接生成二维码）
- 登录页：`/login`

---

## 三、目录结构

```
restaurant-cloud/
├─ server/
│  ├─ index.js            # Express 入口：静态托管 + 路由挂载 + 错误处理
│  ├─ db.js               # node:sqlite 连接、建表、演示数据
│  ├─ auth.js             # JWT 签发校验、allow() 权限中间件、log() 审计
│  ├─ reset.js            # 清库重灌演示数据
│  └─ routes/
│     ├─ auth.js          # 登录 / 当前用户 / 改密
│     ├─ menu.js          # 分类、菜品、套餐
│     ├─ tables.js        # 区域、桌台、预订、二维码
│     ├─ orders.js        # 开台、点菜、改单、结账、转台并台、外卖单
│     ├─ staff.js         # 员工、交接班、操作日志
│     ├─ reports.js       # 看板、汇总、日报、时段、排行、支付、翻台、导出
│     └─ settings.js      # 店铺设置、菜单页配置、云端状态
├─ public/
│  ├─ index.html          # 单页壳（按路径分流到 pos / admin / m / login）
│  ├─ css/app.css         # 三端统一样式
│  └─ js/
│     ├─ main.js          # 路由入口与页面挂载
│     ├─ api.js           # fetch 封装、token 注入、错误处理
│     ├─ ui.js            # toast、弹层、金额与时间格式化
│     ├─ charts.js        # 零依赖 SVG 柱图 / 线图 / 排行条
│     ├─ pos.js           # 收银台
│     ├─ mobile.js        # 手机点餐
│     ├─ admin.js         # 后台外壳与概览
│     ├─ admin-menu.js    # 菜品 / 套餐 / 分类
│     ├─ admin-ops.js     # 桌台 / 预订 / 订单
│     └─ admin-sys.js     # 报表 / 员工 / 设置
├─ data/                  # SQLite 文件（git 忽略）
├─ Dockerfile
├─ docker-compose.yml
├─ .env.example
└─ README.md
```

---

## 四、API 概览

所有接口以 `/api` 为前缀，除 `POST /auth/login` 与 `GET /health` 外均需 `Authorization: Bearer <token>`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/auth/login` | 登录，返回 token 与用户信息 |
| GET | `/auth/me` | 当前用户 |
| POST | `/auth/password` | 修改自己的密码 |
| GET/POST/PUT/DELETE | `/menu/categories` | 分类管理 |
| GET/POST/PUT/DELETE | `/menu/dishes` | 菜品管理（含估清切换） |
| GET/POST/PUT/DELETE | `/menu/combos` | 套餐管理 |
| GET | `/menu/public` | 扫码点餐用菜单（无需登录，凭桌台 token） |
| GET/POST/PUT/DELETE | `/tables/areas` | 区域管理 |
| GET/POST/PUT | `/tables` | 桌台（含状态切换、二维码 token） |
| GET | `/tables/:id/qr` | 生成该桌台点餐二维码（PNG dataURL） |
| GET/POST/PUT | `/tables/reservations` | 预订 |
| POST | `/orders/open` | 开台 |
| POST | `/orders/:id/items` | 加菜 |
| PUT | `/orders/:id/items/:itemId` | 改数量 / 退菜 |
| POST | `/orders/:id/discount` | 整单折扣 |
| POST | `/orders/:id/pay` | 结账（支持多支付方式） |
| POST | `/orders/:id/move` | 转台 |
| POST | `/orders/:id/merge` | 并台 |
| POST | `/orders/:id/cancel` | 撤单 |
| POST | `/orders/takeaway` | 新建外卖单 |
| POST | `/orders/public/:token` | 扫码下单 |
| GET | `/orders/public/:token/status` | 扫码订单状态 |
| GET | `/reports/dashboard` | 首页看板 |
| GET | `/reports/summary` | 营业汇总 |
| GET | `/reports/daily` | 逐日营业额 |
| GET | `/reports/hourly` | 时段分布（本地时区） |
| GET | `/reports/dishes` | 菜品排行 |
| GET | `/reports/payments` | 支付方式占比 |
| GET | `/reports/tables` | 桌台翻台 |
| GET | `/reports/export/orders` | 订单 CSV 数据 |
| GET/POST/PUT/DELETE | `/staff` | 员工管理 |
| POST | `/staff/:id/password` | 重置密码 |
| GET/POST | `/staff/shifts/*` | 交接班（current / start / end / list） |
| GET | `/staff/logs/list` | 操作日志 |
| GET/PUT | `/settings` | 店铺设置 |

金额在库内统一以 **分** 存整数，接口输出分、前端负责格式化，避免浮点误差。

---

## 五、部署

### 5.1 Docker Compose（推荐）

```bash
cp .env.example .env      # 改 JWT_SECRET 与店主账号
mkdir -p data
docker compose up -d --build
# 访问 http://<服务器IP>:3000
```

`data/` 挂载到宿主机，容器重建不丢数据。

### 5.2 PM2 + Nginx

```bash
npm ci --omit=dev
npm i -g pm2
pm2 start server/index.js --name restaurant-cloud
pm2 save && pm2 startup
```

Nginx 反向代理（含 WebSocket 与静态缓存）：

```nginx
server {
    listen 80;
    server_name pos.example.com;
    client_max_body_size 8m;

    location / {
        proxy_pass         http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_set_header   Upgrade           $http_upgrade;
        proxy_set_header   Connection        "upgrade";
    }
}
```

HTTPS 用 `certbot --nginx -d pos.example.com` 一行搞定。手机扫码必须走 HTTPS（否则部分安卓机不弹相机授权）。

### 5.3 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `JWT_SECRET` | 开发内置值 | **生产必须修改** |
| `TOKEN_TTL` | `12h` | 登录有效期 |
| `DB_PATH` | `./data/restaurant.db` | SQLite 路径 |
| `SHOP_NAME` | `饭当家（旗舰店）` | 小票抬头 |

---

## 六、二开提示

1. **加字段**：在 `server/db.js` 的建表语句里加列，同步 `routes/*.js` 的 SELECT / INSERT 与前端表单；`npm run reset` 重建演示库。
2. **加页面**：`public/js/main.js` 注册路由 → 在 `admin.js` 的导航里加一项 → 新建 `admin-xxx.js` 导出 `mountXxx(el)`。
3. **接真实支付**：`routes/orders.js` 的 `/pay` 已把「订单金额」与「支付记录」分开处理，把第三方支付回调写成对 `payments` 表的一次插入即可，无需改造结账 UI。
4. **换 PostgreSQL**：所有 SQL 集中在 `server/routes/*` 与 `db.js`，改用 `pg` 时主要改占位符（`?` → `$1`）与 `DatabaseSync` 的同步调用为 `await`。
5. **多门店**：给 `users` / `tables` / `orders` 加 `store_id`，在 `authRequired` 里把 `store_id` 注入 `req.user`，各查询统一带上该条件。

---

## 七、已知取舍

- `node:sqlite` 在 Node 22 下属实验特性，启动会打印一条 `ExperimentalWarning`，功能正常；介意可换 `better-sqlite3`。
- 轮询 12 秒换取零依赖，若需秒级同步建议改 SSE / WebSocket（`server/index.js` 已预留 `http.Server` 升级位置）。
- 小票走浏览器 `window.print()` + `@media print`，适配 80mm 热敏机；若用 ESC/POS 打印机，把 `#print-area` 的 HTML 换成指令流即可。

---

## License

MIT © 饭当家
