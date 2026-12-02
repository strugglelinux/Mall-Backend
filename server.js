const http = require('http')
const https = require('https')
const tls = require('tls')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { products: seedProducts } = require('./data/products')
const { buildOrder, validateAddress } = require('./utils/order')
const { createStore } = require('./database')
const { initializeDatabase } = require('./init-db')
const { saveUpload, uploadPattern } = require('./uploads')
const { permissions, verifyPassword, publicAccount } = require('./auth')
const { cleanDescription } = require('./rich-description')
const { exchangeWechatCode } = require('./wechat')
const root = __dirname
const statuses = ['待处理', '已确认', '已发货', '已取消']

function serverConfig(env = process.env) {
  const host = env.HOST || '127.0.0.1', port = Number(env.PORT || 3100)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须为1至65535的整数')
  if (!host.trim() || /[\s/]/.test(host)) throw new Error('HOST 只能填写监听IP或主机名，不能包含协议或路径')
  const certFile = (env.HTTPS_CERT_FILE || '').trim(), keyFile = (env.HTTPS_KEY_FILE || '').trim()
  if (Boolean(certFile) !== Boolean(keyFile)) throw new Error('HTTPS_CERT_FILE 和 HTTPS_KEY_FILE 必须同时填写')
  const fallback = (certFile ? 'https://' : 'http://') + (host.includes(':') ? '[' + host + ']' : host) + ':' + port
  let address
  try { address = new URL(env.BACKEND_URL || fallback) } catch (_) { throw new Error('BACKEND_URL 须为完整的 http:// 或 https:// 访问地址') }
  if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password || address.pathname !== '/' || address.search || address.hash) throw new Error('BACKEND_URL 只填写协议、域名或IP及端口，不包含路径、账号或参数')
  if (certFile && address.protocol !== 'https:') throw new Error('启用 HTTPS 证书后，BACKEND_URL 必须使用 https://')
  const config = { host, port, publicUrl: address.origin }
  if (certFile) {
    try {
      config.tls = { cert: fs.readFileSync(path.resolve(root, certFile)), key: fs.readFileSync(path.resolve(root, keyFile)), minVersion: 'TLSv1.2' }
      tls.createSecureContext(config.tls)
    } catch (_) { throw new Error('HTTPS 证书或私钥无法读取、格式错误或不匹配，请检查 HTTPS_CERT_FILE 和 HTTPS_KEY_FILE') }
  }
  return config
}

function brandingConfig(settings = {}) {
  const defaults = require('./config/branding.json')
  const result = {}
  for (const key of ['name', 'englishName', 'storeName', 'sidebarSubtitle', 'footerName']) {
    const value = settings[key] === undefined ? defaults[key] : settings[key]
    if (typeof value !== 'string' || !value.trim() || value.length > 80) throw new Error('后台品牌配置 ' + key + ' 须为1至80个字符')
    result[key] = value.trim()
  }
  return { ...result, initial: Array.from(result.name)[0] }
}
function renderBranding(html, branding) {
  return html.replace(/\{\{(name|englishName|storeName|sidebarSubtitle|footerName|initial)\}\}/g, (_, key) => branding[key].replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character])))
}

function createServer(options = {}) {
  const branding = brandingConfig(options.branding)
  const publicOrigin = options.publicUrl ? serverConfig({ BACKEND_URL: options.publicUrl }).publicUrl : ''
  const cookieSecurity = options.tls || publicOrigin.startsWith('https://') ? '; Secure' : ''
  const store = options.store || createStore()
  const uploadDirectory = options.uploadDirectory || path.join(__dirname, 'storage', 'uploads')
  const avatarDirectory = options.avatarDirectory || path.join(__dirname, 'storage', 'avatars')
  let accountsReady
  const sessions = new Map()
  const attempts = new Map()
  const miniAttempts = new Map()
  function fail(message, status = 400) { const error = new Error(message); error.status = status; throw error }
  function text(value, label, max, required = true) {
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(label + '填写不正确')
    return value.trim()
  }
  function paginationOf(url, defaultSize = 20) {
    const page = Number(url.searchParams.get('page') || 1), pageSize = Number(url.searchParams.get('pageSize') || defaultSize)
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) fail('页码或每页条数不正确（每页1至100条）')
    return { page, pageSize }
  }
  function categorySettings(body) {
    if (body.showOnHome !== undefined && typeof body.showOnHome !== 'boolean') fail('首页显示开关不正确')
    if (body.homeSort !== undefined && (!Number.isInteger(body.homeSort) || body.homeSort < 0 || body.homeSort > 9999)) fail('首页排序必须为0至9999的整数')
    return { showOnHome: body.showOnHome, homeSort: body.homeSort }
  }
  function productInput(body) {
    const value = {}
    for (const [key, label, max] of [['name', '商品名称', 40], ['subtitle', '商品简介', 60], ['color', '款式', 40], ['material', '材质', 60], ['size', '规格', 60], ['tag', '标签', 20]]) {
      value[key] = text(body[key], label, max)
    }
    value.description = cleanDescription(body.description, src => {
      const uploaded = uploadPattern.exec(src)
      const file = uploaded ? path.join(uploadDirectory, uploaded[1]) : /^\/assets\/[a-z-]+\.png$/.test(src) ? path.join(root, src) : null
      return Boolean(file && fs.existsSync(file))
    })
    value.shippingLabel = body.shippingLabel === undefined ? '' : body.shippingLabel
    if (!['', '包邮', '不包邮'].includes(value.shippingLabel)) fail('配送说明请选择不显示、包邮或不包邮')
    value.category = text(body.category, '商品分类', 40)
    if (!Number.isInteger(body.price) || body.price < 1 || body.price > 100000000) fail('价格必须为正数，最多两位小数')
    if (!Number.isInteger(body.stock) || body.stock < 0 || body.stock > 1000000) fail('库存必须为0至100万的整数')
    if (typeof body.active !== 'boolean') fail('上下架状态不正确')
    const uploaded = typeof body.image === 'string' && uploadPattern.exec(body.image)
    const imageFile = uploaded ? path.join(uploadDirectory, uploaded[1]) : typeof body.image === 'string' && /^\/assets\/[a-z-]+\.png$/.test(body.image) ? path.join(root, body.image) : null
    if (!imageFile || !fs.existsSync(imageFile)) fail('请上传图片或选择已有商品图片')
    if (!Array.isArray(body.notes) || !body.notes.length || body.notes.length > 8) fail('请填写1至8条商品说明')
    value.notes = body.notes.map(note => text(note, '商品说明', 150))
    return { ...value, category: value.category, price: body.price, stock: body.stock, active: body.active, image: body.image }
  }
  async function bodyOf(req) {
    let body = ''
    for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 131072) fail('请求内容过大', 413) }
    let value
    try { value = JSON.parse(body || '{}') } catch (_) { fail('请求格式不正确') }
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('请求格式不正确')
    return value
  }
  const handler = async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('Cache-Control', 'no-store')
    function json(status, data) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)) }
    try {
      const url = new URL(req.url, 'http://localhost')
      const method = req.method
      const route = url.pathname
      const cookie = /(?:^|;\s*)shiwu_session=([a-f0-9]+)/.exec(req.headers.cookie || '')
      const session = cookie && sessions.get(cookie[1])
      let account
      if (route.startsWith('/api/admin/')) {
        if (!accountsReady) accountsReady = store.ensureAdmin(options.password || process.env.ADMIN_PASSWORD || 'shiwu123456')
        await accountsReady
        if (session && session.expires > Date.now()) account = await store.getAccount(session.accountId)
      }
      const loggedIn = account && account.active && account.auth_version === session.version
      function requirePermission(key) { if (!account.is_super && !publicAccount(account).permissions.includes(key)) fail('没有此操作权限', 403) }
      function requireAdmin() { if (!account.is_super) fail('仅管理员可管理账户', 403) }
      function passwordInput(value) {
        if (typeof value !== 'string' || value.length < 8 || value.length > 200 || !value.trim()) fail('密码须为8至200个字符')
        return value
      }
      function permissionInput(value) {
        if (!Array.isArray(value) || value.some(key => !permissions.some(item => item.key === key))) fail('权限设置不正确')
        return [...new Set(value)]
      }
      if (route.startsWith('/api/admin/')) {
        if (!['GET', 'HEAD'].includes(method)) {
          const origin = req.headers.origin
          if (origin && origin !== (publicOrigin || (req.socket.encrypted ? 'https://' : 'http://') + req.headers.host)) fail('请求来源不允许', 403)
          if (route !== '/api/admin/login' && (!loggedIn || req.headers['x-csrf-token'] !== session.csrf)) fail('登录失效，请重新登录', 401)
        }
        if (route !== '/api/admin/login' && !loggedIn) fail('请先登录管理后台', 401)
      }
      if (route === '/api/admin/login' && method === 'POST') {
        const ip = req.socket.remoteAddress
        const attempt = attempts.get(ip) || { count: 0, until: Date.now() + 60000 }
        if (attempt.until < Date.now()) { attempt.count = 0; attempt.until = Date.now() + 60000 }
        if (attempt.count >= 10) fail('尝试次数过多，请一分钟后重试', 429)
        const body = await bodyOf(req)
        const password = typeof body.password === 'string' && body.password.length <= 200 ? body.password : ''
        const user = typeof body.username === 'string' && body.username.length <= 30 ? await store.getAccountByName(body.username) : null
        if (!await verifyPassword(password, user) || !user.active) {
          attempt.count++; attempts.set(ip, attempt); fail('账号或密码错误', 401)
        }
        attempts.delete(ip)
        for (const [key, value] of sessions) if (value.expires < Date.now()) sessions.delete(key)
        const token = crypto.randomBytes(32).toString('hex')
        const csrf = crypto.randomBytes(24).toString('hex')
        sessions.set(token, { accountId: user.id, version: user.auth_version, csrf, expires: Date.now() + 8 * 3600000 })
        res.setHeader('Set-Cookie', 'shiwu_session=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800' + cookieSecurity)
        return json(200, { account: publicAccount(user), permissionOptions: permissions, csrf })
      }
      if (route === '/api/admin/session' && method === 'GET') return json(200, { account: publicAccount(account), permissionOptions: permissions, csrf: session.csrf })
      if (route === '/api/admin/logout' && method === 'POST') {
        sessions.delete(cookie[1]); res.setHeader('Set-Cookie', 'shiwu_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' + cookieSecurity); return json(200, { ok: true })
      }
      if (route === '/api/admin/password' && method === 'PUT') {
        const body = await bodyOf(req)
        if (!await verifyPassword(typeof body.currentPassword === 'string' && body.currentPassword.length <= 200 ? body.currentPassword : '', account)) fail('当前密码不正确')
        if (!await store.changePassword(account, passwordInput(body.password))) fail('账户已变化，请重新登录', 409)
        sessions.delete(cookie[1])
        return json(200, { ok: true })
      }
      if (route === '/api/admin/accounts' && method === 'GET') {
        requireAdmin()
        const result = await store.getAccountPage(text(url.searchParams.get('keyword') || '', '搜索关键词', 100, false), paginationOf(url))
        return json(200, { ...result, accounts: result.accounts.map(publicAccount) })
      }
      if (route === '/api/admin/accounts' && method === 'POST') {
        requireAdmin()
        const body = await bodyOf(req), username = text(body.username, '账号', 30)
        if (!/^[a-zA-Z0-9_]{3,30}$/.test(username)) fail('账号须为3至30位字母、数字或下划线')
        if (typeof body.active !== 'boolean') fail('账户状态不正确')
        const user = await store.insertAccount(username, passwordInput(body.password || 'shiwu123456'), permissionInput(body.permissions), body.active)
        return json(201, publicAccount(user))
      }
      if (/^\/api\/admin\/accounts\/\d+$/.test(route) && method === 'PUT') {
        requireAdmin()
        const id = Number(route.split('/').pop()), body = await bodyOf(req)
        const user = await store.getAccount(id)
        if (!user) fail('账户不存在', 404)
        if (user.is_super) fail('内置管理员的状态和权限不可修改，请使用修改密码入口')
        if (typeof body.active !== 'boolean' || !Number.isInteger(body.revision)) fail('账户状态或版本不正确')
        if (!await store.updateAccount(id, body.revision, permissionInput(body.permissions), body.active, body.password ? passwordInput(body.password) : undefined)) fail('账户已变化，请刷新后重试', 409)
        return json(200, { ok: true })
      }
      async function miniUser() {
        const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '')
        const user = token && await store.getMiniSession(crypto.createHash('sha256').update(token[1]).digest('hex'))
        if (!user) fail('请先登录微信账号', 401)
        return user
      }
      if (route === '/api/mini/login' && method === 'POST') {
        const ip = req.socket.remoteAddress, now = Date.now()
        for (const [key, value] of miniAttempts) if (value.until <= now) miniAttempts.delete(key)
        const attempt = miniAttempts.get(ip) || { count: 0, until: now + 60000 }
        if (attempt.count >= 30) fail('登录过于频繁，请稍后重试', 429)
        attempt.count++; miniAttempts.set(ip, attempt)
        const body = await bodyOf(req), code = text(body.code, '微信登录凭证', 256)
        const identity = await (options.exchangeWechatCode || exchangeWechatCode)(code)
        if (!identity || typeof identity.openid !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(identity.openid)) fail('微信登录验证失败', 502)
        const token = crypto.randomBytes(32).toString('hex'), expiresAt = Date.now() + 7 * 86400000
        const user = await store.loginMiniUser(identity.openid, crypto.createHash('sha256').update(token).digest('hex'), expiresAt)
        return json(200, { token, expiresAt, user: { ...user, label: user.nickname || '微信用户 #' + user.id } })
      }
      if (route === '/api/mini/session' && method === 'GET') {
        const user = await miniUser()
        return json(200, { user: { ...user, label: user.nickname || '微信用户 #' + user.id } })
      }
      if (route === '/api/mini/avatar' && method === 'POST') {
        const user = await miniUser()
        const saved = await saveUpload(req, path.join(avatarDirectory, String(user.id)))
        return json(201, { avatar: '/avatars/' + user.id + '/' + path.basename(saved.image) })
      }
      if (route === '/api/mini/profile' && method === 'PUT') {
        const user = await miniUser(), body = await bodyOf(req)
        const nickname = text(body.nickname, '昵称', 40)
        if (/[\u0000-\u001f\u007f]/.test(nickname)) fail('昵称不能包含控制字符')
        const avatar = body.avatar === undefined ? user.avatar : body.avatar
        if (typeof avatar !== 'string') fail('头像路径不正确')
        if (avatar) {
          const match = /^\/avatars\/([1-9]\d*)\/([a-f0-9]{32}\.(?:png|jpg))$/.exec(avatar)
          if (!match || Number(match[1]) !== user.id || !fs.existsSync(path.join(avatarDirectory, match[1], match[2]))) fail('请先选择并上传自己的头像')
        }
        const updated = await store.updateMiniProfile(user.id, nickname, avatar)
        return json(200, { user: { ...updated, label: updated.nickname || '微信用户 #' + updated.id } })
      }
      const addressMatch = /^\/api\/mini\/addresses\/([1-9]\d*)$/.exec(route)
      if (route === '/api/mini/addresses' || addressMatch) {
        const user = await miniUser(), id = addressMatch ? Number(addressMatch[1]) : 0
        if (!Number.isSafeInteger(id) || id > 4294967295) fail('地址编号不正确')
        if (!id && method === 'GET') return json(200, { addresses: await store.getAddresses(user.id) })
        if ((!id && method === 'POST') || (id && method === 'PUT')) {
          const body = await bodyOf(req)
          const address = { name: text(body.name, '收货人', 30), phone: text(body.phone, '手机号', 11), detail: text(body.detail, '收货地址', 200), isDefault: body.isDefault, revision: body.revision }
          const error = validateAddress(address); if (error) fail(error)
          if (/[\u0000-\u001f\u007f]/.test(address.name + address.phone + address.detail)) fail('收货信息不能包含控制字符')
          if (typeof address.isDefault !== 'boolean') fail('默认地址设置不正确')
          if (id && (!Number.isInteger(address.revision) || address.revision < 1)) fail('地址版本不正确')
          return json(id ? 200 : 201, { address: await store.saveAddress(user.id, id, address) })
        }
        if (id && method === 'DELETE') {
          const body = await bodyOf(req)
          if (!Number.isInteger(body.revision) || body.revision < 1) fail('地址版本不正确')
          await store.deleteAddress(user.id, id, body.revision)
          return json(200, { ok: true })
        }
        fail('接口不存在', 404)
      }
      if (route === '/api/mini/orders' && method === 'GET') {
        const user = await miniUser(), status = url.searchParams.get('status') || 'all'
        if (!['all', ...statuses].includes(status)) fail('订单状态筛选不正确')
        const result = await store.getOrderPage({ userId: user.id, status }, paginationOf(url, 20))
        return json(200, { ...result, orders: result.orders.map(({ requestKey, fingerprint, ...order }) => order) })
      }
      if (route === '/api/mini/favorites' && method === 'GET') {
        const user = await miniUser()
        return json(200, await store.getFavoritePage(user.id, paginationOf(url, 20)))
      }
      const favoriteMatch = /^\/api\/mini\/favorites\/([^/]+)$/.exec(route)
      if (favoriteMatch && ['GET', 'PUT'].includes(method)) {
        const user = await miniUser(), productId = text(favoriteMatch[1], '商品编号', 64)
        if (method === 'GET') return json(200, { favorite: await store.getFavorite(user.id, productId) })
        const body = await bodyOf(req)
        if (typeof body.favorite !== 'boolean') fail('收藏状态不正确')
        await store.setFavorite(user.id, productId, body.favorite)
        return json(200, { favorite: body.favorite })
      }
      if (route === '/api/admin/users' && method === 'GET') {
        requirePermission('users.view')
        return json(200, await store.getUserPage(text(url.searchParams.get('keyword') || '', '搜索关键词', 100, false), paginationOf(url)))
      }
      if (route === '/api/home' && method === 'GET') return json(200, await store.getHome())
      if (route === '/api/products' && method === 'GET') {
        const filters = { keyword: text(url.searchParams.get('keyword') || '', '搜索关键词', 100, false), category: text(url.searchParams.get('category') || '', '筛选分类', 40, false) }
        return json(200, { ...(await store.getProductPage(filters, paginationOf(url, 30), true)), categories: ['全部', ...(await store.getCategories()).map(item => item.name)] })
      }
      if (route.startsWith('/api/products/') && method === 'GET') {
        const product = await store.getProduct(route.slice(14))
        if (!product || !product.active) fail('商品已下架或不存在', 404)
        return json(200, product)
      }
      if (route === '/api/admin/uploads' && method === 'POST') { if (!account.is_super && !publicAccount(account).permissions.some(key => ['products.add', 'products.edit'].includes(key))) fail('没有上传商品图片权限', 403); return json(201, await saveUpload(req, uploadDirectory)) }
      if (route === '/api/admin/overview' && method === 'GET') return json(200, await store.getOverview())
      if (route === '/api/admin/options' && method === 'GET') return json(200, { categories: ['全部', ...(await store.getCategories()).map(item => item.name)], images: [...new Set(seedProducts.map(item => item.image).concat(await store.getImages()))] })
      if (route === '/api/admin/product-preview' && method === 'POST') {
        const body = await bodyOf(req)
        const description = body.description === '' ? '' : cleanDescription(body.description, src => {
          const uploaded = uploadPattern.exec(src)
          const file = uploaded ? path.join(uploadDirectory, uploaded[1]) : /^\/assets\/[a-z-]+\.png$/.test(src) ? path.join(root, src) : null
          return Boolean(file && fs.existsSync(file))
        })
        return json(200, { description })
      }
      if (route === '/api/admin/categories' && method === 'GET') return json(200, await store.getCategoryPage(text(url.searchParams.get('keyword') || '', '搜索关键词', 100, false), paginationOf(url)))
      if (route === '/api/admin/categories' && method === 'POST') {
        requirePermission('categories.add')
        const body = await bodyOf(req)
        const name = text(body.name, '分类名称', 40)
        if (name === '全部') fail('“全部”为筛选项名称，请使用其他分类名称')
        return json(201, await store.insertCategory(name, categorySettings(body)))
      }
      if (route.startsWith('/api/admin/categories/') && ['PUT', 'DELETE'].includes(method)) {
        requirePermission(method === 'DELETE' ? 'categories.delete' : 'categories.edit')
        const id = Number(route.slice(22))
        if (!Number.isSafeInteger(id) || id < 1) fail('分类编号不正确')
        const body = await bodyOf(req)
        if (!Number.isInteger(body.revision) || body.revision < 1) fail('分类版本不正确，请刷新后重试')
        if (method === 'DELETE') {
          if (!await store.deleteCategory(id, body.revision)) fail('分类不存在或已变化，请刷新后重试', 409)
        } else {
          const name = text(body.name, '分类名称', 40)
          if (name === '全部') fail('“全部”为筛选项名称，请使用其他分类名称')
          const result = await store.renameCategory(id, name, body.revision, categorySettings(body))
          if (result === 'missing') fail('分类不存在', 404)
          if (result === 'conflict') fail('分类已变化，请刷新后重新编辑', 409)
        }
        return json(200, { ok: true })
      }
      if (route === '/api/admin/products' && method === 'GET') {
        const filters = { keyword: text(url.searchParams.get('keyword') || '', '搜索关键词', 100, false), category: text(url.searchParams.get('category') || '', '筛选分类', 40, false), active: url.searchParams.get('active') || 'all', carousel: url.searchParams.get('carousel') || 'all' }
        if (!['all', 'yes', 'no'].includes(filters.carousel)) fail('轮播筛选不正确')
        if (!['all', 'active', 'inactive'].includes(filters.active)) fail('商品状态筛选不正确')
        const result = await store.getProductPage(filters, paginationOf(url))
        return json(200, { ...result, ...(await store.getProductStats()), categories: ['全部', ...(await store.getCategories()).map(item => item.name)], images: [...new Set(seedProducts.map(item => item.image).concat(await store.getImages()))] })
      }
      if (route === '/api/admin/products/bulk' && method === 'POST') {
        const body = await bodyOf(req)
        const actions = { publish: 'products.bulk.publish', unpublish: 'products.bulk.unpublish', 'carousel-set': 'products.bulk.carousel.set', 'carousel-unset': 'products.bulk.carousel.unset', delete: 'products.bulk.delete' }
        if (!Object.hasOwnProperty.call(actions, body.action)) fail('批量操作类型不正确')
        requirePermission(actions[body.action])
        if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) fail('请勾选1至100件商品')
        const items = body.items.map(item => {
          if (!item || !Number.isInteger(item.revision) || item.revision < 1) fail('商品版本不正确，请刷新后重试')
          return { id: text(item.id, '商品编号', 64), revision: item.revision }
        })
        if (new Set(items.map(item => item.id)).size !== items.length) fail('商品不能重复勾选')
        const result = await store.bulkProducts(items, body.action)
        if (result.error) fail(result.error, 409)
        return json(200, { ok: true, ...result })
      }
      if (route === '/api/admin/products' && method === 'POST') {
        requirePermission('products.add'); requirePermission('products.save')
        const product = { id: 'p-' + crypto.randomBytes(6).toString('hex'), ...productInput(await bodyOf(req)), isCarousel: false, revision: 1 }
        if (product.active) requirePermission('products.publish')
        await store.insertProduct(product); return json(201, product)
      }
      const carouselMatch = /^\/api\/admin\/products\/([^/]+)\/carousel$/.exec(route)
      if (/^\/api\/admin\/products\/[^/]+$/.test(route) && method === 'GET') {
        const product = await store.getProduct(route.slice(20))
        if (!product) fail('商品不存在', 404)
        return json(200, product)
      }
      if (carouselMatch && method === 'PUT') {
        const body = await bodyOf(req)
        requirePermission(body.isCarousel ? 'products.carousel.set' : 'products.carousel.unset')
        if (typeof body.isCarousel !== 'boolean' || !Number.isInteger(body.revision) || body.revision < 1) fail('轮播标记或商品版本不正确')
        const result = await store.setCarousel(carouselMatch[1], body.isCarousel, body.revision)
        if (result === 'missing') fail('商品不存在', 404)
        if (result === 'conflict') fail('商品已变化，请刷新后重试', 409)
        if (result === 'full') fail('最多只能标记10个轮播商品，请先取消其他商品的轮播标记', 409)
        return json(200, { ok: true })
      }
      const activeMatch = /^\/api\/admin\/products\/([^/]+)\/active$/.exec(route)
      if (activeMatch && method === 'PUT') {
        const body = await bodyOf(req)
        if (typeof body.active !== 'boolean') fail('上下架状态不正确')
        requirePermission(body.active ? 'products.publish' : 'products.unpublish')
        const product = await store.getProduct(activeMatch[1])
        if (!product) fail('商品不存在', 404)
        if (body.revision !== product.revision || !await store.updateProduct({ ...product, active: body.active }, body.revision)) fail('商品已变化，请刷新后重试', 409)
        return json(200, { ok: true })
      }
      if (/^\/api\/admin\/products\/[^/]+$/.test(route) && method === 'DELETE') {
        requirePermission('products.delete')
        const body = await bodyOf(req)
        if (!Number.isInteger(body.revision) || body.revision < 1) fail('商品版本不正确')
        if (!await store.deleteProduct(route.slice(20), body.revision)) fail('商品不存在或已变化，请刷新后重试', 409)
        return json(200, { ok: true })
      }
      if (route.startsWith('/api/admin/products/') && method === 'PUT') {
        requirePermission('products.edit'); requirePermission('products.save')
        const id = route.slice(20)
        const body = await bodyOf(req)
        const existing = await store.getProduct(id)
        if (!existing) fail('商品不存在', 404)
        if (body.revision !== existing.revision) fail('商品或库存已变化，请刷新后重新编辑', 409)
        if (body.active !== existing.active) requirePermission(body.active ? 'products.publish' : 'products.unpublish')
        const product = { id, ...productInput(body), isCarousel: existing.isCarousel, revision: existing.revision + 1 }
        if (!await store.updateProduct(product, body.revision)) fail('商品或库存已变化，请刷新后重新编辑', 409)
        return json(200, product)
      }
      if (route === '/api/orders' && method === 'POST') {
        const buyer = await miniUser()
        const body = await bodyOf(req)
        const key = text(req.headers['idempotency-key'], '订单请求编号', 100)
        if (!/^[a-zA-Z0-9-]{16,100}$/.test(key)) fail('订单请求编号无效')
        text(body.productId, '商品编号', 64)
        const fingerprint = JSON.stringify([body.productId, body.quantity, body.address, body.remark || '', body.expectedPrice])
        function repeated(existing) {
          if (existing.userId !== buyer.id) fail('订单请求编号已被使用，请重新提交', 409)
          if (existing.fingerprint !== fingerprint) fail('重复请求内容不一致', 409)
          const { requestKey, fingerprint: ignored, ...order } = existing
          return { status: 200, order }
        }
        const existing = await store.getOrderByKey(key)
        if (existing) { const result = repeated(existing); return json(result.status, result.order) }
        let result
        try {
          result = await store.transaction(async transaction => {
            const product = await store.getProduct(body.productId, transaction, true)
            const previous = await store.getOrderByKey(key, transaction)
            if (previous) return repeated(previous)
            if (!product || !product.active) fail('商品已下架或不存在', 404)
            if (body.expectedPrice !== product.price) fail('商品价格已更新，请返回详情页确认后重新购买', 409)
            if (!body.address || typeof body.address !== 'object') fail('请填写收货信息')
            const address = { name: text(body.address.name, '收货人', 30), phone: text(body.address.phone, '手机号', 11), detail: text(body.address.detail, '收货地址', 200) }
            const remark = text(body.remark || '', '订单备注', 100, false)
            let order
            try { order = buildOrder(product, body.quantity, address, remark, Date.now()) } catch (error) { fail(error.message) }
            order.userId = buyer.id; order.buyerOpenid = buyer.openid
            order.status = '待处理'
            order.image = product.image
            order.color = product.color
            await store.changeStock(product.id, -body.quantity, transaction)
            await store.insertOrder({ ...order, requestKey: key, fingerprint }, transaction)
            return { status: 201, order }
          })
        } catch (error) {
          if (error.code !== 'ER_DUP_ENTRY') throw error
          const previous = await store.getOrderByKey(key)
          if (!previous) throw error
          result = repeated(previous)
        }
        return json(result.status, result.order)
      }
      if (route === '/api/admin/orders' && method === 'GET') {
        const filters = { keyword: text(url.searchParams.get('keyword') || '', '搜索关键词', 100, false), status: url.searchParams.get('status') || 'all' }
        if (!['all', 'unfulfilled', 'effective'].includes(filters.status) && !statuses.includes(filters.status)) fail('订单状态筛选不正确')
        const userId = url.searchParams.get('userId')
        if (userId && (!Number.isSafeInteger(Number(userId)) || Number(userId) < 1)) fail('用户编号不正确')
        if (userId) filters.userId = Number(userId)
        const result = await store.getOrderPage(filters, paginationOf(url))
        const users = new Map((await store.getMiniUsers(result.orders.map(order => order.userId))).map(user => [user.id, user]))
        return json(200, { ...result, orders: result.orders.map(({ requestKey, fingerprint, ...order }) => ({ ...order, user: users.get(order.userId) || null })), statuses })
      }
      if (route.startsWith('/api/admin/orders/') && method === 'GET') {
        requirePermission('orders.process')
        const item = await store.getOrder(route.slice(18), store.pool)
        if (!item) fail('订单不存在', 404)
        const { requestKey, fingerprint, ...order } = item
        return json(200, { ...order, user: order.userId ? await store.getMiniUser(order.userId) : null })
      }
      if (route.startsWith('/api/admin/orders/') && method === 'PUT') {
        requirePermission('orders.process')
        const id = route.slice(18)
        const body = await bodyOf(req)
        if (!['已确认', '已发货', '已取消'].includes(body.status)) fail('订单状态不正确')
        requirePermission({ '已确认': 'orders.confirm', '已发货': 'orders.ship', '已取消': 'orders.cancel' }[body.status])
        await store.transaction(async transaction => {
          const order = await store.getOrder(id, transaction, true)
          if (!order) fail('订单不存在', 404)
          const allowed = { '待处理': ['已确认', '已取消'], '已确认': ['已发货', '已取消'], '已发货': [], '已取消': [] }
          if (!allowed[order.status].includes(body.status)) fail('订单状态已变化，请刷新后重试', 409)
          const tracking = body.status === '已发货' ? text(body.tracking, '物流单号', 50) : ''
          await store.updateOrder({ ...order, status: body.status, tracking, updatedAt: Date.now() }, transaction)
          if (body.status === '已取消') await store.changeStock(order.productId, order.quantity, transaction)
        })
        return json(200, { ok: true })
      }
      if (!['GET', 'HEAD'].includes(method)) fail('接口不存在', 404)
      let target
      if (route === '/' || route === '/admin' || route === '/admin/') target = path.join(__dirname, 'public', 'index.html')
      else if (['/admin/admin.js', '/admin/style.css'].includes(route)) target = path.join(__dirname, 'public', path.basename(route))
      else if (/^\/assets\/[a-z-]+\.png$/.test(route)) target = path.join(root, route)
      else if (/^\/avatars\/([1-9]\d*)\/([a-f0-9]{32}\.(?:png|jpg))$/.test(route)) { const match = /^\/avatars\/([1-9]\d*)\/([a-f0-9]{32}\.(?:png|jpg))$/.exec(route); target = path.join(avatarDirectory, match[1], match[2]) }
      else if (uploadPattern.test(route)) target = path.join(uploadDirectory, uploadPattern.exec(route)[1])
      else fail('页面不存在', 404)
      if (!fs.existsSync(target)) fail('文件不存在', 404)
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg' }
      res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; form-action 'self'")
      res.writeHead(200, { 'Content-Type': types[path.extname(target)] })
      res.end(method === 'HEAD' ? '' : path.extname(target) === '.html' ? renderBranding(fs.readFileSync(target, 'utf8'), branding) : fs.readFileSync(target))
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY' && req.url.startsWith('/api/admin/accounts')) return json(409, { message: '账号已存在' })
      if (error.code === 'ER_DUP_ENTRY' && req.url.startsWith('/api/admin/categories')) return json(409, { message: '分类名称已存在，请使用其他名称' })
      if (!error.status) console.error(error.message)
      json(error.status || 500, { message: error.status ? error.message : '服务暂时不可用，请重试' })
    }
  }
  const server = options.tls ? https.createServer(options.tls, handler) : http.createServer(handler)
  server.on('close', () => store.close().catch(error => console.error(error.message)))
  return server
}

if (require.main === module) {
  Promise.resolve().then(async () => {
    const config = serverConfig(), branding = brandingConfig()
    await initializeDatabase()
    const server = createServer({ publicUrl: config.publicUrl, branding, tls: config.tls })
    server.on('error', error => { console.error('后台启动失败：' + error.message); process.exitCode = 1 })
    server.listen(config.port, config.host, () => console.log(branding.name + '管理后台（MySQL）' + config.publicUrl + '/'))
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close())
  }).catch(error => { console.error('后台启动失败：' + error.message); process.exitCode = 1 })
}
module.exports = { createServer, serverConfig, brandingConfig, renderBranding }
