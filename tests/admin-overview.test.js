const assert = require('assert')
const fs = require('fs')
const vm = require('vm')
const source = fs.readFileSync(require('path').join(__dirname, '../public/admin.js'), 'utf8')
const elements = {}, lists = { products: { page: 4, pageSize: 30 }, orders: { page: 3, pageSize: 10 } }
const visits = []
const context = { applyPermissions() {}, state: { overview: { stats: { activeProducts: 0, totalProducts: 0, totalOrders: 0, pendingOrders: 0, confirmedOrders: 0, effectiveAmount: 0 }, recentOrders: [], lowStock: [], featured: [] } }, money: String, lists, prefixes: { products: 'product', orders: 'order' }, $: key => elements[key] || (elements[key] = { value: '旧筛选', innerHTML: '' }), setView: view => visits.push(view) }
vm.createContext(context)
vm.runInContext(source.slice(source.indexOf('function renderOverview('), source.indexOf('function renderPager(')), context)
context.renderOverview()
assert.strictEqual((context.$('#stats').innerHTML.match(/data-stat=/g) || []).length, 4)
assert(context.$('#stats').innerHTML.includes('data-stat="unfulfilled"'))
assert(context.$('#stats').innerHTML.includes('data-stat="effective"'))
assert.strictEqual(typeof context.showStatList, 'function', '统计入口需支持跳转')
context.showStatList('products')
assert.strictEqual(visits.pop(), 'products'); assert.strictEqual(context.$('#active-filter').value, 'active')
assert.strictEqual(context.$('#carousel-filter input[value="all"]').checked, true); assert.strictEqual(context.$('#category-filter').value, ''); assert.strictEqual(context.$('#product-search').value, '')
assert.strictEqual(lists.products.page, 1); assert.strictEqual(lists.products.pageSize, 30)
for (const [key, status] of [['orders', 'all'], ['unfulfilled', 'unfulfilled'], ['effective', 'effective']]) {
  lists.orders.page = 3; context.$('#order-search').value = '旧订单'; context.$('#order-filter').value = '已取消'
  context.showStatList(key)
  assert.strictEqual(visits.pop(), 'orders'); assert.strictEqual(context.$('#order-filter').value, status)
  assert.strictEqual(context.$('#order-search').value, ''); assert.strictEqual(lists.orders.page, 1)
}
console.log('概览跳转测试通过：在售商品、全部订单、待处理/待发货、未取消订单，清空旧筛选、重置页码并保留每页条数')
