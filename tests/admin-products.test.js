const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const source = fs.readFileSync(path.join(__dirname, '../public/admin.js'), 'utf8')
const helpers = source.slice(source.indexOf('function createListState()'), source.indexOf('function toast('))
const functions = source.slice(source.indexOf('function renderPager('), source.indexOf('function editCategory('))
const elements = {}, requests = [], timers = new Map()
let timerId = 0
const state = { overview: { lowStock: [{ id: 'latest', revision: 1 }], featured: [] }, carouselCount: 0 }
const context = { applyPermissions() {},
  state, URLSearchParams, can: () => true, document: { querySelectorAll: () => [] },
  $: selector => elements[selector] || (elements[selector] = { value: '', innerHTML: '', hidden: true, textContent: '' }),
  api: url => new Promise((resolve, reject) => requests.push({ url, resolve, reject })),
  esc: String, money: String, badge: String, productCell: product => product.name, date: String,
  setTimeout(callback) { timers.set(++timerId, callback); return timerId }, clearTimeout(id) { timers.delete(id) }
}
vm.createContext(context); vm.runInContext(source.slice(source.indexOf('function productCell('), source.indexOf('function can(')) + helpers + functions, context)
const lists = vm.runInContext('lists', context)
const query = (kind = 'products') => context.queryList(kind)
const tick = async () => { await Promise.resolve(); await Promise.resolve() }
const product = name => ({ id: name, name, category: '居家日用', price: 6900, stock: 2, active: false, revision: 2 })
function response(kind, rows, total = 16, page = 1, pageSize = 20) { return { [kind]: rows, carouselCount: 3, pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)), hasMore: page * pageSize < total } } }
async function run() {
  context.$('#carousel-filter input:checked').value = 'yes'; context.$('#active-filter').value = 'inactive'; context.$('#category-filter').value = '居家日用'; context.$('#product-search').value = '旧词'
  const first = query(); context.$('#product-search').value = '新词'; const second = query()
  const params = new URL(requests[1].url, 'http://localhost').searchParams
  assert.strictEqual(params.get('carousel'), 'yes')
  assert.strictEqual(params.get('keyword'), '新词'); assert.strictEqual(params.get('category'), '居家日用'); assert.strictEqual(params.get('active'), 'inactive'); assert.strictEqual(params.get('pageSize'), '20')
  requests[1].resolve(response('products', [product('新结果')])); await second
  requests[0].resolve(response('products', [product('旧结果')])); await first
  assert(elements['#product-rows'].innerHTML.includes('新结果')); assert(!elements['#product-rows'].innerHTML.includes('旧结果'))
  const failed = query(); requests[2].reject(new Error('网络不可用')); await failed
  assert.strictEqual(elements['#retry-products'].hidden, false); assert(elements['#product-query-message'].textContent.includes('网络不可用')); assert.strictEqual(elements['#product-rows'].innerHTML, '')
  const retried = query(); requests[3].resolve(response('products', [])); await retried; assert.strictEqual(lists.products.error, ''); assert.strictEqual(elements['#product-empty'].hidden, false)
  lists.products.page = 3; lists.products.pageSize = 10
  const old = query(); context.$('#product-search').value = '输入一'; context.scheduleListQuery('products', 250); context.$('#product-search').value = '输入二'; context.scheduleListQuery('products', 250)
  assert.strictEqual(timers.size, 1); assert.strictEqual(lists.products.page, 1)
  requests[4].resolve(response('products', [product('过期结果')])); await old; assert.strictEqual(lists.products.loading, true)
  const callback = [...timers.values()][0]; timers.clear(); callback()
  assert.strictEqual(new URL(requests[5].url, 'http://localhost').searchParams.get('page'), '1')
  requests[5].resolve(response('products', [product('latest')], 35, 1, 10)); await tick()
  assert.strictEqual(context.findProduct('latest').revision, 2); assert(elements['#product-pagination'].innerHTML.includes('第 1 / 4 页')); assert(elements['#product-count'].textContent.includes('35'))
  context.$('#active-filter').value = 'active'; context.scheduleListQuery('products'); assert.strictEqual(requests.length, 7)
  requests[6].resolve(response('products', [], 0, 1, 10)); await tick()
  assert(elements['#product-pagination'].innerHTML.includes('第 1 / 1 页'))
  context.$('#order-filter').value = '已确认'; lists.orders.page = 2; lists.orders.pageSize = 30
  const orders = query('orders'); const orderParams = new URL(requests[7].url, 'http://localhost').searchParams
  assert.strictEqual(orderParams.get('status'), '已确认'); assert.strictEqual(orderParams.get('page'), '2'); assert.strictEqual(orderParams.get('pageSize'), '30')
  requests[7].resolve(response('orders', [{ id: 'TEST-IMAGE', userId: 7, buyerOpenid: 'verified-test-openid', user: { nickname: '下单昵称', avatar: '/avatars/7/test.png' }, productName: '订单商品', image: '/assets/tote.png', color: '米色', quantity: 2, address: { name: '测试', phone: '13800000000' }, total: 17800, status: '已确认', createdAt: 1700000000000 }], 60, 2, 30)); await orders; assert(elements['#order-rows'].innerHTML.includes('src="/assets/tote.png"')); assert(elements['#order-rows'].innerHTML.includes('米色 × 2')); assert(!elements['#order-rows'].innerHTML.includes('verified-test-openid')); assert(!elements['#order-rows'].innerHTML.includes('下单昵称')); assert(!elements['#order-rows'].innerHTML.includes('src="/avatars/7/test.png"')); assert(elements['#order-rows'].innerHTML.includes('手机号'));  assert(elements['#order-pagination'].innerHTML.includes('第 2 / 2 页'))
  context.$('#category-search').value = '居家'; const categories = query('categories')
  assert.strictEqual(new URL(requests[8].url, 'http://localhost').searchParams.get('keyword'), '居家')
  requests[8].resolve(response('categories', [{ id: 1, name: '居家', productCount: 2, showOnHome: true, homeSort: 3 }], 1)); await categories
  assert(elements['#category-rows'].innerHTML.includes('显示')); assert(elements['#category-pagination'].innerHTML.includes('共 1 条'))
  lists.products.rows = [product('选择A'), product('选择B')]
  context.selectProduct('选择A', true)
  assert.strictEqual(vm.runInContext('productSelection.size', context), 1)
  assert.strictEqual(context.$('#product-select-all').indeterminate, true)
  context.selectProduct('不存在的商品', true)
  assert.strictEqual(vm.runInContext('productSelection.size', context), 1)
  context.selectProduct('选择B', true)
  assert.strictEqual(context.$('#product-select-all').checked, true)
  context.selectProduct('选择A', false)
  assert.strictEqual(context.$('#product-select-all').checked, false)
  assert.strictEqual(vm.runInContext('productSelection.get("选择B").revision', context), 2)
  vm.runInContext('productBulkBusy = true', context)
  context.selectProduct('选择A', true)
  assert.strictEqual(vm.runInContext('productSelection.size', context), 1)
  vm.runInContext('productBulkBusy = false', context)
  const load = query('products')
  assert.strictEqual(vm.runInContext('productSelection.size', context), 0, '翻页或刷新查询需清空选择')
  requests[requests.length - 1].resolve(response('products', [product('选择C')], 1)); await load
  context.selectProduct('选择C', true); context.scheduleListQuery('products', 250)
  assert.strictEqual(vm.runInContext('productSelection.size', context), 0, '筛选变更必须立即清空选择')
  state.orderUserId = '7'
  const userOrders = query('orders')
  assert.strictEqual(new URL(requests[requests.length - 1].url, 'http://localhost').searchParams.get('userId'), '7')
  requests[requests.length - 1].resolve(response('orders', [], 0)); await userOrders
  context.$('#user-search').value = 'openid'
  const users = query('users')
  assert.strictEqual(new URL(requests[requests.length - 1].url, 'http://localhost').searchParams.get('keyword'), 'openid')
  requests[requests.length - 1].resolve(response('users', [{ id: 7, openid: 'verified-test-openid', nickname: '头像昵称用户', avatar: '/avatars/7/' + 'a'.repeat(32) + '.png', firstLoginAt: 1, lastLoginAt: 2, loginCount: 3, orderCount: 4, orderAmount: 6900 }], 1)); await users
  assert(elements['#user-rows'].innerHTML.includes('verified-test-openid')); assert(elements['#user-rows'].innerHTML.includes('头像昵称用户')); assert(elements['#user-rows'].innerHTML.includes('class="mini-user-avatar" src="/avatars/7/')); assert(elements['#user-rows'].innerHTML.includes('data-user-orders="7"'))
  assert(context.orderRecipientCell({ name: '收货测试', phone: '13800000000', detail: '测试详细地址' }, 'A').includes('<details class="recipient-details" data-order-address="A">'))
  vm.runInContext("orderAddressOpen.add('A')", context)
  assert(context.orderRecipientCell({ name: '收货测试' }, 'A').includes('data-order-address="A" open'))
  assert(!context.orderRecipientCell({ name: '其他收货人' }, 'B').includes(' open'))
  const profileLabel = context.orderUserFilterLabel({ nickname: '实际微信昵称', avatar: '/avatars/7/profile.png' }, 7)
  assert(profileLabel.includes('实际微信昵称 的订单')); assert(profileLabel.includes('/avatars/7/profile.png')); assert(profileLabel.includes('用户 #7'))
  assert(context.orderUserFilterLabel(null, 7).includes('微信用户 #7'))
  state.orderUserId = '7'; context.renderUsers(); assert(elements['#order-user-label'].innerHTML.includes('头像昵称用户'))
  lists.orders.rows = [{ id: 'legacy', productName: '历史商品', color: '', quantity: 1, address: {}, total: 1 }]; context.renderOrders()
  assert(!elements['#order-rows'].innerHTML.includes('未关联微信用户'))
  context.can = permission => permission === 'products.unpublish'
  context.renderProductBulk(); assert.strictEqual(context.$('#product-bulk').hidden, true, '只有单个操作权限时隐藏批量工具栏')
  context.can = permission => permission === 'products.bulk.unpublish'
  context.renderProductBulk(); assert.strictEqual(context.$('#product-bulk').hidden, false, '批量操作授权后显示工具栏')
  // 返回用户列表时重新获取资料，同时保留当前筛选和分页。
  context.can = () => true
  state.view = 'users'; context.document.hidden = false; context.$('#workspace').hidden = false
  lists.users.page = 2; lists.users.pageSize = 10; context.$('#user-search').value = '新昵称'
  const beforeFocus = requests.length
  const refreshedUsers = context.refreshVisibleUsers()
  assert.strictEqual(requests.length, beforeFocus + 1)
  const focusedParams = new URL(requests[requests.length - 1].url, 'http://localhost').searchParams
  assert.strictEqual(focusedParams.get('keyword'), '新昵称'); assert.strictEqual(focusedParams.get('page'), '2')
  context.refreshVisibleUsers(); assert.strictEqual(requests.length, beforeFocus + 1, '进行中的查询不重复提交')
  requests[requests.length - 1].resolve(response('users', [{ id: 7, nickname: '新昵称', avatar: '/avatars/7/new.png', openid: 'verified-test-openid' }], 11, 2, 10)); await refreshedUsers
  assert(elements['#user-rows'].innerHTML.includes('新昵称')); assert(elements['#user-rows'].innerHTML.includes('/avatars/7/new.png'))
  context.document.hidden = true; context.refreshVisibleUsers(); assert.strictEqual(requests.length, beforeFocus + 1)
  context.document.hidden = false; state.view = 'products'; context.refreshVisibleUsers(); assert.strictEqual(requests.length, beforeFocus + 1)
  console.log('后台分页交互测试通过：实时组合筛选、翻页参数、每页条数、页码恢复、搜索防抖、过期响应抑制和错误重试')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
