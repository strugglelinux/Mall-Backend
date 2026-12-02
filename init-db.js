const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const mysql = require('mysql2/promise')
const { products: seedProducts } = require('./data/products')
const { createStore, databaseConfig } = require('./database')

async function initializeDatabase(options = {}) {
  const config = databaseConfig(options.config)
  if (!/^[a-zA-Z0-9_]+$/.test(config.database)) throw new Error('数据库名称只能包含字母、数字及下划线')
  const { database, ...credentials } = config
  const connection = await mysql.createConnection(credentials)
  try {
    await connection.query('CREATE DATABASE IF NOT EXISTS `' + database + '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci')
    await connection.query('USE `' + database + '`')
    const [foreignKeys] = await connection.execute('SELECT TABLE_NAME,CONSTRAINT_NAME FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=?', [database])
    const identifier = value => '`' + value.replace(/`/g, '``') + '`'
    for (const key of foreignKeys) await connection.query('ALTER TABLE ' + identifier(key.TABLE_NAME) + ' DROP FOREIGN KEY ' + identifier(key.CONSTRAINT_NAME))
    const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')
    for (const statement of schema.split(/;\s*(?:\n|$)/).filter(value => value.trim())) await connection.query(statement)
    const [[descriptionColumn]] = await connection.query("SELECT COLUMN_COMMENT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='products' AND COLUMN_NAME='description'")
    if (descriptionColumn.COLUMN_COMMENT !== '商品详情内容，兼容纯文本及经服务端过滤的富文本HTML') await connection.query("ALTER TABLE products MODIFY COLUMN description TEXT NOT NULL COMMENT '商品详情内容，兼容纯文本及经服务端过滤的富文本HTML'")
    const [shippingColumns] = await connection.query("SHOW COLUMNS FROM products LIKE 'shipping_label'")
    if (!shippingColumns.length) await connection.query("ALTER TABLE products ADD COLUMN shipping_label VARCHAR(8) NOT NULL DEFAULT '' COMMENT '商品配送展示说明：空字符串不显示，包邮或不包邮；不参与运费计算'")
    const [profileColumns] = await connection.query('SHOW COLUMNS FROM mini_users')
    const profileFields = profileColumns.map(item => item.Field)
    if (!profileFields.includes('nickname')) await connection.query("ALTER TABLE mini_users ADD COLUMN nickname VARCHAR(40) NOT NULL DEFAULT '' COMMENT '用户主动填写并确认的小程序昵称，未设置时为空'")
    if (!profileFields.includes('avatar')) await connection.query("ALTER TABLE mini_users ADD COLUMN avatar VARCHAR(200) NOT NULL DEFAULT '' COMMENT '用户主动选择并保存的头像路径，未设置时为空'")
    const [orderUserColumns] = await connection.query("SHOW COLUMNS FROM orders LIKE 'user_id'")
    if (!orderUserColumns.length) await connection.query("ALTER TABLE orders ADD COLUMN user_id INT UNSIGNED NULL COMMENT '已验证的下单用户编号，历史或测试订单为NULL', ADD INDEX idx_orders_user_created (user_id,created_at)")
    const [orderOpenidColumns] = await connection.query("SHOW COLUMNS FROM orders LIKE 'buyer_openid'")
    if (!orderOpenidColumns.length) await connection.query("ALTER TABLE orders ADD COLUMN buyer_openid VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '' COMMENT '下单时微信OpenID快照，历史或测试订单为空'")
    const [categoryColumns] = await connection.execute("SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='categories'", [database])
    const categoryFields = categoryColumns.map(item => item.COLUMN_NAME)
    if (!categoryFields.includes('show_on_home')) await connection.query("ALTER TABLE categories ADD COLUMN show_on_home BOOLEAN NOT NULL DEFAULT TRUE COMMENT '是否在小程序首页展示分类导航，1显示，0隐藏'")
    if (!categoryFields.includes('home_sort')) await connection.query("ALTER TABLE categories ADD COLUMN home_sort INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '首页分类排序，数值越小越靠前，相同时按分类编号排列'")
    const [carouselColumns] = await connection.execute("SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='products' AND COLUMN_NAME='is_carousel'", [database])
    if (!carouselColumns.length) {
      await connection.query("ALTER TABLE products ADD COLUMN is_carousel BOOLEAN NOT NULL DEFAULT FALSE COMMENT '首页轮播标记，最多10个商品，1为已标记；下架时保留标记但首页不展示' AFTER active")
      await connection.query("UPDATE products SET is_carousel=1 WHERE id IN ('cup','vase','plate')")
    }
    await connection.query('INSERT INTO categories (name) SELECT category FROM products GROUP BY category ORDER BY MIN(sort_order) ON DUPLICATE KEY UPDATE name=categories.name')
    const [comments] = await connection.execute("SELECT TABLE_NAME,COLUMN_NAME,COLUMN_COMMENT FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=? AND ((TABLE_NAME='products' AND COLUMN_NAME='category') OR (TABLE_NAME='orders' AND COLUMN_NAME='product_id'))", [database])
    if (comments.some(item => item.TABLE_NAME === 'products' && item.COLUMN_COMMENT !== '商品所属分类名称，由应用层校验并在分类改名时事务同步')) await connection.query("ALTER TABLE products MODIFY COLUMN category VARCHAR(40) NOT NULL COMMENT '商品所属分类名称，由应用层校验并在分类改名时事务同步'")
    if (comments.some(item => item.TABLE_NAME === 'orders' && item.COLUMN_COMMENT !== '关联商品编号，由应用层事务校验products.id')) await connection.query("ALTER TABLE orders MODIFY COLUMN product_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL COMMENT '关联商品编号，由应用层事务校验products.id'")
  } finally { await connection.end() }
  const store = createStore(config)
  try {
    const [[counts]] = await store.pool.query('SELECT (SELECT COUNT(*) FROM products) AS products, (SELECT COUNT(*) FROM orders) AS orders')
    if (Number(counts.products) || Number(counts.orders)) return { imported: false, products: Number(counts.products), orders: Number(counts.orders) }
    const source = options.source || path.join(__dirname, 'storage', 'db.json')
    const legacy = options.seed || (fs.existsSync(source) ? JSON.parse(fs.readFileSync(source, 'utf8')) : { products: seedProducts.map(item => ({ ...item, active: true, revision: 1 })), orders: [] })
    await store.transaction(async transaction => {
      for (const name of new Set(legacy.products.map(product => product.category))) {
        await transaction.execute('INSERT INTO categories (name) VALUES (?) ON DUPLICATE KEY UPDATE name=categories.name', [name])
      }
      for (let index = 0; index < legacy.products.length; index++) {
        const product = legacy.products[index]
        await store.insertProduct({ ...product, active: product.active !== false, revision: product.revision || 1, isCarousel: product.isCarousel === undefined ? ['cup', 'vase', 'plate'].includes(product.id) : product.isCarousel }, index, transaction)
      }
      for (const item of legacy.orders) {
        const product = legacy.products.find(product => product.id === item.productId)
        if (!product) throw new Error('历史订单关联的商品不存在：' + item.id)
        await store.insertOrder({ ...item, image: item.image || product.image, color: item.color || product.color, requestKey: item.requestKey || 'migrated-' + crypto.randomBytes(16).toString('hex'), fingerprint: item.fingerprint || JSON.stringify([item.productId, item.quantity, item.address, item.remark || '', item.unitPrice]) }, transaction)
      }
    })
    return { imported: true, products: legacy.products.length, orders: legacy.orders.length }
  } finally { await store.close() }
}
if (require.main === module) initializeDatabase().then(result => console.log('MySQL 初始化完成：', result)).catch(error => { console.error('MySQL 初始化失败：' + error.message); process.exitCode = 1 })
module.exports = { initializeDatabase }
