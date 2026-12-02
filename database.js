const mysql = require('mysql2/promise')
const path = require('path')
const { hashPassword } = require('./auth')
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true })

function databaseConfig(options = {}) {
  return {
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD ?? '',
    database: process.env.MYSQL_DATABASE || 'shiwu',
    charset: 'utf8mb4',
    ...options
  }
}
function readProduct(row) {
  return row && { id: row.id, name: row.name, subtitle: row.subtitle, category: row.category, price: row.price, stock: row.stock, image: row.image, shippingLabel: row.shipping_label || '', color: row.color, material: row.material, size: row.size, tag: row.tag, description: row.description, notes: typeof row.notes === 'string' ? JSON.parse(row.notes) : row.notes, active: Boolean(row.active), isCarousel: Boolean(row.is_carousel), revision: row.revision }
}
function readAddress(row) {
  return row && { id: row.id, name: row.recipient_name, phone: row.recipient_phone, detail: row.recipient_address, isDefault: Boolean(row.is_default), revision: row.revision }
}
function readOrder(row) {
  return row && { id: row.id, userId: row.user_id || null, buyerOpenid: row.buyer_openid || '', productId: row.product_id, productName: row.product_name, unitPrice: row.unit_price, quantity: row.quantity, total: Number(row.total), status: row.status, image: row.image, color: row.color, address: { name: row.recipient_name, phone: row.recipient_phone, detail: row.recipient_address }, remark: row.remark, tracking: row.tracking, createdAt: Number(row.created_at), ...(row.updated_at === null ? {} : { updatedAt: Number(row.updated_at) }), requestKey: row.request_key, fingerprint: row.fingerprint }
}
function likeKeyword(value) { return '%' + value.replace(/[=%_]/g, character => '=' + character) + '%' }
function productFilter(activeOnly, filters) {
  const conditions = [], parameters = []
  if (activeOnly) conditions.push('active=1')
  if (filters.active && filters.active !== 'all') { conditions.push('active=?'); parameters.push(filters.active === 'active' ? 1 : 0) }
  if (filters.carousel && filters.carousel !== 'all') { conditions.push('is_carousel=?'); parameters.push(filters.carousel === 'yes' ? 1 : 0) }
  if (filters.category) { conditions.push('category=?'); parameters.push(filters.category) }
  if (filters.keyword) { conditions.push("(name LIKE ? ESCAPE '=' OR subtitle LIKE ? ESCAPE '=')"); parameters.push(likeKeyword(filters.keyword), likeKeyword(filters.keyword)) }
  return { where: conditions.length ? ' WHERE ' + conditions.join(' AND ') : '', parameters }
}
function readCategory(row) { return { id: row.id, name: row.name, revision: row.revision, productCount: Number(row.product_count || 0), showOnHome: Boolean(row.show_on_home), homeSort: row.home_sort } }
function createStore(options = {}) {
  const pool = mysql.createPool({ ...databaseConfig(options), connectionLimit: 5, supportBigNumbers: true, bigNumberStrings: true })
  async function pageRows(select, from, where, parameters, paging, order) {
    const [[count]] = await pool.execute('SELECT COUNT(*) AS total FROM ' + from + where, parameters)
    const total = Number(count.total), totalPages = Math.max(1, Math.ceil(total / paging.pageSize))
    const page = Math.min(paging.page, totalPages)
    const [rows] = await pool.query(select + ' FROM ' + from + where + ' ORDER BY ' + order + ' LIMIT ? OFFSET ?', parameters.concat([paging.pageSize, (page - 1) * paging.pageSize]))
    return { rows, pagination: { page, pageSize: paging.pageSize, total, totalPages, hasMore: page < totalPages } }
  }
  const store = {
    pool,
    async transaction(work) {
      const connection = await pool.getConnection()
      try {
        await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED')
        await connection.beginTransaction()
        const result = await work(connection)
        await connection.commit()
        return result
      } catch (error) { await connection.rollback(); throw error } finally { connection.release() }
    },
    async ensureAdmin(password) {
      const [[existing]] = await pool.query("SELECT id FROM admin_accounts WHERE username='admin'")
      if (existing) return
      const { hash, salt } = await hashPassword(password)
      await pool.execute("INSERT INTO admin_accounts (username,password_hash,password_salt,permissions,is_super,created_at,updated_at) VALUES ('admin',?,?,?,1,?,?) ON DUPLICATE KEY UPDATE username=admin_accounts.username", [hash, salt, '[]', Date.now(), Date.now()])
    },
    async getAccount(id) { const [[row]] = await pool.execute('SELECT * FROM admin_accounts WHERE id=?', [id]); return row },
    async getAccountByName(name) { const [[row]] = await pool.execute('SELECT * FROM admin_accounts WHERE username=?', [name]); return row },
    async getAccountPage(keyword, paging) {
      const result = await pageRows('SELECT id,username,permissions,active,is_super,auth_version,created_at', 'admin_accounts', keyword ? " WHERE username LIKE ? ESCAPE '='" : '', keyword ? [likeKeyword(keyword)] : [], paging, 'id')
      return { accounts: result.rows, pagination: result.pagination }
    },
    async insertAccount(username, password, permissions, active) {
      const { hash, salt } = await hashPassword(password)
      const [result] = await pool.execute('INSERT INTO admin_accounts (username,password_hash,password_salt,permissions,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?)', [username, hash, salt, JSON.stringify(permissions), active, Date.now(), Date.now()])
      return store.getAccount(result.insertId)
    },
    async updateAccount(id, revision, permissions, active, password) {
      const secret = password ? await hashPassword(password) : null
      const [result] = await pool.execute('UPDATE admin_accounts SET permissions=?,active=?,auth_version=auth_version+1,updated_at=?' + (secret ? ',password_hash=?,password_salt=?' : '') + ' WHERE id=? AND auth_version=?', [JSON.stringify(permissions), active, Date.now(), ...(secret ? [secret.hash, secret.salt] : []), id, revision])
      return result.affectedRows === 1
    },
    async changePassword(account, password) {
      const current = typeof account.permissions === 'string' ? JSON.parse(account.permissions) : account.permissions
      return store.updateAccount(account.id, account.auth_version, current, Boolean(account.active), password)
    },
    async deleteProduct(id, revision) {
      return store.transaction(async connection => {
        const product = await store.getProduct(id, connection, true)
        if (!product || product.revision !== revision) return false
        const [[linked]] = await connection.execute('SELECT COUNT(*) AS total FROM orders WHERE product_id=?', [id])
        if (Number(linked.total)) throw Object.assign(new Error('该商品已关联订单，请保留商品记录并使用下架功能'), { status: 409 })
        await connection.execute('DELETE FROM mini_favorites WHERE product_id=?', [id])
        await connection.execute('DELETE FROM products WHERE id=?', [id])
        return true
      })
    },
    async loginMiniUser(openid, tokenHash, expiresAt) {
      return store.transaction(async connection => {
        const now = Date.now()
        await connection.execute('INSERT INTO mini_users (openid,first_login_at,last_login_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE last_login_at=VALUES(last_login_at),login_count=login_count+1', [openid, now, now])
        const [[user]] = await connection.execute('SELECT id,openid,nickname,avatar FROM mini_users WHERE openid=?', [openid])
        await connection.execute('DELETE FROM mini_sessions WHERE expires_at<=?', [now])
        await connection.execute('INSERT INTO mini_sessions (token_hash,user_id,created_at,expires_at) VALUES (?,?,?,?)', [tokenHash, user.id, now, expiresAt])
        return user
      })
    },
    async getMiniUsers(ids) {
      ids = [...new Set(ids.filter(Boolean))]
      if (!ids.length) return []
      const [users] = await pool.execute('SELECT id,nickname,avatar FROM mini_users WHERE id IN (' + ids.map(() => '?').join(',') + ')', ids)
      return users
    },
    async getMiniUser(id) {
      const [[user]] = await pool.execute('SELECT id,nickname,avatar FROM mini_users WHERE id=?', [id])
      return user || null
    },
    async getMiniSession(tokenHash) {
      const [[user]] = await pool.execute('SELECT u.id,u.openid,u.nickname,u.avatar FROM mini_sessions s JOIN mini_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?', [tokenHash, Date.now()])
      return user
    },
    async updateMiniProfile(id, nickname, avatar) {
      await pool.execute('UPDATE mini_users SET nickname=?,avatar=? WHERE id=?', [nickname, avatar, id])
      const [[user]] = await pool.execute('SELECT id,openid,nickname,avatar FROM mini_users WHERE id=?', [id])
      return user
    },
    async getUserPage(keyword, paging) {
      const where = keyword ? " WHERE (CONVERT(u.openid USING utf8mb4) LIKE ? ESCAPE '=' OR CAST(u.id AS CHAR) LIKE ? ESCAPE '=' OR u.nickname LIKE ? ESCAPE '=')" : ''
      const result = await pageRows("SELECT u.*,(SELECT COUNT(*) FROM orders o WHERE o.user_id=u.id) AS order_count,(SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.user_id=u.id AND o.status<>'已取消') AS order_amount", 'mini_users u', where, keyword ? [likeKeyword(keyword), likeKeyword(keyword), likeKeyword(keyword)] : [], paging, 'u.last_login_at DESC,u.id DESC')
      return { users: result.rows.map(row => ({ id: row.id, openid: row.openid, nickname: row.nickname, avatar: row.avatar, firstLoginAt: Number(row.first_login_at), lastLoginAt: Number(row.last_login_at), loginCount: row.login_count, orderCount: Number(row.order_count), orderAmount: Number(row.order_amount) })), pagination: result.pagination }
    },
    async getAddresses(userId) {
      const [rows] = await pool.execute('SELECT * FROM mini_addresses WHERE user_id=? ORDER BY is_default DESC,id DESC', [userId])
      return rows.map(readAddress)
    },
    async saveAddress(userId, id, address) {
      return store.transaction(async connection => {
        const [[user]] = await connection.execute('SELECT id FROM mini_users WHERE id=? FOR UPDATE', [userId])
        if (!user) throw Object.assign(new Error('请重新登录'), { status: 401 })
        const [rows] = await connection.execute('SELECT * FROM mini_addresses WHERE user_id=? ORDER BY id DESC FOR UPDATE', [userId])
        const current = rows.find(row => row.id === id)
        if (id && !current) throw Object.assign(new Error('地址不存在或已删除'), { status: 404 })
        if (id && current.revision !== address.revision) throw Object.assign(new Error('地址已更新，请刷新后重试'), { status: 409 })
        if (!id && rows.length >= 20) throw Object.assign(new Error('最多保存20个地址，请先删除不再使用的地址'), { status: 400 })
        const isDefault = address.isDefault || rows.length === 0, now = Date.now()
        if (isDefault) await connection.execute('UPDATE mini_addresses SET is_default=0,revision=revision+1,updated_at=? WHERE user_id=? AND is_default=1 AND id<>?', [now, userId, id || 0])
        if (id) await connection.execute('UPDATE mini_addresses SET recipient_name=?,recipient_phone=?,recipient_address=?,is_default=?,revision=revision+1,updated_at=? WHERE id=? AND user_id=?', [address.name, address.phone, address.detail, isDefault, now, id, userId])
        else {
          const [result] = await connection.execute('INSERT INTO mini_addresses (user_id,recipient_name,recipient_phone,recipient_address,is_default,created_at,updated_at) VALUES (?,?,?,?,?,?,?)', [userId, address.name, address.phone, address.detail, isDefault, now, now])
          id = result.insertId
        }
        const [[row]] = await connection.execute('SELECT * FROM mini_addresses WHERE id=? AND user_id=?', [id, userId])
        return readAddress(row)
      })
    },
    async deleteAddress(userId, id, revision) {
      return store.transaction(async connection => {
        await connection.execute('SELECT id FROM mini_users WHERE id=? FOR UPDATE', [userId])
        const [[current]] = await connection.execute('SELECT * FROM mini_addresses WHERE id=? AND user_id=? FOR UPDATE', [id, userId])
        if (!current) throw Object.assign(new Error('地址不存在或已删除'), { status: 404 })
        if (current.revision !== revision) throw Object.assign(new Error('地址已更新，请刷新后重试'), { status: 409 })
        await connection.execute('DELETE FROM mini_addresses WHERE id=? AND user_id=?', [id, userId])
        if (current.is_default) await connection.execute('UPDATE mini_addresses SET is_default=1,revision=revision+1,updated_at=? WHERE user_id=? ORDER BY id DESC LIMIT 1', [Date.now(), userId])
      })
    },
    async getFavorite(userId, productId) {
      const [[row]] = await pool.execute('SELECT 1 AS saved FROM mini_favorites WHERE user_id=? AND product_id=?', [userId, productId])
      return Boolean(row)
    },
    async setFavorite(userId, productId, enabled) {
      return store.transaction(async connection => {
        const product = await store.getProduct(productId, connection, true)
        if (enabled && (!product || !product.active)) throw Object.assign(new Error('商品已下架或不存在'), { status: 404 })
        if (enabled) {
          const [[user]] = await connection.execute('SELECT id FROM mini_users WHERE id=? FOR UPDATE', [userId])
          if (!user) throw Object.assign(new Error('请重新登录'), { status: 401 })
          await connection.execute('INSERT INTO mini_favorites (user_id,product_id,created_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE product_id=mini_favorites.product_id', [userId, productId, Date.now()])
        } else await connection.execute('DELETE FROM mini_favorites WHERE user_id=? AND product_id=?', [userId, productId])
      })
    },
    async getFavoritePage(userId, paging) {
      const result = await pageRows('SELECT p.*,f.created_at AS favorited_at', 'mini_favorites f JOIN products p ON p.id=f.product_id', ' WHERE f.user_id=?', [userId], paging, 'f.created_at DESC,f.product_id')
      return { favorites: result.rows.map(row => ({ ...readProduct(row), favoritedAt: Number(row.favorited_at) })), pagination: result.pagination }
    },
    async getProducts(activeOnly = false, connection = pool, filters = {}) {
      const { where, parameters } = productFilter(activeOnly, filters)
      const [rows] = await connection.execute('SELECT * FROM products' + where + ' ORDER BY sort_order, id', parameters)
      return rows.map(readProduct)
    },
    async getProductPage(filters, paging, activeOnly = false) {
      const { where, parameters } = productFilter(activeOnly, filters)
      const result = await pageRows('SELECT *', 'products', where, parameters, paging, 'sort_order,id')
      return { products: result.rows.map(readProduct), pagination: result.pagination }
    },
    async getCategoryPage(keyword, paging) {
      const where = keyword ? " WHERE c.name LIKE ? ESCAPE '='" : ''
      const result = await pageRows('SELECT c.*,(SELECT COUNT(*) FROM products p WHERE p.category=c.name) AS product_count', 'categories c', where, keyword ? [likeKeyword(keyword)] : [], paging, 'c.id')
      return { categories: result.rows.map(readCategory), pagination: result.pagination }
    },
    async getOrderPage(filters, paging) {
      const conditions = [], parameters = []
      if (filters.userId) { conditions.push('user_id=?'); parameters.push(filters.userId) }
      if (filters.status === 'effective') { conditions.push('status<>?'); parameters.push('已取消') }
      else if (filters.status === 'unfulfilled') { conditions.push('status IN (?,?)'); parameters.push('待处理', '已确认') }
      else if (filters.status && filters.status !== 'all') { conditions.push('status=?'); parameters.push(filters.status) }
      if (filters.keyword) { conditions.push("(CONVERT(id USING utf8mb4) LIKE ? ESCAPE '=' OR product_name LIKE ? ESCAPE '=' OR recipient_name LIKE ? ESCAPE '=' OR recipient_phone LIKE ? ESCAPE '=' OR CONVERT(buyer_openid USING utf8mb4) LIKE ? ESCAPE '=')"); parameters.push(...Array(5).fill(likeKeyword(filters.keyword))) }
      const result = await pageRows('SELECT *', 'orders', conditions.length ? ' WHERE ' + conditions.join(' AND ') : '', parameters, paging, 'created_at DESC,id DESC')
      return { orders: result.rows.map(readOrder), pagination: result.pagination }
    },
    async getOverview() {
      const stats = await store.getProductStats()
      const [[orders]] = await pool.query("SELECT COUNT(*) AS totalOrders,COALESCE(SUM(status='待处理'),0) AS pendingOrders,COALESCE(SUM(status='已确认'),0) AS confirmedOrders,COALESCE(SUM(CASE WHEN status<>'已取消' THEN total ELSE 0 END),0) AS effectiveAmount FROM orders")
      const [recent] = await pool.query('SELECT * FROM orders ORDER BY created_at DESC,id DESC LIMIT 4')
      const [stock] = await pool.query('SELECT * FROM products WHERE active=1 AND stock<20 ORDER BY stock,id LIMIT 4')
      const [featured] = await pool.query('SELECT * FROM products WHERE active=1 AND is_carousel=1 ORDER BY sort_order,id LIMIT 10')
      return { stats: { ...stats, ...Object.fromEntries(Object.entries(orders).map(([key,value]) => [key,Number(value)])) }, recentOrders: recent.map(readOrder), lowStock: stock.map(readProduct), featured: featured.map(readProduct) }
    },
    async getImages() { const [rows] = await pool.query('SELECT DISTINCT image FROM products'); return rows.map(row => row.image) },
    async getHome() {
      const [products] = await pool.query('SELECT * FROM products WHERE active=1 ORDER BY sort_order,id LIMIT 6')
      const [arrivals] = await pool.query("SELECT * FROM products WHERE active=1 AND tag='新品' ORDER BY sort_order,id LIMIT 4")
      const [banners] = await pool.query('SELECT * FROM products WHERE active=1 AND is_carousel=1 ORDER BY sort_order,id LIMIT 10')
      const [homeCategories] = await pool.query('SELECT id,name,home_sort AS homeSort FROM categories WHERE show_on_home=1 ORDER BY home_sort,id')
      return { products: products.map(readProduct), arrivals: arrivals.map(readProduct), banners: banners.map(readProduct), homeCategories }
    },
    async getProductStats() {
      const [[row]] = await pool.query('SELECT COUNT(*) AS total_products,COALESCE(SUM(is_carousel),0) AS carousel_count,COALESCE(SUM(active),0) AS active_products FROM products')
      return { totalProducts: Number(row.total_products), carouselCount: Number(row.carousel_count), activeProducts: Number(row.active_products) }
    },
    async getCategories() {
      const [rows] = await pool.query('SELECT c.id,c.name,c.revision,c.show_on_home,c.home_sort,COUNT(p.id) AS product_count FROM categories c LEFT JOIN products p ON p.category=c.name GROUP BY c.id,c.name,c.revision,c.show_on_home,c.home_sort ORDER BY c.id')
      return rows.map(readCategory)
    },
    async insertCategory(name, settings = {}) {
      const [result] = await pool.execute('INSERT INTO categories (name,show_on_home,home_sort) VALUES (?,?,?)', [name, settings.showOnHome === undefined ? true : settings.showOnHome, settings.homeSort || 0])
      return { id: result.insertId, name, revision: 1, productCount: 0, showOnHome: settings.showOnHome === undefined ? true : settings.showOnHome, homeSort: settings.homeSort || 0 }
    },
    async renameCategory(id, name, revision, settings = {}) {
      return store.transaction(async connection => {
        const [[category]] = await connection.execute('SELECT * FROM categories WHERE id=? FOR UPDATE', [id])
        if (!category) return 'missing'
        if (category.revision !== revision) return 'conflict'
        const showOnHome = settings.showOnHome === undefined ? Boolean(category.show_on_home) : settings.showOnHome
        const homeSort = settings.homeSort === undefined ? category.home_sort : settings.homeSort
        if (category.name === name && Boolean(category.show_on_home) === showOnHome && category.home_sort === homeSort) return 'ok'
        if (category.name !== name) await connection.execute('UPDATE products SET category=?,revision=revision+1 WHERE category=?', [name, category.name])
        await connection.execute('UPDATE categories SET name=?,show_on_home=?,home_sort=?,revision=revision+1 WHERE id=?', [name, showOnHome, homeSort, id])
        return 'ok'
      })
    },
    async deleteCategory(id, revision) {
      return store.transaction(async connection => {
        const [[category]] = await connection.execute('SELECT name,revision FROM categories WHERE id=? FOR UPDATE', [id])
        if (!category || category.revision !== revision) return false
        const [[linked]] = await connection.execute('SELECT COUNT(*) AS total FROM products WHERE category=?', [category.name])
        if (Number(linked.total)) throw Object.assign(new Error('该分类下仍有商品（含已下架商品），请先修改商品分类后再删除'), { status: 409 })
        await connection.execute('DELETE FROM categories WHERE id=?', [id])
        return true
      })
    },
    async getProduct(id, connection = pool, lock = false) {
      const [rows] = await connection.execute('SELECT * FROM products WHERE id = ?' + (lock ? ' FOR UPDATE' : ''), [id])
      return readProduct(rows[0])
    },
    async insertProduct(product, sortOrder = -Date.now(), connection = pool) {
      if (connection === pool) return store.transaction(transaction => store.insertProduct(product, sortOrder, transaction))
      const [[category]] = await connection.execute('SELECT name FROM categories WHERE name=? FOR UPDATE', [product.category])
      if (!category) throw Object.assign(new Error('所选分类已删除或改名，请刷新后重新选择'), { status: 400 })
      await connection.execute('INSERT INTO products (id,name,subtitle,category,price,stock,image,shipping_label,color,material,size,tag,description,notes,active,is_carousel,revision,sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [product.id, product.name, product.subtitle, product.category, product.price, product.stock, product.image, product.shippingLabel || '', product.color, product.material, product.size, product.tag, product.description, JSON.stringify(product.notes), product.active, Boolean(product.isCarousel), product.revision, sortOrder])
    },
    async setCarousel(id, enabled, revision) {
      return store.transaction(async connection => {
        const [rows] = await connection.query('SELECT id,is_carousel,revision FROM products ORDER BY id FOR UPDATE')
        const product = rows.find(item => item.id === id)
        if (!product) return 'missing'
        if (product.revision !== revision) return 'conflict'
        if (Boolean(product.is_carousel) === enabled) return 'ok'
        if (enabled && rows.filter(item => item.is_carousel).length >= 10) return 'full'
        await connection.execute('UPDATE products SET is_carousel=?,revision=revision+1 WHERE id=?', [enabled, id])
        return 'ok'
      })
    },
    async bulkProducts(items, action) {
      return store.transaction(async connection => {
        const ids = items.map(item => item.id).sort(), placeholders = ids.map(() => '?').join(',')
        const carousel = action === 'carousel-set' || action === 'carousel-unset'
        const [rows] = await connection.query('SELECT id,revision,active,is_carousel FROM products' + (carousel ? '' : ' WHERE id IN (' + placeholders + ')') + ' ORDER BY id FOR UPDATE', carousel ? [] : ids)
        const selected = new Map(rows.map(item => [item.id, item]))
        if (items.some(item => !selected.has(item.id) || selected.get(item.id).revision !== item.revision)) return { error: '商品已变化或不存在，本次未修改任何商品，请刷新后重新勾选' }
        if (action === 'carousel-set' && rows.filter(item => item.is_carousel).length + items.filter(item => !selected.get(item.id).is_carousel).length > 10) return { error: '最多只能标记10个轮播商品，本次未修改任何商品，请减少勾选或先取消其他轮播' }
        if (action === 'delete') {
          const [[linked]] = await connection.query('SELECT COUNT(*) AS total FROM orders WHERE product_id IN (' + placeholders + ')', ids)
          if (Number(linked.total)) return { error: '所选商品中有商品已关联订单，本次未删除任何商品，请取消勾选这些商品后重试' }
          await connection.query('DELETE FROM mini_favorites WHERE product_id IN (' + placeholders + ')', ids)
          const [result] = await connection.query('DELETE FROM products WHERE id IN (' + placeholders + ')', ids)
          return { changed: result.affectedRows, unchanged: 0 }
        }
        const column = carousel ? 'is_carousel' : 'active', enabled = ['publish', 'carousel-set'].includes(action)
        const [result] = await connection.query('UPDATE products SET ' + column + '=?,revision=revision+1 WHERE id IN (' + placeholders + ') AND ' + column + '<>?', [enabled, ...ids, enabled])
        return { changed: result.affectedRows, unchanged: items.length - result.affectedRows }
      })
    },
    async updateProduct(product, revision) {
      return store.transaction(async connection => {
        const [[category]] = await connection.execute('SELECT name FROM categories WHERE name=? FOR UPDATE', [product.category])
        if (!category) throw Object.assign(new Error('所选分类已删除或改名，请刷新后重新选择'), { status: 400 })
        const [result] = await connection.execute('UPDATE products SET name=?,subtitle=?,category=?,price=?,stock=?,image=?,shipping_label=?,color=?,material=?,size=?,tag=?,description=?,notes=?,active=?,revision=revision+1 WHERE id=? AND revision=?', [product.name, product.subtitle, product.category, product.price, product.stock, product.image, product.shippingLabel || '', product.color, product.material, product.size, product.tag, product.description, JSON.stringify(product.notes), product.active, product.id, revision])
        return result.affectedRows === 1
      })
    },
    async changeStock(id, delta, connection) {
      await connection.execute('UPDATE products SET stock=stock+?,revision=revision+1 WHERE id=?', [delta, id])
    },
    async getOrders() {
      const [rows] = await pool.query('SELECT * FROM orders ORDER BY created_at DESC, id DESC')
      return rows.map(readOrder)
    },
    async getOrderByKey(key, connection = pool) {
      const [rows] = await connection.execute('SELECT * FROM orders WHERE request_key=?', [key])
      return readOrder(rows[0])
    },
    async getOrder(id, connection, lock = false) {
      const [rows] = await connection.execute('SELECT * FROM orders WHERE id=?' + (lock ? ' FOR UPDATE' : ''), [id])
      return readOrder(rows[0])
    },
    async insertOrder(order, connection) {
      const product = await store.getProduct(order.productId, connection, true)
      if (!product) throw Object.assign(new Error('商品不存在，无法创建订单'), { status: 404 })
      if (order.userId) {
        const [[user]] = await connection.execute('SELECT id FROM mini_users WHERE id=? FOR UPDATE', [order.userId])
        if (!user) throw Object.assign(new Error('小程序用户不存在，请重新登录'), { status: 401 })
      }
      await connection.execute('INSERT INTO orders (id,user_id,buyer_openid,product_id,product_name,unit_price,quantity,total,status,image,color,recipient_name,recipient_phone,recipient_address,remark,tracking,created_at,updated_at,request_key,fingerprint) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [order.id, order.userId || null, order.buyerOpenid || '', order.productId, order.productName, order.unitPrice, order.quantity, order.total, order.status, order.image, order.color, order.address.name, order.address.phone, order.address.detail, order.remark || '', order.tracking || '', order.createdAt, order.updatedAt || null, order.requestKey, order.fingerprint])
    },
    async updateOrder(order, connection) {
      await connection.execute('UPDATE orders SET status=?,tracking=?,updated_at=? WHERE id=?', [order.status, order.tracking, order.updatedAt, order.id])
    },
    close() { return pool.end() }
  }
  return store
}
module.exports = { createStore, databaseConfig }
