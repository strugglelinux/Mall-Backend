const assert = require('assert')
const fs = require('fs')
const vm = require('vm')
const source = fs.readFileSync(require('path').join(__dirname, '../public/admin.js'), 'utf8')
const storage = new Map(), elements = {}, queried = []
function load(account) {
  const context = {
    orderAddressOpen: new Set(),
    state: { account: null, view: 'overview' }, lists: { users: { version: 0 }, accounts: { version: 0 }, orders: {}, products: {}, categories: {} },
    sessionStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) },
    $: key => elements[key] || (elements[key] = { setAttribute() {}, textContent: '', hidden: false }),
    document: { querySelectorAll: () => [] }, queryList: kind => queried.push(kind)
  }
  vm.createContext(context)
  vm.runInContext(source.slice(source.indexOf('function can('), source.indexOf('async function refresh(')), context)
  context.setAccount({ account, permissionOptions: [] })
  return context
}
const admin = { username: 'admin', isSuper: true, permissions: [] }
let page = load(admin)
page.setView('orders')
page = load(admin)
assert.strictEqual(page.state.view, 'orders', '刷新后恢复上次选中的订单栏目')
assert.strictEqual(elements['#mobile-navigation-label'].textContent, '订单管理')
page.setView('users'); page = load(admin); assert.strictEqual(page.state.view, 'users')
const worker = { username: 'worker', isSuper: false, permissions: ['users.view'] }
page = load(worker); assert.strictEqual(page.state.view, 'overview', '不同账户分别记忆栏目')
page.setView('users'); page = load({ ...worker, permissions: [] }); assert.strictEqual(page.state.view, 'overview', '撤回权限后不能恢复受限栏目')
page.setView('accounts'); assert.strictEqual(page.state.view, 'overview')
storage.set('shiwuAdminView:worker', 'invalid'); page = load(worker); assert.strictEqual(page.state.view, 'overview')
page.sessionStorage.getItem = () => { throw new Error('storage disabled') }
page.sessionStorage.setItem = () => { throw new Error('storage disabled') }
page.setAccount({ account: admin, permissionOptions: [] }); page.setView('products'); assert.strictEqual(page.state.view, 'products')
console.log('导航恢复测试通过：刷新恢复、名称同步、按账户隔离、权限撤回回退、无效栏目与存储不可用')
