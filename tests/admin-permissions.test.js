const assert = require('assert')
const fs = require('fs')
const vm = require('vm')
const source = fs.readFileSync(require('path').join(__dirname, '../public/admin.js'), 'utf8')
const buttons = ['products.add', 'products.edit', 'products.save', 'orders.process', 'orders.confirm', 'categories.add', 'products.unpublish', 'products.bulk.unpublish', 'products.bulk.publish', 'products.bulk.carousel.set', 'products.bulk.carousel.unset', 'products.bulk.delete', 'users.view'].map(permission => ({ dataset: { permission }, hidden: false }))
const accountNav = { hidden: false }, elements = {}, visits = []
const context = {
  orderAddressOpen: new Set(),
  state: { account: null }, lists: { users: { rows: [], version: 1 }, accounts: { rows: [{ username: 'admin-private' }], version: 1 } },
  $: key => elements[key] || (elements[key] = { textContent: '', innerHTML: 'old account records' }),
  document: { querySelectorAll: key => key === '[data-permission]' ? buttons : [accountNav] },
  setView: view => visits.push(view)
}
vm.createContext(context); vm.runInContext(source.slice(source.indexOf('function can('), source.indexOf('function setView(')), context)
context.setAccount({ account: { username: 'admin', isSuper: true, permissions: [] }, permissionOptions: [] })
assert(context.$('#mobile-navigation').innerHTML.includes('data-view="accounts"')); assert(context.$('#mobile-navigation').innerHTML.includes('data-view="users"'));
assert(buttons.every(button => !button.hidden)); assert.strictEqual(accountNav.hidden, false)
context.setAccount({ account: { username: 'worker', isSuper: false, permissions: ['products.add', 'products.save'] }, permissionOptions: [] })
assert.strictEqual(accountNav.hidden, true)
assert(!context.$('#mobile-navigation').innerHTML.includes('data-view="accounts"')); assert(!context.$('#mobile-navigation').innerHTML.includes('data-view="users"'))
assert.strictEqual(context.$('#account-name').textContent, 'worker')
assert.strictEqual(context.lists.accounts.rows.length, 0); assert.strictEqual(context.$('#account-rows').innerHTML, '')
assert.strictEqual(visits.pop(), 'overview', '切换账户后不能停留在旧管理员的账户列表')
assert.deepStrictEqual(buttons.filter(button => !button.hidden).map(button => button.dataset.permission), ['products.add', 'products.save'])
assert.strictEqual(context.can('products.unpublish'), false)
context.setAccount({ account: { username: 'single', isSuper: false, permissions: ['products.unpublish'] }, permissionOptions: [] })
assert.deepStrictEqual(buttons.filter(button => !button.hidden).map(button => button.dataset.permission), ['products.unpublish'])
context.setAccount({ account: { username: 'batch', isSuper: false, permissions: ['products.bulk.unpublish'] }, permissionOptions: [] })
assert.deepStrictEqual(buttons.filter(button => !button.hidden).map(button => button.dataset.permission), ['products.bulk.unpublish'])
assert.strictEqual(context.can('products.unpublish'), false)
context.setAccount({ account: { username: 'users', isSuper: false, permissions: ['users.view'] }, permissionOptions: [] })
assert.deepStrictEqual(buttons.filter(button => !button.hidden).map(button => button.dataset.permission), ['users.view'])
console.log('前端权限测试通过：管理员全部操作、普通账户按权限显示按钮、账户管理入口隐藏及切换账户清理旧记录')
