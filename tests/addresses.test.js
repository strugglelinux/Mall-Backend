const assert = require('assert')
const http = require('http')
const mysql = require('../node_modules/mysql2/promise')
const { createServer } = require('../server')
const { createStore, databaseConfig } = require('../database')
const { initializeDatabase } = require('../init-db')
const { products } = require('../data/products')
const config = databaseConfig({ host: '127.0.0.1', port: 3306, user: 'root', password: '', database: 'shiwu_test_addresses_' + process.pid + '_' + Date.now() })
let store, server
function request(path, method = 'GET', body, token, extra = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path, method, headers: { 'Content-Type': 'application/json', ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extra } }, res => {
      let raw = ''; res.on('data', c => { raw += c }); res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(raw) }) } catch (error) { reject(error) } })
    }); req.on('error', reject); req.end(payload)
  })
}
const base = { name: '地址测试', phone: '13800000000', detail: '测试省测试市测试区测试路1号', isDefault: false }
async function run() {
  await initializeDatabase({ config }); store = createStore(config)
  server = createServer({ store, exchangeWechatCode: async code => ({ openid: 'address-test-' + code }) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const a = (await request('/api/mini/login', 'POST', { code: 'a' })).data
  const b = (await request('/api/mini/login', 'POST', { code: 'b' })).data
  const list = async token => (await request('/api/mini/addresses', 'GET', undefined, token)).data.addresses
  assert.strictEqual((await request('/api/mini/addresses')).status, 401)
  assert.strictEqual((await request('/api/mini/addresses', 'POST', base)).status, 401)
  assert.strictEqual((await list(a.token)).length, 0)
  const first = await request('/api/mini/addresses', 'POST', { ...base, userId: b.user.id }, a.token)
  assert.strictEqual(first.status, 201); assert.strictEqual(first.data.address.isDefault, true)
  assert.strictEqual((await list(b.token)).length, 0, '不能用body伪造地址所属用户')
  const id = first.data.address.id, url = '/api/mini/addresses/' + id
  assert.strictEqual((await request(url, 'PUT', { ...base, revision: 1 }, b.token)).status, 404)
  assert.strictEqual((await request(url, 'DELETE', { revision: 1 }, b.token)).status, 404)
  const updated = await request(url, 'PUT', { ...base, name: '编辑后的收货人', isDefault: true, revision: 1 }, a.token)
  assert.strictEqual(updated.status, 200); assert.strictEqual(updated.data.address.revision, 2)
  assert.strictEqual((await request(url, 'PUT', { ...base, revision: 1 }, a.token)).status, 409)
  assert.strictEqual((await request(url, 'DELETE', { revision: 1 }, a.token)).status, 409)
  for (const invalid of [{ phone: '123' }, { detail: '太短' }, { name: '字'.repeat(31) }, { name: '坏\n姓名' }, { isDefault: 'true' }, { detail: '字'.repeat(201) }]) assert.strictEqual((await request('/api/mini/addresses', 'POST', { ...base, ...invalid }, a.token)).status, 400)
  const order = await request('/api/orders', 'POST', { productId: products[0].id, quantity: 1, expectedPrice: products[0].price, address: updated.data.address }, a.token, { 'Idempotency-Key': 'address-order-snapshot-test' })
  assert.strictEqual(order.status, 201)
  const defaults = await Promise.all([request('/api/mini/addresses', 'POST', { ...base, isDefault: true }, a.token), request('/api/mini/addresses', 'POST', { ...base, isDefault: true }, a.token)])
  assert(defaults.every(result => result.status === 201))
  let addresses = await list(a.token); assert.strictEqual(addresses.filter(row => row.isDefault).length, 1)
  const selected = addresses.find(row => row.isDefault)
  assert.strictEqual((await request('/api/mini/addresses/' + selected.id, 'DELETE', { revision: selected.revision }, a.token)).status, 200)
  addresses = await list(a.token); assert.strictEqual(addresses.filter(row => row.isDefault).length, 1, '删除默认地址后自动选择剩余地址')
  const original = addresses.find(row => row.id === id)
  assert.strictEqual((await request(url, 'DELETE', { revision: original.revision }, a.token)).status, 200)
  const snapshot = (await request('/api/mini/orders', 'GET', undefined, a.token)).data.orders[0]
  assert.strictEqual(snapshot.address.name, '编辑后的收货人'); assert.strictEqual(snapshot.address.detail, base.detail)
  while ((await list(a.token)).length < 20) assert.strictEqual((await request('/api/mini/addresses', 'POST', base, a.token)).status, 201)
  assert.strictEqual((await request('/api/mini/addresses', 'POST', base, a.token)).status, 400)
  const [[keys]] = await store.pool.query('SELECT COUNT(*) AS n FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()'); assert.strictEqual(Number(keys.n), 0)
  const [[comments]] = await store.pool.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='mini_addresses' AND COLUMN_COMMENT=''"); assert.strictEqual(Number(comments.n), 0)
  console.log('地址集成测试通过：用户隔离、增改删、校验、默认地址并发唯一与删除提升、旧版本冲突、20条上限、订单快照、零外键及字段备注')
}
run().catch(error => { console.error(error); process.exitCode = 1 }).finally(async () => {
  if (server && server.listening) await new Promise(resolve => server.close(resolve)); else if (store) await store.close()
  const { database, ...credentials } = config; const connection = await mysql.createConnection(credentials)
  try { await connection.query('DROP DATABASE IF EXISTS `' + database + '`') } finally { await connection.end() }
})
