const assert = require('assert')
const fs = require('fs')
const path = require('path')
const mysql = require('../node_modules/mysql2/promise')
const { initializeDatabase } = require('../init-db')
const { createStore, databaseConfig } = require('../database')
const { products } = require('../data/products')
const config = databaseConfig({ host: '127.0.0.1', port: 3306, user: 'root', password: '', database: 'shiwu_test_no_fk_' + process.pid + '_' + Date.now() })
let store
function latch() { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
async function run() {
  assert(!/FOREIGN\s+KEY/i.test(fs.readFileSync(path.join(__dirname, '../schema.sql'), 'utf8')))
  await initializeDatabase({ config, seed: { products: products.map(p => ({ ...p, active: true, revision: 1 })), orders: [] } })
  store = createStore(config)
  async function noForeignKeys() { const [[row]] = await store.pool.query('SELECT COUNT(*) AS total FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()'); assert.strictEqual(Number(row.total), 0) }
  await noForeignKeys()
  const category = await store.insertCategory('并发分类')
  const p = { ...products[0], id: 'race-product', category: category.name, active: true, revision: 1 }
  const inserted = latch(), commit = latch()
  const insert = store.transaction(async connection => { await store.insertProduct(p, 1, connection); inserted.resolve(); await commit.promise })
  await inserted.promise
  const cannotDeleteCategory = assert.rejects(store.deleteCategory(category.id, 1), error => error.status === 409)
  commit.resolve(); await insert; await cannotDeleteCategory
  assert.strictEqual((await store.getProduct(p.id)).category, category.name)
  assert.strictEqual(await store.renameCategory(category.id, '同步分类', 1), 'ok')
  const renamed = await store.getProduct(p.id)
  assert.strictEqual(renamed.category, '同步分类'); assert.strictEqual(renamed.revision, 2)
  await assert.rejects(store.renameCategory(category.id, products[0].category, 2), error => error.code === 'ER_DUP_ENTRY')
  assert.deepStrictEqual(await store.getProduct(p.id), renamed, '分类重名失败时商品同步必须回滚')
  await assert.rejects(store.updateProduct({ ...renamed, category: '不存在' }, renamed.revision), error => error.status === 400)
  await assert.rejects(store.insertProduct({ ...p, id: 'invalid-category', category: '不存在' }), error => error.status === 400)
  assert.deepStrictEqual(await store.getProduct(p.id), renamed)
  const order = { id: 'NOFKORDER1', productId: p.id, productName: p.name, unitPrice: p.price, quantity: 1, total: p.price, status: '待处理', image: p.image, color: p.color, address: { name: '测试', phone: '13800000000', detail: '测试地址' }, createdAt: Date.now(), requestKey: 'no-fk-test-order-key', fingerprint: 'test' }
  const orderInserted = latch(), orderCommit = latch()
  const createOrder = store.transaction(async connection => { await store.insertOrder(order, connection); orderInserted.resolve(); await orderCommit.promise })
  await orderInserted.promise
  const cannotDeleteProduct = assert.rejects(store.deleteProduct(p.id, renamed.revision), error => error.status === 409)
  orderCommit.resolve(); await createOrder; await cannotDeleteProduct
  assert(await store.getProduct(p.id)); assert.strictEqual((await store.getOrder(order.id, store.pool)).productId, p.id)
  await assert.rejects(store.transaction(connection => store.insertOrder({ ...order, id: 'missing-product', productId: 'missing' }, connection)), error => error.status === 404)
  await assert.rejects(store.transaction(connection => store.insertOrder({ ...order, id: 'missing-user', userId: 999999 }, connection)), error => error.status === 401)
  const empty = await store.insertCategory('可删除分类')
  assert.strictEqual(await store.deleteCategory(empty.id, 1), true)
  const free = { ...p, id: 'free-product', category: products[0].category }
  await store.insertProduct(free)
  assert.strictEqual(await store.deleteProduct(free.id, 1), true)
  await initializeDatabase({ config }); await noForeignKeys()
  assert.strictEqual((await store.getOrder(order.id, store.pool)).id, order.id)
  console.log('无外键测试通过：新建/重复初始化零外键、分类事务同步及回滚、并发新增与删除保护、商品关联订单删除保护、无效业务关联拒绝')
}
run().catch(error => { console.error(error); process.exitCode = 1 }).finally(async () => {
  if (store) await store.close()
  const { database, ...credentials } = config; const cleanup = await mysql.createConnection(credentials)
  try { await cleanup.query('DROP DATABASE IF EXISTS `' + database + '`') } finally { await cleanup.end() }
})
