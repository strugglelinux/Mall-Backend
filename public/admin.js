const $ = selector => document.querySelector(selector)
const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
const money = value => '¥' + (value / 100).toFixed(2)
const date = value => new Date(value).toLocaleString('zh-CN', { hour12: false })
const state = { csrf: '', categories: [], images: [], view: 'overview', overview: null, editing: null, busy: false, uploading: false, categoryRecords: [], editingCategory: null, deletingCategory: null, carouselCount: 0, account: null, permissionOptions: [], editingAccount: null, deletingProduct: null, orderUserId: '' }
let toastTimer
function createListState() { return { page: 1, pageSize: 20, total: 0, totalPages: 1, rows: [], loading: false, error: '', version: 0, timer: null } }
const lists = { products: createListState(), orders: createListState(), categories: createListState(), accounts: createListState(), users: createListState() }
const productSelection = new Map()
const orderAddressOpen = new Set()
let productBulkBusy = false, pendingProductBulk = null
const prefixes = { products: 'product', orders: 'order', categories: 'category', accounts: 'account', users: 'user' }
function toast(message) { $('#toast').textContent = message; $('#toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true }, 3500) }
function loginView() { $('#workspace').hidden = true; $('#login-view').hidden = false; state.csrf = ''; document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close()) }
let activeRequests = 0
function updateRequestLoading() {
  document.querySelectorAll('[data-request-loading]').forEach(element => { element.hidden = activeRequests === 0 })
}
async function api(url, options = {}) {
  activeRequests++; updateRequestLoading()
  try {
    const res = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': state.csrf, ...options.headers } })
    const data = await res.json()
    if (!res.ok) { if (res.status === 401) loginView(); throw new Error(data.message || '请求失败') }
    return data
  } finally { activeRequests--; updateRequestLoading() }
}
function badge(status) {
  const cls = ['待处理', '已确认'].includes(status) ? 'pending' : status === '已发货' ? 'shipped' : ['已取消', '已下架', '已停用'].includes(status) ? 'inactive' : ''
  return '<span class="status ' + cls + '">' + esc(status) + '</span>'
}
function productCell(product) { return '<div class="table-product"><img src="' + esc(product.image) + '" alt=""><div><strong>' + esc(product.name) + '</strong><small>' + esc(product.subtitle || product.color) + '</small></div></div>' }
function can(permission) { return Boolean(state.account && (state.account.isSuper || state.account.permissions.includes(permission))) }
function applyPermissions() {
  document.querySelectorAll('[data-permission]').forEach(element => { element.hidden = !can(element.dataset.permission) })
  document.querySelectorAll('[data-super]').forEach(element => { element.hidden = !state.account || !state.account.isSuper })
  const menu = [['overview', '经营概览'], ['products', '商品管理'], ['categories', '商品分类'], ['orders', '订单管理'], ['users', '小程序用户'], ['accounts', '账户管理']]
  $('#mobile-navigation').innerHTML = menu.filter(([view]) => (view !== 'users' || can('users.view')) && (view !== 'accounts' || (state.account && state.account.isSuper))).map(([view, label]) => '<button type="button" class="mobile-navigation-option" data-view="' + view + '" aria-current="' + (view === state.view ? 'page' : 'false') + '"><span>' + label + '</span><span class="navigation-check" aria-hidden="true">✓</span></button>').join('')
}
function setAccount(result) {
  state.account = result.account; state.permissionOptions = result.permissionOptions
  $('#account-name').textContent = state.account.username
  if (!state.account.isSuper) { lists.accounts.rows = []; lists.accounts.version++; $('#account-rows').innerHTML = '' }
  if (!can('users.view')) { lists.users.rows = []; lists.users.version++; $('#user-rows').innerHTML = '' }
  state.orderUserId = ''; $('#order-user-filter').hidden = true; orderAddressOpen.clear()
  let view = 'overview'
  try { view = sessionStorage.getItem('shiwuAdminView:' + state.account.username) || 'overview' } catch (_) {}
  if (!['overview', 'products', 'categories', 'orders', 'users', 'accounts'].includes(view) || (view === 'accounts' && !state.account.isSuper) || (view === 'users' && !can('users.view'))) view = 'overview'
  applyPermissions(); setView(view)
}
function setMobileNavigationOpen(open) {
  $('#mobile-navigation').hidden = !open
  $('#mobile-navigation-trigger').setAttribute('aria-expanded', String(open))
}
function setView(view) {
  const names = { overview: ['经营概览', 'STORE OVERVIEW', '从一件好物到一份订单，掌握店铺的每一步。'], products: ['商品管理', 'PRODUCT CATALOG', '打理每一件好物，让喜欢被更多人看见。'], categories: ['商品分类', 'PRODUCT CATEGORIES', '整理好物的归属，让每一类喜欢都有位置。'], orders: ['订单管理', 'ORDER WORKSPACE', '查看收货信息，妥善处理每一份订单。'], accounts: ['账户管理', 'ACCOUNT MANAGEMENT', '管理后台账户、操作权限和登录密码。'], users: ['小程序用户', 'MINI PROGRAM USERS', '查看真实微信登录的用户及其订单。'] }
  if (!names[view] || (view === 'accounts' && !state.account.isSuper) || (view === 'users' && !can('users.view'))) return
  state.view = view
  try { sessionStorage.setItem('shiwuAdminView:' + state.account.username, view) } catch (_) {}
  $('#mobile-navigation-label').textContent = names[view][0]
  setMobileNavigationOpen(false)
  document.querySelectorAll('.mobile-navigation-option').forEach(item => item.setAttribute('aria-current', item.dataset.view === view ? 'page' : 'false'))
  for (const name of Object.keys(names)) $('#' + name + '-panel').hidden = name !== view
  document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.view === view))
  $('#page-title').textContent = $('#breadcrumb').textContent = names[view][0]
  $('#page-eyebrow').textContent = names[view][1]; $('#page-description').textContent = names[view][2]
  if (lists[view]) queryList(view)
}
async function refresh() {
  for (const list of Object.values(lists)) { clearTimeout(list.timer); list.version++ }
  const [overview, options] = await Promise.all([api('/api/admin/overview'), api('/api/admin/options')])
  state.overview = overview; state.categories = options.categories; state.images = options.images
  const selected = $('#category-filter').value
  $('#category-filter').innerHTML = '<option value="">全部分类</option>' + state.categories.slice(1).map(item => '<option>' + esc(item) + '</option>').join('')
  if (state.categories.includes(selected)) $('#category-filter').value = selected
  renderOverview(); await Promise.all(Object.keys(lists).filter(kind => (kind !== 'accounts' || state.account.isSuper) && (kind !== 'users' || can('users.view'))).map(kind => queryList(kind)))
}
function renderOverview() {
  const overview = state.overview, stats = overview.stats
  const values = [
    ['在售商品', stats.activeProducts, '全部商品 ' + stats.totalProducts + ' 件', 'products'],
    ['累计订单', stats.totalOrders, '含已取消订单', 'orders'],
    ['待处理 / 待发货', stats.pendingOrders + stats.confirmedOrders, '待处理 ' + stats.pendingOrders + ' 单', 'unfulfilled'],
    ['有效订单金额', money(stats.effectiveAmount), '不含已取消订单', 'effective']
  ]
  $('#stats').innerHTML = values.map(([label, value, hint, link]) => '<article class="stat"><p class="stat-label">' + label + '</p>' + (link ? '<button class="stat-value stat-link" data-stat="' + link + '" aria-label="查看' + label + '列表，共' + value + '">' + value + '</button>' : '<p class="stat-value">' + value + '</p>') + '<small>' + hint + '</small></article>').join('')
  $('#recent-orders').innerHTML = overview.recentOrders.map(item => '<div class="recent-row"><div><p>' + esc(item.productName) + '</p><small>' + esc(item.address.name) + ' · ' + date(item.createdAt) + '</small></div><strong>' + money(item.total) + '</strong>' + badge(item.status) + '<button class="text-button" data-permission="orders.process" data-order="' + esc(item.id) + '">查看</button></div>').join('') || '<div class="empty">还没有订单<br>去小程序挑一件好物，提交第一笔订单。</div>'
  $('#low-stock').innerHTML = overview.lowStock.map(item => '<div class="stock-row"><img src="' + esc(item.image) + '" alt=""><div>' + esc(item.name) + '<p class="muted">' + esc(item.category) + '</p></div><span class="stock-number">' + item.stock + ' 件</span><button class="text-button" data-permission="products.edit" data-edit="' + esc(item.id) + '">补货</button></div>').join('') || '<div class="empty">在售商品库存充足</div>'
  $('#featured').innerHTML = overview.featured.map(item => '<article class="featured-card"><img src="' + esc(item.image) + '" alt="' + esc(item.name) + '"><h3>' + esc(item.name) + '</h3><p>' + esc(item.category) + ' · 库存 ' + item.stock + '</p><strong>' + money(item.price) + '</strong></article>').join('') || '<div class="empty">暂无首页轮播商品<br>请在商品管理中将商品设为轮播并上架。</div>'
  applyPermissions()
}
function showStatList(stat) {
  const kind = stat === 'products' ? 'products' : 'orders'
  $('#' + prefixes[kind] + '-search').value = ''
  lists[kind].page = 1
  if (kind === 'products') { $('#category-filter').value = ''; $('#active-filter').value = 'active'; $('#carousel-filter input[value="all"]').checked = true }
  else { state.orderUserId = ''; $('#order-user-filter').hidden = true; $('#order-filter').value = ['unfulfilled', 'effective'].includes(stat) ? stat : 'all' }
  setView(kind)
}
function renderPager(kind) {
  const list = lists[kind], prefix = prefixes[kind]
  $('#' + prefix + '-pagination').innerHTML = '<div class="page-buttons"><button class="outline" data-list-page="' + kind + '" data-direction="-1" ' + (list.loading || list.page <= 1 ? 'disabled' : '') + '>上一页</button><span>第 ' + list.page + ' / ' + list.totalPages + ' 页 · 共 ' + list.total + ' 条</span><button class="outline" data-list-page="' + kind + '" data-direction="1" ' + (list.loading || list.page >= list.totalPages ? 'disabled' : '') + '>下一页</button></div><label class="page-size">每页条数<select data-list-size="' + kind + '" aria-label="' + ({ products: '商品', orders: '订单', categories: '分类', accounts: '账户', users: '用户' }[kind]) + '每页条数">' + [10, 20, 30, 50, 100].map(size => '<option value="' + size + '" ' + (list.pageSize === size ? 'selected' : '') + '>' + size + ' 条</option>').join('') + '</select></label>'
}
function renderListStatus(kind) {
  const list = lists[kind], prefix = prefixes[kind], pending = list.loading || list.error
  $('#' + prefix + '-query-state').hidden = !pending
  $('#' + prefix + '-query-spinner').hidden = !list.loading
  $('#' + prefix + '-query-message').textContent = list.loading ? '正在查询…' : list.error ? '查询失败：' + list.error : ''
  $('#retry-' + kind).hidden = !list.error || list.loading
  $('#' + prefix + '-empty').hidden = Boolean(pending) || list.rows.length > 0
  $('#' + prefix + '-count').textContent = list.loading ? '正在查询…' : list.error ? '查询失败，请重试' : '本页 ' + list.rows.length + ' 条 · 符合条件共 ' + list.total + ' 条' + (kind === 'products' ? ' · 轮播已标记 ' + state.carouselCount + ' / 10' : '')
  renderPager(kind); applyPermissions()
}
function renderList(kind) { ({ products: renderProducts, orders: renderOrders, categories: renderCategories, accounts: renderAccounts, users: renderUsers })[kind]() }
async function queryList(kind) {
  const list = lists[kind], prefix = prefixes[kind]
  clearTimeout(list.timer); list.timer = null
  if (kind === 'products') productSelection.clear()
  const version = ++list.version
  const parameters = new URLSearchParams({ keyword: $('#' + prefix + '-search').value.trim(), page: list.page, pageSize: list.pageSize })
  if (kind === 'products') { parameters.set('category', $('#category-filter').value); parameters.set('active', $('#active-filter').value); parameters.set('carousel', $('#carousel-filter input:checked').value) }
  if (kind === 'orders') { parameters.set('status', $('#order-filter').value); if (state.orderUserId) parameters.set('userId', state.orderUserId) }
  list.loading = true; list.error = ''; renderList(kind)
  try {
    const result = await api('/api/admin/' + kind + '?' + parameters)
    if (version !== list.version) return
    list.rows = result[kind]; Object.assign(list, result.pagination)
    if (kind === 'products') state.carouselCount = result.carouselCount
    if (kind === 'categories') state.categoryRecords = list.rows
  } catch (error) { if (version === list.version) list.error = error.message }
  finally { if (version === list.version) { list.loading = false; renderList(kind) } }
}
function scheduleListQuery(kind, delay = 0) {
  const list = lists[kind]; clearTimeout(list.timer); list.version++; list.page = 1
  if (kind === 'products') productSelection.clear()
  list.loading = true; list.error = ''; renderList(kind)
  if (delay) list.timer = setTimeout(() => queryList(kind), delay)
  else queryList(kind)
}
function findProduct(id) { return lists.products.rows.find(item => item.id === id) || state.overview.lowStock.concat(state.overview.featured).find(item => item.id === id) }
function renderProducts() {
  const list = lists.products
  const products = list.loading || list.error ? [] : list.rows
  $('#product-rows').innerHTML = products.map(item => '<tr><td data-label="商品"><div class="product-selection"><label class="product-pick"><input type="checkbox" data-select-product="' + esc(item.id) + '" aria-label="选择商品 ' + esc(item.name) + '" ' + (productSelection.has(item.id) ? 'checked' : '') + '></label>' + productCell(item) + '</div></td><td data-label="分类">' + esc(item.category) + '</td><td data-label="售价">' + money(item.price) + '</td><td data-label="库存">' + item.stock + '</td><td data-label="状态">' + badge(item.active ? '在售' : '已下架') + (item.isCarousel ? ' <span class="small-tag">轮播</span>' : '') + '</td><td data-label="操作"><button class="text-button" data-product-preview="' + esc(item.id) + '">预览</button><button class="text-button" data-permission="products.edit" data-edit="' + esc(item.id) + '">编辑</button><button class="text-button" data-permission="' + (item.active ? 'products.unpublish' : 'products.publish') + '" data-toggle="' + esc(item.id) + '">' + (item.active ? '下架' : '上架') + '</button><button class="text-button" data-permission="' + (item.isCarousel ? 'products.carousel.unset' : 'products.carousel.set') + '" data-carousel="' + esc(item.id) + '">' + (item.isCarousel ? '取消轮播' : '设为轮播') + '</button><button class="text-button" data-permission="products.delete" data-product-delete="' + esc(item.id) + '">删除</button></td></tr>').join('')
  renderListStatus('products'); renderProductBulk()
}
function renderProductBulk() {
  const list = lists.products, unavailable = productBulkBusy || list.loading || Boolean(list.error)
  $('#product-bulk').hidden = !['products.bulk.publish', 'products.bulk.unpublish', 'products.bulk.carousel.set', 'products.bulk.carousel.unset', 'products.bulk.delete'].some(can)
  $('#product-selected-count').textContent = '已选 ' + productSelection.size + ' 件'
  const all = $('#product-select-all')
  all.checked = Boolean(list.rows.length) && productSelection.size === list.rows.length
  all.indeterminate = productSelection.size > 0 && productSelection.size < list.rows.length
  all.disabled = unavailable || !list.rows.length
  document.querySelectorAll('[data-product-bulk]').forEach(button => { button.disabled = unavailable || !productSelection.size })
  document.querySelectorAll('[data-select-product]').forEach(input => { input.disabled = unavailable || $('#product-bulk').hidden; input.checked = productSelection.has(input.dataset.selectProduct) })
  document.querySelectorAll('#products-panel .filters input, #products-panel .filters select, #products-panel [data-list-page], #products-panel [data-list-size], #products-panel [data-edit], #products-panel [data-toggle], #products-panel [data-carousel], #products-panel [data-product-delete], #add-product').forEach(element => { if (productBulkBusy) element.disabled = true })
}
function selectProduct(id, checked) {
  if (productBulkBusy || lists.products.loading || lists.products.error) return
  const item = lists.products.rows.find(item => item.id === id)
  if (!item) return
  if (checked) productSelection.set(id, { id, revision: item.revision })
  else productSelection.delete(id)
  renderProductBulk()
}
function orderRecipientCell(address, id) {
  const fields = [['收货人', address.name], ['手机号', address.phone], ['地址', address.detail]].map(([label, value]) => '<div class="recipient-field"><span>' + label + '</span><div>' + esc(value || '未填写') + '</div></div>').join('')
  return '<details class="recipient-details" data-order-address="' + esc(id) + '"' + (orderAddressOpen.has(id) ? ' open' : '') + '><summary><span class="recipient-summary-title">收货信息</span><span class="recipient-summary-name">' + esc(address.name || '未填写') + '</span><span class="recipient-expand">展开</span><span class="recipient-collapse">收起</span><span class="recipient-chevron" aria-hidden="true"></span></summary><div class="recipient-content">' + fields + '</div></details>'
}
function renderOrders() {
  const list = lists.orders, orders = list.loading || list.error ? [] : list.rows
  $('#order-rows').innerHTML = orders.map(item => '<tr><td data-label="订单 / 下单时间" class="order-cell"><strong>' + esc(item.id) + '</strong><small>' + date(item.createdAt) + '</small></td><td data-label="商品">' + productCell({ name: item.productName, image: item.image, subtitle: item.color + ' × ' + item.quantity }) + '</td><td data-label="收货信息" class="order-recipient">' + orderRecipientCell(item.address, item.id) + '</td><td data-label="订单金额">' + money(item.total) + '</td><td data-label="状态">' + badge(item.status) + '</td><td data-label="操作"><button class="text-button" data-permission="orders.process" data-order="' + esc(item.id) + '">查看 / 处理</button></td></tr>').join('')
  renderListStatus('orders')
}
function renderCategories() {
  const list = lists.categories, categories = list.loading || list.error ? [] : list.rows
  $('#category-rows').innerHTML = categories.map(item => '<tr><td data-label="分类名称">' + esc(item.name) + '</td><td data-label="关联商品（含下架）">' + item.productCount + ' 件</td><td data-label="首页显示">' + (item.showOnHome ? '显示' : '隐藏') + '</td><td data-label="首页排序">' + item.homeSort + '</td><td data-label="操作"><div class="category-actions"><button class="text-button" data-permission="categories.edit" data-category-edit="' + item.id + '">编辑</button><button class="text-button" data-permission="categories.delete" data-category-delete="' + item.id + '">删除</button></div></td></tr>').join('')
  renderListStatus('categories')
}
function renderAccounts() {
  const list = lists.accounts
  $('#account-rows').innerHTML = (list.loading || list.error ? [] : list.rows).map(item => '<tr><td data-label="账号">' + esc(item.username) + (item.isSuper ? ' <span class="small-tag">管理员</span>' : '') + '</td><td data-label="状态">' + badge(item.active ? '启用' : '已停用') + '</td><td data-label="权限">' + (item.isSuper ? '全部权限' : item.permissions.length + ' 项操作权限') + '</td><td data-label="创建时间">' + date(item.createdAt) + '</td><td data-label="操作">' + (item.isSuper ? '<span class="muted">使用顶部修改密码</span>' : '<button class="text-button" data-account-edit="' + item.id + '">权限 / 密码 / 状态</button>') + '</td></tr>').join('')
  renderListStatus('accounts')
}
function orderUserFilterLabel(user, id) {
  user = user || {}
  return '<span class="order-filter-profile">' + (user.avatar ? '<img class="order-filter-avatar" src="' + esc(user.avatar) + '" alt="筛选用户头像">' : '<span class="order-filter-avatar order-filter-placeholder">微</span>') + '<span class="order-filter-copy"><strong>' + esc(user.nickname || '微信用户 #' + id) + ' 的订单</strong><small>用户 #' + esc(id) + '</small></span></span>'
}
function renderUsers() {
  const list = lists.users
  $('#user-rows').innerHTML = (list.loading || list.error ? [] : list.rows).map(item => '<tr><td data-label="头像 / 昵称"><div class="mini-user-profile">' + (item.avatar ? '<img class="mini-user-avatar" src="' + esc(item.avatar) + '" alt="用户头像">' : '<span class="mini-user-avatar">微</span>') + '<div><strong>' + esc(item.nickname || '微信用户 #' + item.id) + '</strong><small>用户 #' + item.id + '</small></div></div></td><td data-label="微信账号标识（OpenID）" class="user-openid">' + esc(item.openid) + '</td><td data-label="首次登录">' + date(item.firstLoginAt) + '</td><td data-label="最近登录">' + date(item.lastLoginAt) + '</td><td data-label="登录次数">' + item.loginCount + '</td><td data-label="订单 / 有效金额">' + item.orderCount + ' 单 · ' + money(item.orderAmount) + '</td><td data-label="操作"><button class="text-button" data-user-orders="' + item.id + '">查看订单</button></td></tr>').join('')
  const selectedUser = list.rows.find(user => String(user.id) === String(state.orderUserId))
  if (!list.loading && !list.error && selectedUser) $('#order-user-label').innerHTML = orderUserFilterLabel(selectedUser, selectedUser.id)
  renderListStatus('users')
}
function refreshVisibleUsers() {
  const list = lists.users
  if (document.hidden || $('#workspace').hidden || state.view !== 'users' || !can('users.view') || list.loading || list.timer) return
  return queryList('users')
}
function editCategory(id) {
  state.editingCategory = state.categoryRecords.find(item => item.id === Number(id)) || null
  $('#category-form').reset(); $('#category-error').textContent = ''
  $('#category-form-title').textContent = state.editingCategory ? '编辑分类' : '添加分类'
  const form = $('#category-form')
  form.elements.showOnHome.checked = state.editingCategory ? state.editingCategory.showOnHome : true
  form.elements.homeSort.value = state.editingCategory ? state.editingCategory.homeSort : 0
  if (state.editingCategory) form.elements.name.value = state.editingCategory.name
  $('#category-dialog').showModal()
}
function deleteCategory(id) {
  const category = state.categoryRecords.find(item => item.id === Number(id))
  if (!category) return
  if (category.productCount) { toast('该分类仍有商品（含已下架商品），请先修改商品分类'); return }
  state.deletingCategory = category
  $('#delete-category-name').textContent = category.name
  $('#delete-category-error').textContent = ''
  $('#delete-category-dialog').showModal()
}
$('#add-category').addEventListener('click', () => editCategory())
$('#category-search').addEventListener('input', () => scheduleListQuery('categories', 250))
$('#category-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.submitter; button.disabled = true; $('#category-error').textContent = ''
  const category = state.editingCategory
  try {
    await api('/api/admin/categories' + (category ? '/' + category.id : ''), { method: category ? 'PUT' : 'POST', body: JSON.stringify({ name: event.target.elements.name.value.trim(), showOnHome: event.target.elements.showOnHome.checked, homeSort: Number(event.target.elements.homeSort.value), revision: category && category.revision }) })
    $('#category-dialog').close(); await refresh(); toast('分类已保存，商品和小程序筛选将同步更新')
  } catch (error) { $('#category-error').textContent = error.message } finally { button.disabled = false }
})
$('#delete-category-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.submitter; button.disabled = true; $('#delete-category-error').textContent = ''
  const category = state.deletingCategory
  try {
    await api('/api/admin/categories/' + category.id, { method: 'DELETE', body: JSON.stringify({ revision: category.revision }) })
    $('#delete-category-dialog').close(); await refresh(); toast('分类已删除')
  } catch (error) { $('#delete-category-error').textContent = error.message } finally { button.disabled = false }
})
let detailSelection = null
function rememberDetailSelection() {
  const selection = window.getSelection()
  if (selection.rangeCount && $('#description-editor').contains(selection.anchorNode)) detailSelection = selection.getRangeAt(0).cloneRange()
}
function restoreDetailSelection() {
  const editor = $('#description-editor'); editor.focus()
  const selection = window.getSelection()
  if (detailSelection && editor.contains(detailSelection.commonAncestorContainer)) {
    selection.removeAllRanges(); selection.addRange(detailSelection)
  } else {
    const range = document.createRange(); range.selectNodeContents(editor); range.collapse(false)
    selection.removeAllRanges(); selection.addRange(range)
  }
}
function syncDescription() { $('#product-form').elements.description.value = $('#description-editor').innerHTML }
async function editProduct(id) {
  if (state.categories.length <= 1) { setView('categories'); toast('请先添加商品分类'); return }
  let product = findProduct(id)
  if (!product && id) { try { product = await api('/api/admin/products/' + encodeURIComponent(id)) } catch (error) { toast(error.message); return } }
  if (!can(product ? 'products.edit' : 'products.add')) { toast('没有此操作权限'); return }
  state.editing = product || null
  const form = $('#product-form'); form.reset(); $('#product-error').textContent = ''; $('#upload-status').textContent = ''; $('#upload-status').className = 'muted'
  $('#product-form-title').textContent = product ? '编辑商品' : '新增商品'
  form.elements.category.innerHTML = state.categories.slice(1).map(item => '<option>' + esc(item) + '</option>').join('')
  form.elements.image.value = product ? product.image : ''
  if (product) {
    for (const [key, value] of Object.entries(product)) if (form.elements[key]) form.elements[key].value = key === 'price' ? (value / 100).toFixed(2) : key === 'notes' ? value.join('\n') : String(value)
  } else { form.elements.tag.value = '新品'; form.elements.stock.value = '20' }
  const description = product ? product.description : ''
  $('#description-editor').innerHTML = /<\/?[a-z][^>]*>/i.test(description) ? description : esc(description).replace(/\n/g, '<br>')
  $('#description-editor').contentEditable = 'true'; detailSelection = null; syncDescription()
  $('#detail-upload-status').textContent = ''
  if (!product && !can('products.publish')) form.elements.active.value = 'false'
  for (const option of form.elements.active.options) option.disabled = option.value !== form.elements.active.value && !can(option.value === 'true' ? 'products.publish' : 'products.unpublish')
  applyPermissions()
  $('#image-preview').hidden = !form.elements.image.value
  if (form.elements.image.value) $('#image-preview').src = form.elements.image.value
  else $('#image-preview').removeAttribute('src')
  $('#product-dialog').showModal()
}
let previewVersion = 0
function productPreviewHtml(product) {
  const image = /^(\/assets\/[a-z-]+\.png|\/uploads\/[a-f0-9]{32}\.(png|jpg))$/.test(product.image || '') ? product.image : ''
  const description = product.description || ''
  const details = /<\/?[a-z][^>]*>/i.test(description) ? description : esc(description).replace(/\n/g, '<br>')
  const specs = [['款式', product.color], ['材质', product.material], ['规格', product.size]]
  return '<article class="product-preview-card">' + (image ? '<img class="product-preview-image" src="' + esc(image) + '" alt="' + esc(product.name) + '">' : '<div class="product-preview-placeholder">待上传商品图片</div>') + '<div class="product-preview-info"><p class="overline">' + esc(product.category || '待选择分类') + '</p><div class="product-preview-title"><h3>' + esc(product.name || '待填写商品名称') + '</h3>' + (product.tag ? '<span class="small-tag">' + esc(product.tag) + '</span>' : '') + '</div><p class="muted">' + esc(product.subtitle) + '</p><div class="product-preview-price"><strong>' + money(Number.isFinite(product.price) ? product.price : 0) + '</strong><span class="muted">库存 ' + esc(product.stock || 0) + ' 件' + (product.shippingLabel ? ' · ' + esc(product.shippingLabel) : '') + '</span></div><dl class="product-preview-specs">' + specs.map(([label, value]) => '<div><dt>' + label + '</dt><dd>' + esc(value || '待填写') + '</dd></div>').join('') + '</dl><h4>商品详情</h4><div class="product-preview-description">' + (details || '<p class="muted">待填写商品详情</p>') + '</div>' + (Array.isArray(product.notes) && product.notes.length ? '<h4>温馨提示</h4><ul>' + product.notes.map(note => '<li>' + esc(note) + '</li>').join('') + '</ul>' : '') + '</div></article>'
}
async function previewProduct(id) {
  if (state.uploading) { toast('图片正在上传，请稍候'); return }
  const version = ++previewVersion, dialog = $('#product-preview-dialog')
  $('#product-preview-content').innerHTML = ''; $('#product-preview-error').textContent = ''
  if (!dialog.open) dialog.showModal()
  try {
    let product
    if (id) product = await api('/api/admin/products/' + encodeURIComponent(id))
    else {
      syncDescription()
      const values = Object.fromEntries(new FormData($('#product-form')))
      product = { ...values, price: Math.round(Number(values.price) * 100), stock: Number(values.stock), notes: values.notes.split('\n').map(item => item.trim()).filter(Boolean) }
      if (!$('#description-editor').textContent.trim() && !$('#description-editor').querySelector('img')) product.description = ''
    }
    const result = await api('/api/admin/product-preview', { method: 'POST', body: JSON.stringify({ description: product.description || '' }) })
    if (version === previewVersion && dialog.open) $('#product-preview-content').innerHTML = productPreviewHtml({ ...product, description: result.description })
  } catch (error) { if (version === previewVersion && dialog.open) $('#product-preview-error').textContent = error.message }
}
function orderUserDetails(order) {
  if (!order.userId) return '<p class="muted">未关联微信用户（历史/测试订单）</p>'
  const user = order.user || {}
  return '<div class="order-user-profile">' + (user.avatar ? '<img class="mini-user-avatar" src="' + esc(user.avatar) + '" alt="下单用户头像">' : '<span class="mini-user-avatar" aria-label="未设置头像">微</span>') + '<div><div class="detail-field"><span>微信昵称</span><strong>' + esc(user.nickname || '未设置昵称') + '</strong></div><div class="detail-field"><span>用户编号</span><div>#' + order.userId + '</div></div></div></div><div class="detail-field"><span>OpenID</span><div class="detail-openid">' + esc(order.buyerOpenid || '未记录') + '</div></div>'
}
function orderAddressDetails(address) {
  return [['收货人', address.name], ['手机号', address.phone], ['地址', address.detail]].map(([label, value]) => '<div class="detail-field"><span>' + label + '</span><div class="detail-field-value">' + esc(value || '未填写') + '</div></div>').join('')
}
async function openOrder(id) {
  let order
  try { order = await api('/api/admin/orders/' + encodeURIComponent(id)) } catch (error) { toast(error.message); return }
  const actions = ({ '待处理': ['已确认', '已取消'], '已确认': ['已发货', '已取消'], '已发货': [], '已取消': [] }[order.status]).filter(status => can({ '已确认': 'orders.confirm', '已发货': 'orders.ship', '已取消': 'orders.cancel' }[status]))
  $('#order-detail').innerHTML = '<div class="detail-block"><span class="muted">订单编号</span>' + esc(order.id) + '<p class="muted">' + date(order.createdAt) + '</p>' + badge(order.status) + '</div><div class="detail-block">' + productCell({ image: order.image, name: order.productName, color: order.color }) + '<p>购买数量：' + order.quantity + ' 件 · 单价 ' + money(order.unitPrice) + '</p><p class="detail-total">' + money(order.total) + '</p></div><div class="detail-block"><h3>下单微信用户</h3>' + orderUserDetails(order) + '</div><div class="detail-block"><h3>收货信息</h3>' + orderAddressDetails(order.address) + '</div><div class="detail-block"><h3>订单备注</h3>' + esc(order.remark || '无备注') + (order.tracking ? '<p class="muted">物流单号：' + esc(order.tracking) + '</p>' : '') + '</div>' + (order.status === '已确认' && can('orders.ship') ? '<label class="tracking-label">物流单号<input id="tracking" maxlength="50" placeholder="请输入物流单号"></label>' : '') + '<p id="order-error" class="error" role="alert"></p><div class="order-actions">' + actions.map(status => '<button class="' + (status === '已取消' ? 'outline' : 'primary') + '" data-order-status="' + status + '" data-id="' + esc(order.id) + '">' + ({ '已确认': '确认订单', '已发货': '标记已发货', '已取消': '取消订单并回补库存' }[status]) + '</button>').join('') + '</div>'
  if (!$('#order-dialog').open) $('#order-dialog').showModal()
}
$('#login-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.submitter; button.disabled = true; $('#login-error').textContent = ''
  try {
    const form = new FormData(event.target)
    const result = await api('/api/admin/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(form)) })
    state.csrf = result.csrf; setAccount(result); event.target.elements.password.value = ''; await refresh(); $('#login-view').hidden = true; $('#workspace').hidden = false
  } catch (error) { $('#login-error').textContent = error.message } finally { button.disabled = false }
})
$('#logout').addEventListener('click', async () => { try { await api('/api/admin/logout', { method: 'POST' }); loginView() } catch (error) { toast(error.message) } })
$('#refresh').addEventListener('click', async event => { event.target.disabled = true; try { await refresh(); toast(Object.values(lists).some(list => list.error) ? '列表查询失败，请重试' : '数据已更新') } catch (error) { toast(error.message) } finally { event.target.disabled = false } })
$('#product-dialog').addEventListener('cancel', event => { if (state.uploading) event.preventDefault() })
$('#image-upload').addEventListener('change', async event => {
  const file = event.target.files[0]
  if (!file) return
  const type = file.type || (/\.png$/i.test(file.name) ? 'image/png' : /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : '')
  const status = $('#upload-status')
  status.className = 'error'
  if (!['image/png', 'image/jpeg'].includes(type)) { status.textContent = '请选择 JPG 或 PNG 图片'; event.target.value = ''; return }
  if (!file.size || file.size > 5 * 1024 * 1024) { status.textContent = '请选择不超过 5MB 的非空图片'; event.target.value = ''; return }
  state.uploading = true; status.className = 'muted'; status.textContent = '正在上传图片…'
  const controls = [...$('#product-form').querySelectorAll('button,input[type="file"]'), $('#product-form').elements.image]
  controls.forEach(control => { control.disabled = true }); $('#description-editor').contentEditable = 'false'
  try {
    const result = await api('/api/admin/uploads', { method: 'POST', body: file, headers: { 'Content-Type': type } })
    if (!state.images.includes(result.image)) state.images.push(result.image)
    $('#product-form').elements.image.value = result.image
    $('#image-preview').src = result.image; $('#image-preview').hidden = false
    status.textContent = '上传成功，保存商品后生效'
  } catch (error) { status.className = 'error'; status.textContent = error.message }
  finally { state.uploading = false; controls.forEach(control => { control.disabled = false }); $('#description-editor').contentEditable = 'true'; event.target.value = '' }
})
for (const event of ['keyup', 'mouseup', 'touchend', 'focus', 'input']) $('#description-editor').addEventListener(event, () => { rememberDetailSelection(); syncDescription() })
$('.detail-editor-toolbar').addEventListener('mousedown', event => { if (event.target.closest('[data-rich-command]')) event.preventDefault() })
$('.detail-editor-toolbar').addEventListener('click', event => {
  const button = event.target.closest('[data-rich-command]')
  if (!button || state.uploading) return
  restoreDetailSelection(); document.execCommand(button.dataset.richCommand, false, button.dataset.richValue || null)
  rememberDetailSelection(); syncDescription()
})
$('#description-editor').addEventListener('paste', event => {
  event.preventDefault(); if (state.uploading) return
  document.execCommand('insertText', false, event.clipboardData.getData('text/plain')); rememberDetailSelection(); syncDescription()
})
$('#description-editor').addEventListener('drop', event => event.preventDefault())
$('#detail-image-upload').addEventListener('click', rememberDetailSelection)
$('#detail-image-upload').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file || state.uploading) return
  const status = $('#detail-upload-status'); status.className = 'error'
  const type = file.type || (/\.png$/i.test(file.name) ? 'image/png' : /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : '')
  if (!['image/png', 'image/jpeg'].includes(type) || !file.size || file.size > 5 * 1024 * 1024) { status.textContent = '请选择不超过5MB的 JPG 或 PNG 图片'; event.target.value = ''; return }
  state.uploading = true; status.className = 'muted'; status.textContent = '正在上传详情图片…'
  const controls = [...$('#product-form').querySelectorAll('button,input[type="file"]')]
  controls.forEach(control => { control.disabled = true }); $('#description-editor').contentEditable = 'false'
  try {
    const result = await api('/api/admin/uploads', { method: 'POST', body: file, headers: { 'Content-Type': type } })
    $('#description-editor').contentEditable = 'true'; restoreDetailSelection()
    document.execCommand('insertHTML', false, '<img src="' + esc(result.image) + '" alt="商品详情图片"><p><br></p>')
    rememberDetailSelection(); syncDescription(); status.textContent = '图片已插入，保存商品后生效'
  } catch (error) { status.className = 'error'; status.textContent = error.message }
  finally { state.uploading = false; controls.forEach(control => { control.disabled = false }); $('#description-editor').contentEditable = 'true'; event.target.value = '' }
})
$('#product-form').addEventListener('submit', async event => {
  event.preventDefault(); if (state.uploading) return; const button = event.submitter; button.disabled = true; $('#product-error').textContent = ''
  syncDescription()
  const values = Object.fromEntries(new FormData(event.target))
  if (!$('#description-editor').textContent.trim() && !$('#description-editor').querySelector('img')) { $('#product-error').textContent = '请填写商品详情或插入图片'; button.disabled = false; return }
  if (values.description.length > 20000) { $('#product-error').textContent = '商品详情最多20000字符（含格式）'; button.disabled = false; return }
  if (!values.image) { $('#product-error').textContent = '请先上传商品图片'; button.disabled = false; return }
  const body = { ...values, price: Math.round(Number(values.price) * 100), stock: Number(values.stock), active: values.active === 'true', notes: values.notes.split('\n').map(item => item.trim()).filter(Boolean), revision: state.editing && state.editing.revision }
  try {
    await api('/api/admin/products' + (state.editing ? '/' + state.editing.id : ''), { method: state.editing ? 'PUT' : 'POST', body: JSON.stringify(body) })
    $('#product-dialog').close(); await refresh(); toast('商品已保存，小程序重新进入页面即可获取最新数据')
  } catch (error) { $('#product-error').textContent = error.message } finally { button.disabled = false }
})
$('#add-product').addEventListener('click', () => editProduct())
$('#product-search').addEventListener('input', () => scheduleListQuery('products', 250))
for (const id of ['category-filter', 'active-filter']) $('#' + id).addEventListener('change', () => scheduleListQuery('products'))
document.querySelectorAll('#carousel-filter input').forEach(input => input.addEventListener('change', () => scheduleListQuery('products')))
$('#order-search').addEventListener('input', () => scheduleListQuery('orders', 250))
$('#order-filter').addEventListener('change', () => scheduleListQuery('orders'))
$('#mobile-navigation-trigger').addEventListener('click', () => setMobileNavigationOpen($('#mobile-navigation').hidden))
document.addEventListener('click', event => { if (!event.target.closest('.mobile-navigation')) setMobileNavigationOpen(false) })
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('#mobile-navigation').hidden) { setMobileNavigationOpen(false); $('#mobile-navigation-trigger').focus() }
})
$('#user-search').addEventListener('input', () => scheduleListQuery('users', 250))
window.addEventListener('focus', refreshVisibleUsers)
document.addEventListener('visibilitychange', refreshVisibleUsers)
$('#clear-order-user').addEventListener('click', () => { state.orderUserId = ''; $('#order-user-filter').hidden = true; scheduleListQuery('orders') })
for (const kind of Object.keys(lists)) $('#retry-' + kind).addEventListener('click', () => queryList(kind))
document.addEventListener('toggle', event => {
  const details = event.target
  if (!details.matches('details[data-order-address]')) return
  if (details.open) orderAddressOpen.add(details.dataset.orderAddress)
  else orderAddressOpen.delete(details.dataset.orderAddress)
}, true)
document.addEventListener('change', event => {
  if (event.target.dataset.selectProduct) selectProduct(event.target.dataset.selectProduct, event.target.checked)
  const kind = event.target.dataset.listSize
  if (lists[kind]) { lists[kind].pageSize = Number(event.target.value); lists[kind].page = 1; queryList(kind) }
})
document.addEventListener('click', async event => {
  const button = event.target.closest('button'); if (!button) return
  if (button.dataset.productBulk) openProductBulk(button.dataset.productBulk)
  if (button.dataset.listPage && lists[button.dataset.listPage]) { const kind = button.dataset.listPage; lists[kind].page += Number(button.dataset.direction); queryList(kind) }
  if (button.dataset.userOrders) { state.orderUserId = button.dataset.userOrders; lists.orders.page = 1; $('#order-search').value = ''; $('#order-filter').value = 'all'; $('#order-user-label').innerHTML = orderUserFilterLabel(lists.users.rows.find(user => String(user.id) === state.orderUserId), state.orderUserId); $('#order-user-filter').hidden = false; setView('orders') }
  if (button.dataset.stat) showStatList(button.dataset.stat)
  if (button.dataset.view) setView(button.dataset.view)
  if (button.dataset.close) $('#' + button.dataset.close).close()
  if (button.dataset.edit) editProduct(button.dataset.edit)
  if (button.hasAttribute('data-product-preview')) previewProduct(button.dataset.productPreview)
  if (button.dataset.order) openOrder(button.dataset.order)
  if (button.dataset.accountEdit) editAccount(Number(button.dataset.accountEdit))
  if (button.dataset.productDelete) deleteProduct(button.dataset.productDelete)
  if (button.dataset.categoryEdit) editCategory(button.dataset.categoryEdit)
  if (button.dataset.categoryDelete) deleteCategory(button.dataset.categoryDelete)
  if (button.dataset.toggle) {
    const product = findProduct(button.dataset.toggle); button.disabled = true
    try { await api('/api/admin/products/' + product.id + '/active', { method: 'PUT', body: JSON.stringify({ revision: product.revision, active: !product.active }) }); await refresh(); toast(product.active ? '商品已下架' : '商品已上架') } catch (error) { toast(error.message); await refresh().catch(() => {}) } finally { button.disabled = false }
  }
  if (button.dataset.carousel) {
    const product = findProduct(button.dataset.carousel); button.disabled = true
    try {
      await api('/api/admin/products/' + product.id + '/carousel', { method: 'PUT', body: JSON.stringify({ isCarousel: !product.isCarousel, revision: product.revision }) })
      await refresh(); toast(product.isCarousel ? '已取消轮播' : '已标记为轮播商品')
    } catch (error) { toast(error.message); await refresh().catch(() => {}) } finally { button.disabled = false }
  }
  if (button.dataset.orderStatus && !state.busy) {
    state.busy = true; button.disabled = true
    try {
      await api('/api/admin/orders/' + button.dataset.id, { method: 'PUT', body: JSON.stringify({ status: button.dataset.orderStatus, tracking: $('#tracking') ? $('#tracking').value : '' }) })
      await refresh(); openOrder(button.dataset.id); toast('订单状态已更新')
    } catch (error) { $('#order-error').textContent = error.message } finally { state.busy = false; button.disabled = false }
  }
})
function editAccount(id) {
  state.editingAccount = lists.accounts.rows.find(item => item.id === id) || null
  const form = $('#account-form'), account = state.editingAccount
  form.reset(); $('#account-error').textContent = ''
  $('#account-form-title').textContent = account ? '编辑账户' : '添加账户'
  form.elements.username.value = account ? account.username : ''; form.elements.username.disabled = Boolean(account)
  form.elements.active.value = account ? String(account.active) : 'true'
  $('#account-password-label').textContent = account ? '重置密码（留空不修改）' : '初始密码'
  form.elements.password.placeholder = account ? '留空保留原密码' : '不填写则使用 shiwu123456'
  $('#permission-fields').innerHTML = ['商品管理', '商品批量操作', '订单管理', '商品分类', '小程序用户'].map(group => '<fieldset><legend>' + group + '</legend>' + state.permissionOptions.filter(item => item.group === group).map(item => '<label><input type="checkbox" name="permissions" value="' + esc(item.key) + '" ' + (account && account.permissions.includes(item.key) ? 'checked' : '') + '>' + esc(item.label) + '</label>').join('') + '</fieldset>').join('')
  $('#account-dialog').showModal()
}
$('#add-account').addEventListener('click', () => editAccount())
$('#account-search').addEventListener('input', () => scheduleListQuery('accounts', 250))
$('#account-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.submitter, form = event.target, account = state.editingAccount
  button.disabled = true; $('#account-error').textContent = ''
  const body = { username: form.elements.username.value, active: form.elements.active.value === 'true', password: form.elements.password.value, permissions: [...form.querySelectorAll('input[name="permissions"]:checked')].map(input => input.value), revision: account && account.revision }
  try {
    await api('/api/admin/accounts' + (account ? '/' + account.id : ''), { method: account ? 'PUT' : 'POST', body: JSON.stringify(body) })
    $('#account-dialog').close(); await queryList('accounts'); toast('账户已保存')
  } catch (error) { $('#account-error').textContent = error.message } finally { button.disabled = false }
})
$('#change-password').addEventListener('click', () => { $('#password-form').reset(); $('#password-error').textContent = ''; $('#password-dialog').showModal() })
$('#password-form').addEventListener('submit', async event => {
  event.preventDefault(); const form = event.target, button = event.submitter
  $('#password-error').textContent = ''
  if (form.elements.password.value !== form.elements.confirmPassword.value) { $('#password-error').textContent = '两次输入的新密码不一致'; return }
  button.disabled = true
  try {
    await api('/api/admin/password', { method: 'PUT', body: JSON.stringify({ currentPassword: form.elements.currentPassword.value, password: form.elements.password.value }) })
    form.reset(); loginView(); toast('密码已修改，请使用新密码登录')
  } catch (error) { $('#password-error').textContent = error.message } finally { button.disabled = false }
})
function deleteProduct(id) {
  state.deletingProduct = findProduct(id)
  if (!state.deletingProduct) return
  $('#delete-product-name').textContent = state.deletingProduct.name; $('#delete-product-error').textContent = ''
  $('#delete-product-dialog').showModal()
}
$('#delete-product-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.submitter, product = state.deletingProduct
  button.disabled = true; $('#delete-product-error').textContent = ''
  try {
    await api('/api/admin/products/' + encodeURIComponent(product.id), { method: 'DELETE', body: JSON.stringify({ revision: product.revision }) })
    $('#delete-product-dialog').close(); await refresh(); toast('商品已删除')
  } catch (error) { $('#delete-product-error').textContent = error.message } finally { button.disabled = false }
})
$('#product-select-all').addEventListener('change', event => {
  if (productBulkBusy || lists.products.loading || lists.products.error) return
  productSelection.clear()
  if (event.target.checked) for (const item of lists.products.rows) productSelection.set(item.id, { id: item.id, revision: item.revision })
  document.querySelectorAll('[data-select-product]').forEach(input => { input.checked = productSelection.has(input.dataset.selectProduct) })
  renderProductBulk()
})
function openProductBulk(action) {
  if (productBulkBusy || lists.products.loading || lists.products.error || !productSelection.size) return
  const names = { publish: '批量上架', unpublish: '批量下架', 'carousel-set': '批量设为轮播', 'carousel-unset': '批量取消轮播', delete: '批量删除' }
  if (!names[action]) return
  pendingProductBulk = { action, items: [...productSelection.values()] }
  $('#product-bulk-title').textContent = names[action]
  $('#product-bulk-summary').textContent = '确认对已选的 ' + pendingProductBulk.items.length + ' 件商品执行“' + names[action] + '”？'
  $('#product-bulk-hint').textContent = action === 'delete' ? '删除后不可恢复；只要其中有商品关联订单，整批都不会删除。' : action === 'carousel-set' ? '轮播最多标记10件（含下架商品）；超过上限时整批不修改。' : '状态相同的商品保持不变；若有商品版本已变化，整批不修改。'
  $('#product-bulk-error').textContent = ''; $('#product-bulk-dialog').showModal()
}
$('#product-bulk-dialog').addEventListener('cancel', event => { if (productBulkBusy) event.preventDefault() })
$('#product-bulk-form').addEventListener('submit', async event => {
  event.preventDefault(); if (productBulkBusy || !pendingProductBulk) return
  productBulkBusy = true; $('#product-bulk-error').textContent = ''; renderProductBulk()
  const buttons = [...$('#product-bulk-dialog').querySelectorAll('button')]
  buttons.forEach(button => { button.disabled = true })
  try {
    const result = await api('/api/admin/products/bulk', { method: 'POST', body: JSON.stringify(pendingProductBulk) })
    $('#product-bulk-dialog').close(); productSelection.clear(); pendingProductBulk = null
    toast('批量操作完成：修改 ' + result.changed + ' 件，状态未变 ' + result.unchanged + ' 件')
    await refresh().catch(error => toast('批量操作已完成，但刷新失败：' + error.message))
  } catch (error) { $('#product-bulk-error').textContent = error.message }
  finally {
    productBulkBusy = false; buttons.forEach(button => { button.disabled = false })
    document.querySelectorAll('#products-panel .filters input, #products-panel .filters select, #products-panel [data-edit], #products-panel [data-toggle], #products-panel [data-carousel], #products-panel [data-product-delete], #add-product').forEach(element => { element.disabled = false })
    renderListStatus('products'); renderProductBulk()
  }
})
;(async () => { try { const session = await api('/api/admin/session'); state.csrf = session.csrf; setAccount(session); await refresh(); $('#workspace').hidden = false } catch (_) { loginView() } })()
