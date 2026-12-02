# Mall-Backend

拾物商城管理后台与微信小程序服务端。

本目录可单独复制、安装和运行，无需小程序源码。

## 启动

要求 Node.js 22.12+ 和 MySQL。

```sh
cp .env.example .env
# 编辑 .env，填写数据库和微信小程序配置
npm ci
npm start
```

数据库连接配置从 `.env` 读取（不提交到仓库）。首次部署请先复制 `.env.example` 为 `.env`，填写自己的 MySQL 地址、账号、密码及数据库名。启动时自动创建缺失的表，保留已有数据；也可单独运行 `npm run init-db`。后台地址 http://127.0.0.1:3100/ ，初始管理员 admin / shiwu123456。首次初始化可通过 ADMIN_PASSWORD 指定密码，已保存的密码不会被环境变量覆盖。

- `public/`：后台页面、样式及脚本。
- `data/`：初次初始化使用的商品数据；不覆盖已有数据库记录。
- `assets/`：后台独立提供的默认商品图片。
- `utils/order.js`：服务端订单校验及金额计算。
- `storage/uploads/`：上传图片，迁移或备份时保留。
- `schema.sql`、`migrations/`：数据库结构及升级脚本。
- `tests/`：后台测试，例如 `node tests/server.test.js`、`node tests/accounts.test.js`、`node tests/products-bulk.test.js`、`node tests/pagination.test.js`。集成测试使用独立的临时数据库。

后台通过 dotenv 自动读取本目录的 `.env`，从其他目录启动也生效。系统环境变量优先于 `.env`；修改配置后重启服务。新部署可复制 `.env.example` 为 `.env`，填写 MYSQL_HOST、MYSQL_PORT、MYSQL_USER、MYSQL_PASSWORD、MYSQL_DATABASE。密码包含 # 时必须保留引号；`.env` 已忽略提交。PORT 可覆盖端口。

## Ubuntu 后台管理

Ubuntu 服务器已安装 `mall-backend.service` 后，可使用本目录的 `start.sh` 统一管理后台，避免另起 `nohup` 进程占用端口。普通用户运行时会通过 sudo 请求管理员权限。

```sh
bash start.sh          # 启动后台，已运行时不会重复启动
bash start.sh restart  # 修改代码或 .env 后重启
bash start.sh status   # 查看运行状态
bash start.sh logs     # 实时查看日志，Ctrl+C 退出
bash start.sh stop     # 停止后台
```

## 后台使用域名或 IP

在 `.env` 中配置，修改后重启后台：

```env
HOST=127.0.0.1
PORT=3100
BACKEND_URL="http://127.0.0.1:3100"
```

- `HOST` 是服务监听地址：本机或同机反向代理使用 `127.0.0.1`；需要直接从其他设备访问时使用 `0.0.0.0`。
- `PORT` 是 Node.js 服务端口。
- `BACKEND_URL` 是浏览器访问的协议、域名或 IP 及对外端口，不带 `/admin/`。IP 示例为 `http://192.0.2.10:3100`，域名示例为 `https://admin.novelbar.site`。后台入口直接使用域名根路径，例如 `https://admin.novelbar.site/`；原 `/admin/` 入口仍兼容。Nginx 将 `location /` 代理到 `http://127.0.0.1:3100` 即可，无需跳转到 `/admin/`。

域名需解析到部署服务器；可由 Nginx 等反向代理终止 HTTPS，也可使用下面的 Node.js HTTPS 配置。域名和证书配置不由 `.env` 自动创建。后台按 BACKEND_URL 校验浏览器请求来源，HTTPS 模式使用 Secure 会话 Cookie。小程序的接口地址在其自身 `utils/api.js` 中配置。

## Node.js 直接提供 HTTPS

在 `.env` 同时填写证书和私钥路径，并将访问地址改为 HTTPS，重启服务生效：

```env
HOST=127.0.0.1
PORT=3100
BACKEND_URL="https://127.0.0.1:3100"
HTTPS_CERT_FILE="storage/tls/localhost-cert.pem"
HTTPS_KEY_FILE="storage/tls/localhost-key.pem"
```

证书为 PEM 格式，正式域名使用完整证书链；路径相对于 `backend/`，也支持绝对路径。最低支持 TLS 1.2。两个证书配置均留空时使用 HTTP，兼容已有的反向代理部署；只填写一个、文件缺失、证书无效或私钥不匹配时启动失败。HTTPS 证书配置下 `BACKEND_URL` 必须使用 HTTPS。

本机调试证书可用以下命令生成，证书和私钥保存在已忽略提交的 `storage/tls/` 中：

```sh
mkdir -p storage/tls
openssl req -x509 -newkey rsa:2048 -nodes -keyout storage/tls/localhost-key.pem -out storage/tls/localhost-cert.pem -days 365 -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1' -addext 'basicConstraints=critical,CA:TRUE'
chmod 600 storage/tls/localhost-key.pem
```

在 macOS 中打开 `storage/tls/localhost-cert.pem`，导入“钥匙串访问”，找到该 localhost 证书，在“信任”中设置为“始终信任”，按系统提示验证。随后重启微信开发者工具，并重新编译小程序。自行生成的证书仅用于本机测试；真机及正式发布需换成微信平台允许的 HTTPS 域名和有效证书，并配置合法域名。小程序 `utils/api.js` 的地址需与服务协议和端口一致。

验证：`node tests/https.test.js`，测试使用临时证书和模拟数据，不访问业务数据库。

## 订单测试数据

运行 `npm run seed:orders`，向 `.env` 指定的数据库添加32笔明确标注的测试订单，待处理、已确认、已发货、已取消各8笔。有效订单扣减商品库存，已取消订单不扣库存；脚本事务执行，重复运行跳过已生成订单，不覆盖已有订单。需先有在售商品和足够库存。

验证脚本：`node tests/seed-orders.test.js`，使用独立的本机测试数据库。

## 后台名称

在 `config/branding.json` 中统一配置后台名称，修改后重启服务并刷新页面。默认显示保持当前的“拾物 / SHIWU”。

- `name`：后台中文名称，用于登录页、侧栏、登录文案、浏览器标题及启动日志；头像使用首个字。
- `englishName`：登录页名称下的英文名称。
- `storeName`：页头商店名称。
- `sidebarSubtitle`：侧栏英文副标题。
- `footerName`：页脚英文名称。

各项为1至80个字符的非空文本，统一使用纯文本安全渲染。此配置只影响后台显示，不修改小程序名称和数据库数据。

## 小程序微信用户

在 `.env` 配置 `WECHAT_APPID` 和 `WECHAT_APPSECRET`，微信开发者工具中 `miniprogram/project.config.json` 的 AppID 必须与之对应。AppSecret 只保存在服务端，不可填入小程序源码。touristappid 无法完成真实微信登录。生产环境还需在微信平台配置服务端 HTTPS 合法域名，并修改小程序 `utils/api.js` 的接口地址。

小程序启动或点击我的页面“微信登录”时，使用 wx.login 的 code 调用后台，由服务端通过微信官方 code2Session 验证并记录用户。接口无法取得微信号；后台展示该小程序内的 OpenID 和用户编号。昵称、头像通过用户主动选择并保存，不做静默采集。

后台“小程序用户”支持用户编号/OpenID搜索、分页、首次与最近登录时间、登录次数、订单数量及有效金额，点击查看该用户订单。普通后台账户需在权限中勾选“查看小程序用户”。

新订单必须携带有效小程序令牌，后台自行写入用户编号和OpenID，忽略客户端指定的用户信息。登录令牌仅以哈希保存，7天过期；微信 session_key 不返回客户端也不入库。历史及测试订单保持未关联，不创建虚假微信用户。新增 mini_users、mini_sessions 表及订单 user_id、buyer_openid 字段，启动时自动迁移且保留已有数据，所有字段均有用途备注。

验证：`node tests/mini-users.test.js`、`node tests/wechat.test.js`；使用本机独立测试库和模拟微信服务，不在实际商城生成测试微信用户。

小程序首次登录且未设置昵称时显示可跳过的资料完善入口：`chooseAvatar` 选择头像、`type="nickname"` 填写昵称，保存后后台“小程序用户”列表展示头像和昵称，也可按昵称搜索。头像以 JPG/PNG 上传到 `storage/avatars/<用户编号>/`，数据库只保存本地路径；该目录需随数据库一起备份。仅允许用户更新自己的资料，头像路径必须属于本人。头像选择未保存时不修改已存资料，取消可继续浏览；未设置资料保留默认头像和名称。

## 无外键数据表

所有表不创建外键；启动或执行 `npm run init-db` 会自动移除当前数据库已有的外键，保留数据、主键、唯一约束和普通索引。字段仍保留业务关联和用途说明。

关联规则在应用层事务中处理：分类改名同步更新商品分类和版本；商品新增/编辑校验分类；有商品的分类和有关联订单的商品不能删除；订单写入校验商品和下单用户。新增与删除使用关联行锁串行校验，保持库存及批量操作规则。

验证：`node tests/no-foreign-keys.test.js`，使用本机独立数据库覆盖零外键、分类同步回滚及并发新增/删除保护。

小程序个人接口：GET /api/mini/orders、GET /api/mini/favorites，支持 page/pageSize；GET/PUT /api/mini/favorites/:productId 查询或设置收藏（PUT 请求体 favorite 为布尔值）。这些接口仅接受 Bearer 会话身份，不接受客户端指定用户身份。mini_favorites 无外键，商品删除时在事务中同步清理。

商品新增、编辑支持“配送说明”：默认不显示，可选择包邮或不包邮。保存在 products.shipping_label 并由小程序商品详情展示，仅为说明，不改变订单金额或计算运费。已有商品升级后默认隐藏此说明。

商品详情为富文本编辑区，支持文字格式、列表、对齐及插入 JPG/PNG 图片；粘贴外部文字时保留纯文字，再使用工具栏排版。图片沿用后台上传接口，单张5MB以内，详情最多20000字符（含HTML格式）。description 字段兼容旧纯文字，服务端统一过滤内容，仅允许已有商品素材和上传图片路径。后台运行要求 Node.js 22.12+，本机采用 Node.js 23。

商品列表操作列及新增/编辑窗口均提供“预览”。编辑窗口使用当前未保存内容，预览包含商品图片、分类、名称、简介、价格、库存、配送说明、规格、图文详情及商品说明，关闭后保留表单。预览只做展示和富文本过滤，不保存商品；已登录后台且能查看商品的账户可使用，无需额外编辑或保存权限。

收货地址接口：GET/POST /api/mini/addresses，PUT/DELETE /api/mini/addresses/:id。均使用小程序 Bearer 会话，忽略客户端传入的用户身份。新增/编辑提交 name、phone、detail、isDefault，编辑和删除附带 revision。mini_addresses 表不使用外键，字段均有备注；事务锁定用户，保证默认地址唯一和每用户20条上限，删除默认地址后自动选用剩余地址。订单继续保存独立收货信息快照。
