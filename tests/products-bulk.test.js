const assert = require('assert')
const http = require('http')
const { createServer } = require('../server')
const { createStore, databaseConfig } = require('../database')
const { initializeDatabase } = require('../init-db')
const { products: samples } = require('../data/products')
const mysql = require('../node_modules/mysql2/promise')
const config = databaseConfig({ host: '127.0.0.1', port: 3306, user: 'root', password: '', database: 'shiwu_test_bulk_' + process.pid + '_' + Date.now() })
const products = Array.from({ length: 16 }, (_, i) => ({ ...samples[i % 2], id: 'bulk-' + i, name: '批量商品' + i, active: i !== 0, isCarousel: i < 3, revision: 1 }))
const order = { id: 'BULKORDER1', productId: products[0].id, productName: products[0].name, unitPrice: 6900, total: 6900, quantity: 1, status: '待处理', image: products[0].image, color: products[0].color, address: { name: '批量测试', phone: '13800138000', detail: '测试地址' }, createdAt: Date.now(), requestKey: 'bulk-test-order-key', fingerprint: 'bulk-test' }
let server, store, admin
function request(route, method = 'GET', body, session = admin || {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: route, method, headers: { 'Content-Type': 'application/json', Cookie: session.cookie || '', 'X-CSRF-Token': session.csrf || '', ...(payload === undefined ? {} : { 'Content-Length': Buffer.byteLength(payload) }) } }, res => {
      let raw = ''; res.on('data', chunk => { raw += chunk }); res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(raw), headers: res.headers }))
    }); req.on('error', reject); req.end(payload)
  })
}
async function login(username) {
  const result = await request('/api/admin/login', 'POST', { username, password: 'shiwu123456' }, {})
  assert.strictEqual(result.status, 200)
  return { cookie: result.headers['set-cookie'][0].split(';')[0], csrf: result.data.csrf }
}
async function items(indices) { return Promise.all(indices.map(async index => { const p = await store.getProduct('bulk-' + index); return { id: p.id, revision: p.revision } })) }
const bulk = (action, items, session) => request('/api/admin/products/bulk', 'POST', { action, items }, session)
async function run() {
  await initializeDatabase({ config, seed: { products, orders: [order] } })
  store = createStore(config); server = createServer({ store }); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  admin = await login('admin')
  const yes = await request('/api/admin/products?carousel=yes&pageSize=2&page=2')
  assert.strictEqual(yes.data.pagination.total, 3); assert.strictEqual(yes.data.products.length, 1); assert(yes.data.products.every(p => p.isCarousel))
  const no = await request('/api/admin/products?carousel=no'); assert.strictEqual(no.data.pagination.total, 13)
  const combined = await request('/api/admin/products?' + new URLSearchParams({ carousel: 'yes', active: 'active', category: products[1].category, keyword: '批量商品1' }))
  assert.strictEqual(combined.data.pagination.total, 1); assert.strictEqual(combined.data.products[0].id, 'bulk-1')
  assert.strictEqual((await request('/api/admin/products?carousel=invalid')).status, 400)
  assert.strictEqual((await bulk('unpublish', await items([1]), {})).status, 401)
  for (const body of [{ action: 'bad', items: [] }, { action: 'toString', items: [] }, { action: 'delete', items: [] }, { action: 'delete', items: Array(101).fill({ id: 'bulk-1', revision: 1 }) }, { action: 'delete', items: [{ id: 'bulk-1', revision: 1 }, { id: 'bulk-1', revision: 1 }] }, { action: 'delete', items: [{ id: 'bulk-1', revision: '1' }] }]) assert.strictEqual((await request('/api/admin/products/bulk', 'POST', body)).status, 400)
  await store.insertAccount('batch_worker', 'shiwu123456', ['products.unpublish'], true)
  const worker = await login('batch_worker')
  for (const action of ['publish', 'carousel-set', 'carousel-unset', 'delete']) assert.strictEqual((await bulk(action, await items([1]), worker)).status, 403)
  assert.strictEqual((await bulk('unpublish', await items([1]), worker)).status, 403, '单个下架权限不能授权批量下架')
  const account = await store.getAccountByName('batch_worker')
  await store.updateAccount(account.id, account.auth_version, ['products.bulk.unpublish'], true)
  assert.strictEqual((await bulk('unpublish', await items([1]), worker)).status, 401, '授权变更后旧会话必须失效')
  const bulkWorker = await login('batch_worker')
  assert.strictEqual((await request('/api/admin/products/bulk-1/active', 'PUT', { active: false, revision: 1 }, bulkWorker)).status, 403, '批量权限不能授权单个操作')
  const actionPermissions = { publish: 'products.bulk.publish', unpublish: 'products.bulk.unpublish', 'carousel-set': 'products.bulk.carousel.set', 'carousel-unset': 'products.bulk.carousel.unset', delete: 'products.bulk.delete' }
  for (const [index, [action, permission]] of Object.entries(actionPermissions).entries()) {
    const username = 'bulk_grant_' + index
    const added = await request('/api/admin/accounts', 'POST', { username, permissions: [permission], active: true })
    assert.strictEqual(added.status, 201, '账户接口应接受独立批量权限')
    const granted = await login(username)
    for (const denied of Object.keys(actionPermissions).filter(key => key !== action)) assert.strictEqual((await bulk(denied, await items([1]), granted)).status, 403, permission + '不应包含' + denied)
    let target = await items([action === 'publish' ? 1 : action === 'carousel-unset' ? 15 : 0])
    if (action === 'delete') {
      const product = { ...products[15], id: 'grant-delete', isCarousel: false }
      await store.insertProduct(product); target = [{ id: product.id, revision: 1 }]
    }
    assert.strictEqual((await bulk(action, target, granted)).status, 200, '已授予' + permission + '应允许该批量操作')
  }
  const original = await items([0, 1, 2])
  const off = await bulk('unpublish', original, bulkWorker)
  assert.strictEqual(off.status, 200); assert.strictEqual(off.data.changed, 2); assert.strictEqual(off.data.unchanged, 1)
  assert.strictEqual((await store.getProduct('bulk-0')).revision, 1)
  assert.strictEqual((await store.getProduct('bulk-1')).revision, 2)
  assert.strictEqual((await bulk('publish', original)).status, 409)
  assert.strictEqual((await store.getProduct('bulk-0')).active, false, '版本冲突必须整批回滚')
  const restored = await bulk('publish', await items([0, 1, 2])); assert.strictEqual(restored.data.changed, 3)
  const missing = await bulk('unpublish', [...await items([3]), { id: 'missing', revision: 1 }]); assert.strictEqual(missing.status, 409)
  assert.strictEqual((await store.getProduct('bulk-3')).active, true)
  assert.strictEqual((await bulk('carousel-set', await items([3, 4, 5, 6, 7, 8, 9, 10]))).status, 409)
  assert.strictEqual((await store.getProductStats()).carouselCount, 3)
  const fill = await bulk('carousel-set', await items([0, 3, 4, 5, 6, 7, 8, 9])); assert.strictEqual(fill.status, 200); assert.strictEqual(fill.data.changed, 7); assert.strictEqual(fill.data.unchanged, 1)
  assert.strictEqual((await store.getProductStats()).carouselCount, 10)
  assert.strictEqual((await bulk('carousel-set', await items([10, 11]))).status, 409)
  assert.strictEqual((await bulk('carousel-unset', await items([9]))).status, 200)
  const p11 = await store.getProduct('bulk-11')
  const race = await Promise.all([bulk('carousel-set', await items([10])), request('/api/admin/products/bulk-11/carousel', 'PUT', { isCarousel: true, revision: p11.revision })])
  assert.deepStrictEqual(race.map(r => r.status).sort(), [200, 409]); assert.strictEqual((await store.getProductStats()).carouselCount, 10)
  const linked = await bulk('delete', await items([0, 15])); assert.strictEqual(linked.status, 409); assert(linked.data.message.includes('关联订单'))
  assert(await store.getProduct('bulk-15'), '关联订单时不能部分删除')
  const removed = await bulk('delete', await items([14, 15])); assert.strictEqual(removed.status, 200); assert.strictEqual(removed.data.changed, 2)
  assert.strictEqual(await store.getProduct('bulk-14'), undefined); assert.strictEqual((await store.getOrder(order.id, store.pool)).id, order.id)
  console.log('商品批量集成测试通过：组合轮播筛选/分页、操作权限、批量上下架/轮播/删除、无变化计数、版本冲突/关联订单整批回滚、10个上限及批量与单个操作并发')
}
run().catch(error => { console.error(error); process.exitCode = 1 }).finally(async () => {
  if (server && server.listening) await new Promise(resolve => server.close(resolve))
  const { database, ...credentials } = config; const cleanup = await mysql.createConnection(credentials)
  try { await cleanup.query('DROP DATABASE IF EXISTS `' + database + '`') } finally { await cleanup.end() }
})
