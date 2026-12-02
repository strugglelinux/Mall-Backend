const assert = require('assert')
const { seedOrders } = require('../seed-orders')
const { initializeDatabase } = require('../init-db')
const { createStore, databaseConfig } = require('../database')
const { products } = require('../data/products')
const mysql = require('../node_modules/mysql2/promise')
const config = databaseConfig({ host: '127.0.0.1', port: 3306, user: 'root', password: '', database: 'shiwu_test_seed_orders_' + process.pid + '_' + Date.now() })
let store
async function run() {
  await initializeDatabase({ config, seed: { products: products.map(p => ({ ...p, active: true, revision: 1 })), orders: [] } })
  const result = await seedOrders(config); assert.deepStrictEqual(result, { added: 32, skipped: 0 })
  store = createStore(config)
  const orders = await store.getOrders()
  assert.strictEqual(orders.length, 32)
  for (const status of ['待处理', '已确认', '已发货', '已取消']) assert.strictEqual(orders.filter(o => o.status === status).length, 8)
  assert(orders.every(o => o.id.startsWith('TEST') && o.address.name.startsWith('测试用户') && o.remark.startsWith('测试订单：')))
  assert(orders.every(o => o.total === o.unitPrice * o.quantity && (o.status !== '已发货' || o.tracking.startsWith('TEST'))))
  for (const original of products) {
    const current = await store.getProduct(original.id)
    const consumed = orders.filter(o => o.productId === original.id && o.status !== '已取消').reduce((sum, o) => sum + o.quantity, 0)
    assert.strictEqual(current.stock, original.stock - consumed)
  }
  const before = await store.getProducts()
  assert.deepStrictEqual(await seedOrders(config), { added: 0, skipped: 32 })
  assert.deepStrictEqual(await store.getProducts(), before, '重复运行不能重复扣库存')
  assert.strictEqual((await store.getOverview()).stats.totalOrders, 32)
  console.log('订单测试数据脚本验证通过：32笔四状态、整数金额、库存扣减、物流及测试标记、重复运行不新增且不扣库存')
}
run().catch(error => { console.error(error); process.exitCode = 1 }).finally(async () => {
  if (store) await store.close()
  const { database, ...credentials } = config; const cleanup = await mysql.createConnection(credentials)
  try { await cleanup.query('DROP DATABASE IF EXISTS `' + database + '`') } finally { await cleanup.end() }
})
