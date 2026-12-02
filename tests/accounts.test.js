const assert = require('assert')
const http = require('http')
const { createServer } = require('../server')
const { createStore, databaseConfig } = require('../database')
const { initializeDatabase } = require('../init-db')
const { products } = require('../data/products')
const mysql = require('../node_modules/mysql2/promise')
const config = databaseConfig({ host: '127.0.0.1', port: 3306, user: 'root', password: '', database: 'shiwu_test_accounts_' + process.pid + '_' + Date.now() })
let server, store
function request(route, method = 'GET', body, session = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: route, method, headers: { 'Content-Type': 'application/json', ...(payload === undefined ? {} : { 'Content-Length': Buffer.byteLength(payload) }), Cookie: session.cookie || '', 'X-CSRF-Token': session.csrf || '' } }, res => {
      let raw = ''; res.on('data', chunk => { raw += chunk }); res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(raw), headers: res.headers }))
    }); req.on('error', reject); req.end(payload)
  })
}
async function login(username, password = 'shiwu123456') {
  const response = await request('/api/admin/login', 'POST', { username, password })
  assert.strictEqual(response.status, 200, JSON.stringify(response.data))
  assert(!JSON.stringify(response.data).includes('password_hash'))
  return { cookie: response.headers['set-cookie'][0].split(';')[0], csrf: response.data.csrf, account: response.data.account }
}
async function run() {
  await initializeDatabase({ config, seed: { products: products.map(p => ({ ...p, active: true })), orders: [] } })
  store = createStore(config); server = createServer({ store })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const admin = await login('admin')
  const api = (url, method = 'GET', body) => request(url, method, body, admin)
  assert(admin.account.isSuper)
  assert.strictEqual((await request('/api/admin/accounts')).status, 401)
  assert.strictEqual((await api('/api/admin/accounts', 'POST', { username: 'bad', permissions: ['unknown'], active: true })).status, 400)
  assert.strictEqual((await api('/api/admin/accounts', 'POST', { username: 'bad', password: 'short', permissions: [], active: true })).status, 400)
  const added = await api('/api/admin/accounts', 'POST', { username: 'worker', permissions: [], active: true, isSuper: true })
  assert.strictEqual(added.status, 201); assert.strictEqual(added.data.isSuper, false)
  const id = added.data.id
  assert.strictEqual((await api('/api/admin/accounts', 'POST', { username: 'WORKER', permissions: [], active: true })).status, 409)
  let worker = await login('worker')
  const call = (url, method = 'GET', body) => request(url, method, body, worker)
  assert.strictEqual((await call('/api/admin/products')).status, 200)
  for (const [url, method, body] of [
    ['/api/admin/accounts', 'GET'], ['/api/admin/accounts', 'POST', { username: 'hacker' }],
    ['/api/admin/products', 'POST', {}], ['/api/admin/products/cup', 'PUT', {}], ['/api/admin/products/cup', 'DELETE', { revision: 1 }],
    ['/api/admin/products/cup/active', 'PUT', { active: false }], ['/api/admin/products/cup/carousel', 'PUT', { isCarousel: false }],
    ['/api/admin/uploads', 'POST', {}], ['/api/admin/orders/missing', 'GET'], ['/api/admin/orders/missing', 'PUT', { status: '已确认' }],
    ['/api/admin/categories', 'POST', {}], ['/api/admin/categories/1', 'PUT', {}], ['/api/admin/categories/1', 'DELETE', {}]
  ]) assert.strictEqual((await call(url, method, body)).status, 403, method + ' ' + url)
  async function grant(permissions, extra = {}) {
    const record = (await store.getAccount(id))
    assert.strictEqual((await api('/api/admin/accounts/' + id, 'PUT', { revision: record.auth_version, permissions, active: true, ...extra })).status, 200)
    assert.strictEqual((await call('/api/admin/session')).status, 401)
    worker = await login('worker', extra.password || 'shiwu123456')
  }
  await grant(['products.unpublish'])
  let cup = await store.getProduct('cup')
  assert.strictEqual((await call('/api/admin/products/cup/active', 'PUT', { revision: cup.revision, active: false })).status, 200)
  cup = await store.getProduct('cup'); assert.strictEqual(cup.active, false)
  assert.strictEqual((await call('/api/admin/products/cup/active', 'PUT', { revision: cup.revision, active: true })).status, 403)
  assert.strictEqual((await call('/api/admin/products/cup', 'PUT', cup)).status, 403)
  await grant(['products.edit'])
  assert.strictEqual((await call('/api/admin/products/cup', 'PUT', cup)).status, 403, '编辑无保存权限不能写入')
  await grant(['products.edit', 'products.save'])
  assert.strictEqual((await call('/api/admin/products/cup', 'PUT', { ...cup, active: true })).status, 403, '不能通过编辑绕过上架权限')
  assert.strictEqual((await call('/api/admin/products/cup', 'PUT', { ...cup, subtitle: '授权编辑' })).status, 200)
  await grant(['products.add', 'products.save', 'products.delete'])
  assert.strictEqual((await call('/api/admin/products', 'POST', { ...cup, active: true })).status, 403)
  const created = await call('/api/admin/products', 'POST', { ...cup, active: false })
  assert.strictEqual(created.status, 201)
  assert.strictEqual((await call('/api/admin/products/' + created.data.id, 'DELETE', { revision: 999 })).status, 409)
  assert.strictEqual((await call('/api/admin/products/' + created.data.id, 'DELETE', { revision: 1 })).status, 200)
  await grant(['products.carousel.unset'])
  cup = await store.getProduct('cup')
  assert.strictEqual((await call('/api/admin/products/cup/carousel', 'PUT', { revision: cup.revision, isCarousel: false })).status, 200)
  assert.strictEqual((await call('/api/admin/products/cup/carousel', 'PUT', { revision: cup.revision, isCarousel: true })).status, 403)
  await grant(['categories.add', 'categories.edit'])
  const category = await call('/api/admin/categories', 'POST', { name: '授权分类' }); assert.strictEqual(category.status, 201)
  assert.strictEqual((await call('/api/admin/categories/' + category.data.id, 'PUT', { name: '授权改名', revision: 1 })).status, 200)
  assert.strictEqual((await call('/api/admin/categories/' + category.data.id, 'DELETE', { revision: 2 })).status, 403)
  const product = products[1]
  const order = { id: 'AUTHORDER1', productId: product.id, productName: product.name, unitPrice: product.price, total: product.price, quantity: 1, status: '待处理', image: product.image, color: product.color, address: { name: '权限测试', phone: '13800138000', detail: '测试地址' }, createdAt: Date.now(), requestKey: 'account-test-order-key', fingerprint: 'test' }
  await store.transaction(c => store.insertOrder(order, c))
  await grant(['orders.confirm'])
  assert.strictEqual((await call('/api/admin/orders/' + order.id, 'PUT', { status: '已确认' })).status, 403)
  await grant(['orders.process', 'orders.confirm'])
  assert.strictEqual((await call('/api/admin/orders/' + order.id)).status, 200)
  assert.strictEqual((await call('/api/admin/orders/' + order.id, 'PUT', { status: '已确认' })).status, 200)
  assert.strictEqual((await call('/api/admin/orders/' + order.id, 'PUT', { status: '已发货', tracking: 'TEST' })).status, 403)
  assert.strictEqual((await call('/api/admin/orders/' + order.id, 'PUT', { status: '已取消' })).status, 403)
  assert.strictEqual((await api('/api/admin/products/' + product.id, 'DELETE', { revision: 1 })).status, 409)
  const list = (await api('/api/admin/accounts?keyword=work&pageSize=1')).data
  assert.strictEqual(list.accounts.length, 1); assert.strictEqual(list.pagination.total, 1)
  assert(!JSON.stringify(list).includes('password_')); assert(!JSON.stringify(list).includes('password_salt'))
  assert.strictEqual((await api('/api/admin/accounts/' + admin.account.id, 'PUT', { permissions: [], active: false, revision: 1 })).status, 400)
  const record = await store.getAccount(id)
  assert.strictEqual((await api('/api/admin/accounts/' + id, 'PUT', { revision: record.auth_version - 1, permissions: [], active: true })).status, 409)
  await grant([], { password: 'reset-password' })
  assert.strictEqual((await request('/api/admin/login', 'POST', { username: 'worker', password: 'shiwu123456' })).status, 401)
  assert.strictEqual((await call('/api/admin/password', 'PUT', { currentPassword: 'wrong', password: 'new-password' })).status, 400)
  assert.strictEqual((await call('/api/admin/password', 'PUT', { currentPassword: 'reset-password', password: 'short' })).status, 400)
  assert.strictEqual((await call('/api/admin/password', 'PUT', { currentPassword: 'reset-password', password: 'new-password' })).status, 200)
  assert.strictEqual((await call('/api/admin/session')).status, 401)
  worker = await login('worker', 'new-password')
  const updated = await store.getAccount(id)
  assert.notStrictEqual(updated.password_hash, 'new-password'); assert.strictEqual(updated.password_hash.length, 128)
  assert.strictEqual((await api('/api/admin/accounts/' + id, 'PUT', { revision: updated.auth_version, active: false, permissions: [] })).status, 200)
  assert.strictEqual((await call('/api/admin/products')).status, 401)
  assert.strictEqual((await request('/api/admin/login', 'POST', { username: 'worker', password: 'new-password' })).status, 401)
  const [[comments]] = await store.pool.query("SELECT COUNT(*) AS missing FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='admin_accounts' AND COLUMN_COMMENT=''")
  assert.strictEqual(Number(comments.missing), 0)
  assert.strictEqual((await api('/api/admin/password', 'PUT', { currentPassword: 'shiwu123456', password: 'persisted-admin-password' })).status, 200)
  assert.strictEqual((await api('/api/admin/session')).status, 401)
  await new Promise(resolve => server.close(resolve))
  store = createStore(config); server = createServer({ store, password: 'must-not-overwrite' })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  await login('admin', 'persisted-admin-password')
  assert.strictEqual((await request('/api/admin/login', 'POST', { username: 'admin', password: 'must-not-overwrite' })).status, 401)
  console.log('账户权限集成测试通过：默认密码、哈希存储、账户分页、越权拒绝、细粒度操作授权、编辑绕过拦截、密码修改/重置、停用和会话失效、管理员保护及字段备注')
}
run().catch(error => { console.error(error); process.exitCode = 1 }).finally(async () => {
  if (server && server.listening) await new Promise(resolve => server.close(resolve))
  const { database, ...credentials } = config; const cleanup = await mysql.createConnection(credentials)
  try { await cleanup.query('DROP DATABASE IF EXISTS `' + database + '`') } finally { await cleanup.end() }
})
