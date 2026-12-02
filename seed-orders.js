const crypto = require('crypto')
const { createStore } = require('./database')
const { buildOrder } = require('./utils/order')

async function seedOrders(config) {
  const store = createStore(config)
  try {
    return await store.transaction(async connection => {
      await connection.query('SELECT id FROM products WHERE active=1 ORDER BY id FOR UPDATE')
      const products = await store.getProducts(true, connection)
      if (!products.length) throw new Error('请先添加在售商品，再生成订单测试数据')
      const statuses = ['待处理', '已确认', '已发货', '已取消']
      const now = Date.now()
      let added = 0, skipped = 0
      for (let index = 0; index < 32; index++) {
        const requestKey = 'test-order-seed-v1-' + String(index + 1).padStart(2, '0')
        if (await store.getOrderByKey(requestKey, connection)) { skipped++; continue }
        const product = products[index % products.length], quantity = index % 3 + 1
        if (product.stock < quantity) throw new Error('商品库存不足，本次测试订单未写入：' + product.name)
        const address = { name: '测试用户' + String(index + 1).padStart(2, '0'), phone: '13800000000', detail: '测试省测试市测试区测试路' + (index + 1) + '号（测试地址）' }
        const createdAt = now - index * 6 * 3600000
        const order = buildOrder(product, quantity, address, '测试订单：用于列表、筛选、分页及状态处理验证', createdAt)
        order.id = 'TEST' + createdAt + crypto.randomBytes(4).toString('hex').toUpperCase()
        order.status = statuses[index % statuses.length]
        order.image = product.image; order.color = product.color
        if (order.status !== '待处理') order.updatedAt = Math.min(now, createdAt + 3600000)
        if (order.status === '已发货') order.tracking = 'TEST' + String(index + 1).padStart(8, '0')
        if (order.status !== '已取消') {
          await store.changeStock(product.id, -quantity, connection)
          product.stock -= quantity
        }
        await store.insertOrder({ ...order, requestKey, fingerprint: JSON.stringify([product.id, quantity, address, order.remark, product.price]) }, connection)
        added++
      }
      return { added, skipped }
    })
  } finally { await store.close() }
}
if (require.main === module) seedOrders().then(result => console.log('订单测试数据生成完成：' + JSON.stringify(result))).catch(error => { console.error('生成失败：' + error.message); process.exitCode = 1 })
module.exports = { seedOrders }
