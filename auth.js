const crypto = require('crypto')
const { promisify } = require('util')
const scrypt = promisify(crypto.scrypt)
const permissions = [
  { group: '商品管理', key: 'products.add', label: '添加商品' },
  { group: '商品管理', key: 'products.edit', label: '编辑商品' },
  { group: '商品管理', key: 'products.save', label: '保存商品' },
  { group: '商品管理', key: 'products.delete', label: '删除商品' },
  { group: '商品管理', key: 'products.publish', label: '上架商品' },
  { group: '商品管理', key: 'products.unpublish', label: '下架商品' },
  { group: '商品管理', key: 'products.carousel.set', label: '设置轮播' },
  { group: '商品管理', key: 'products.carousel.unset', label: '取消轮播' },
  { group: '商品批量操作', key: 'products.bulk.publish', label: '批量上架' },
  { group: '商品批量操作', key: 'products.bulk.unpublish', label: '批量下架' },
  { group: '商品批量操作', key: 'products.bulk.carousel.set', label: '批量设置轮播' },
  { group: '商品批量操作', key: 'products.bulk.carousel.unset', label: '批量取消轮播' },
  { group: '商品批量操作', key: 'products.bulk.delete', label: '批量删除' },
  { group: '订单管理', key: 'orders.process', label: '查看 / 处理订单详情' },
  { group: '订单管理', key: 'orders.confirm', label: '确认订单' },
  { group: '订单管理', key: 'orders.ship', label: '订单发货' },
  { group: '订单管理', key: 'orders.cancel', label: '取消订单' },
  { group: '小程序用户', key: 'users.view', label: '查看小程序用户' },
  { group: '商品分类', key: 'categories.add', label: '添加分类' },
  { group: '商品分类', key: 'categories.edit', label: '修改分类' },
  { group: '商品分类', key: 'categories.delete', label: '删除分类' }
]
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  return { salt, hash: (await scrypt(password, salt, 64)).toString('hex') }
}
async function verifyPassword(password, account) {
  const hash = await scrypt(password, account ? account.password_salt : 'shiwu-unknown-account', 64)
  return Boolean(account) && crypto.timingSafeEqual(hash, Buffer.from(account.password_hash, 'hex'))
}
function publicAccount(account) {
  return { id: account.id, username: account.username, active: Boolean(account.active), isSuper: Boolean(account.is_super), permissions: typeof account.permissions === 'string' ? JSON.parse(account.permissions) : account.permissions, revision: account.auth_version, createdAt: Number(account.created_at) }
}
module.exports = { permissions, hashPassword, verifyPassword, publicAccount }
