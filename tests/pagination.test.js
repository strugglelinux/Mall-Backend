const assert = require('assert')
const http = require('http')
const { products: samples } = require('../data/products')
const { createServer } = require('../server')
const { createStore, databaseConfig } = require('../database')
const { initializeDatabase } = require('../init-db')
const mysql = require('../node_modules/mysql2/promise')
const config = databaseConfig({ host: '127.0.0.1', port: 3306, user: 'root', password: '', database: 'shiwu_test_pages_' + process.pid + '_' + Date.now() })
const products = Array.from({ length: 90 }, (_, index) => ({ ...samples[0], id: 'page-' + String(index).padStart(3, '0'), name: '分页商品' + index, subtitle: index % 2 ? '特别款' : '标准款', category: '分页分类' + String(index % 35).padStart(2, '0'), active: index % 7 !== 0, isCarousel: index >= 80 && index < 85, revision: 1 }))
const statuses = ['待处理', '已确认', '已发货', '已取消']
const orders = Array.from({ length: 53 }, (_, index) => ({ id: 'PAGEORDER' + String(index).padStart(3, '0'), productId: products[index].id, productName: products[index].name, unitPrice: 6900, quantity: 1, total: 6900, status: statuses[index % 4], image: products[index].image, color: products[index].color, address: { name: '分页收货人' + index, phone: '13800138000', detail: '演示市测试区分页测试地址1号' }, remark: '分页测试', createdAt: 1700000000000 + index, requestKey: 'pagination-test-request-' + index, fingerprint: 'paging-' + index }))
let server, store, cookie = '', csrf = ''
function request(route, method = 'GET', body) {
  const payload = body === undefined ? undefined : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: route, method, headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrf, ...(payload === undefined ? {} : { 'Content-Length': Buffer.byteLength(payload) }) } }, res => {
      let text = ''; res.on('data', chunk => { text += chunk }); res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(text), headers: res.headers }))
    }); req.on('error', reject); req.end(payload)
  })
}
async function run() {
  await initializeDatabase({ config, seed: { products, orders } })
  store = createStore(config)
  // Exercise an upgrade from the category schema without homepage settings.
  await store.pool.query('ALTER TABLE categories DROP COLUMN show_on_home, DROP COLUMN home_sort')
  await initializeDatabase({ config })
  server = createServer({ store, password: 'page-test' }); await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const login = await request('/api/admin/login', 'POST', { username: 'admin', password: 'page-test' }); assert.strictEqual(login.status, 200)
  cookie = login.headers['set-cookie'][0].split(';')[0]; csrf = login.data.csrf
  const first = (await request('/api/admin/products?page=1&pageSize=10')).data
  assert.strictEqual(first.products.length, 10); assert.strictEqual(first.pagination.total, 90); assert.strictEqual(first.pagination.totalPages, 9)
  const second = (await request('/api/admin/products?page=2&pageSize=10')).data
  assert(!second.products.some(item => first.products.some(other => other.id === item.id)))
  const expected = products.filter(item => item.active && item.subtitle === '特别款')
  const combined = (await request('/api/admin/products?' + new URLSearchParams({ keyword: '特别款', active: 'active', pageSize: '10', page: '2' }))).data
  assert.strictEqual(combined.pagination.total, expected.length); assert.deepStrictEqual(combined.products.map(item => item.id), expected.slice(10, 20).map(item => item.id))
  const categoryFilter = (await request('/api/admin/products?' + new URLSearchParams({ category: products[1].category, pageSize: '1', page: '2' }))).data
  const matching = products.filter(item => item.category === products[1].category)
  assert.strictEqual(categoryFilter.pagination.total, matching.length); assert.strictEqual(categoryFilter.products[0].id, matching[1].id)
  const missing = (await request('/api/admin/products?keyword=missing&page=999&pageSize=10')).data
  assert.strictEqual(missing.pagination.page, 1); assert.strictEqual(missing.pagination.totalPages, 1); assert.strictEqual(missing.pagination.total, 0)
  assert.strictEqual((await request('/api/admin/products?page=999&pageSize=20')).data.pagination.page, 5)
  for (const route of ['/api/admin/products?page=0', '/api/products?pageSize=101', '/api/admin/orders?pageSize=0', '/api/admin/categories?page=1.5']) assert.strictEqual((await request(route)).status, 400)
  const loaded = []
  for (let page = 1; page <= 3; page++) {
    const result = (await request('/api/products?page=' + page + '&pageSize=30')).data
    assert.strictEqual(result.products.length, page < 3 ? 30 : products.filter(item => item.active).length - 60)
    assert.strictEqual(result.pagination.hasMore, page < 3); loaded.push(...result.products)
  }
  assert.strictEqual(new Set(loaded.map(item => item.id)).size, loaded.length)
  assert.deepStrictEqual(loaded.map(item => item.id), products.filter(item => item.active).map(item => item.id))
  assert.strictEqual((await request('/api/products')).data.products.length, 30)
  const categoryPage = (await request('/api/admin/categories?page=2&pageSize=10')).data
  assert.strictEqual(categoryPage.categories.length, 10); assert.strictEqual(categoryPage.pagination.total, 35)
  const searchedCategories = (await request('/api/admin/categories?' + new URLSearchParams({ keyword: '分页分类1', pageSize: '3', page: '2' }))).data
  assert.strictEqual(searchedCategories.pagination.total, 10); assert.strictEqual(searchedCategories.categories.length, 3)
  const orderPage = (await request('/api/admin/orders?page=2&pageSize=10')).data
  assert.strictEqual(orderPage.orders.length, 10); assert.strictEqual(orderPage.pagination.total, 53); assert.strictEqual(orderPage.orders[0].id, orders[42].id)
  const filteredOrders = (await request('/api/admin/orders?' + new URLSearchParams({ status: '已确认', keyword: '分页收货人', pageSize: '5', page: '2' }))).data
  const expectedOrders = orders.filter(item => item.status === '已确认').reverse()
  assert.strictEqual(filteredOrders.pagination.total, expectedOrders.length); assert.deepStrictEqual(filteredOrders.orders.map(item => item.id), expectedOrders.slice(5, 10).map(item => item.id))
  assert(!Object.hasOwnProperty.call(filteredOrders.orders[0], 'fingerprint'))
  const unfulfilled = await request('/api/admin/orders?status=unfulfilled&page=2&pageSize=10')
  assert.strictEqual(unfulfilled.status, 200)
  const expectedUnfulfilled = orders.filter(item => ['待处理', '已确认'].includes(item.status)).reverse()
  assert.strictEqual(unfulfilled.data.pagination.total, expectedUnfulfilled.length)
  assert.deepStrictEqual(unfulfilled.data.orders.map(item => item.id), expectedUnfulfilled.slice(10, 20).map(item => item.id))
  assert.strictEqual((await request('/api/admin/orders?status=unknown')).status, 400)
  const detail = (await request('/api/admin/orders/' + orders[0].id)).data; assert.strictEqual(detail.id, orders[0].id)
  const overview = (await request('/api/admin/overview')).data
  assert.strictEqual(overview.stats.totalProducts, 90); assert.strictEqual(overview.stats.totalOrders, 53); assert.strictEqual(overview.recentOrders.length, 4)
  const effectiveOrders = orders.filter(item => item.status !== '已取消').reverse()
  const effective = await request('/api/admin/orders?status=effective&pageSize=10&page=2')
  assert.strictEqual(effective.status, 200)
  assert.strictEqual(effective.data.pagination.total, effectiveOrders.length)
  assert.deepStrictEqual(effective.data.orders.map(item => item.id), effectiveOrders.slice(10, 20).map(item => item.id))
  const effectiveAll = await request('/api/admin/orders?status=effective&pageSize=100')
  assert(effectiveAll.data.orders.every(item => item.status !== '已取消'))
  assert.strictEqual(effectiveAll.data.orders.reduce((sum, item) => sum + item.total, 0), overview.stats.effectiveAmount)
  const effectiveSearch = await request('/api/admin/orders?' + new URLSearchParams({ status: 'effective', keyword: '分页收货人1', pageSize: '5', page: '2' }))
  const matchingEffective = effectiveOrders.filter(item => item.address.name.includes('分页收货人1'))
  assert.strictEqual(effectiveSearch.data.pagination.total, matchingEffective.length)
  assert.deepStrictEqual(effectiveSearch.data.orders.map(item => item.id), matchingEffective.slice(5, 10).map(item => item.id))
  const options = (await request('/api/admin/options')).data; assert.strictEqual(options.categories.length, 36)
  const categories = await store.getCategories()
  const hidden = categories[0], sorted = categories[1]
  assert.strictEqual((await request('/api/admin/categories/' + hidden.id, 'PUT', { name: hidden.name, revision: hidden.revision, showOnHome: false, homeSort: 0 })).status, 200)
  assert.strictEqual((await request('/api/admin/categories/' + sorted.id, 'PUT', { name: sorted.name, revision: sorted.revision, showOnHome: true, homeSort: 3 })).status, 200)
  const home = (await request('/api/home')).data
  assert.strictEqual(home.products.length, 6); assert(home.arrivals.length <= 4)
  assert.deepStrictEqual(home.banners.map(item => item.id), products.filter(item => item.active && item.isCarousel).map(item => item.id))
  assert(home.banners.every(item => Number(item.id.slice(5)) >= 80))
  assert(!home.homeCategories.some(item => item.id === hidden.id)); assert.strictEqual(home.homeCategories.at(-1).id, sorted.id)
  assert.strictEqual((await store.getProduct(products[0].id)).revision, 1)
  const invalidCategory = await request('/api/admin/categories', 'POST', { name: '无效排序', homeSort: -1 }); assert.strictEqual(invalidCategory.status, 400)
  await new Promise(resolve => server.close(resolve)); store = createStore(config); server = createServer({ store, password: 'page-test' }); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const afterRestart = await store.getCategories(); assert.strictEqual(afterRestart.find(item => item.id === hidden.id).showOnHome, false); assert.strictEqual(afterRestart.find(item => item.id === sorted.id).homeSort, 3)
  const [[comments]] = await store.pool.query('SELECT COUNT(*) AS missing FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND COLUMN_COMMENT=\'\''); assert.strictEqual(Number(comments.missing), 0)
  console.log('分页与首页分类集成测试通过：90商品/35分类/53订单、组合筛选、页码校正、30条连续加载、首页独立轮播、分类显示排序及重启持久化')
}
run().catch(error => { console.error(error); process.exitCode = 1 }).finally(async () => {
  if (server && server.listening) await new Promise(resolve => server.close(resolve))
  const { database, ...credentials } = config; const cleanup = await mysql.createConnection(credentials)
  try { await cleanup.query('DROP DATABASE IF EXISTS `' + database + '`') } finally { await cleanup.end() }
})
