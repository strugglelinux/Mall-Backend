function validateQuantity(quantity, stock) {
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= stock
}
function validateAddress(address) {
  if (!address.name || !address.name.trim()) return '请填写收货人姓名'
  if (!/^1[3-9]\d{9}$/.test((address.phone || '').trim())) return '请填写正确的手机号'
  if (!address.detail || address.detail.trim().length < 5) return '请填写完整的收货地址（至少5个字）'
  return ''
}
function buildOrder(product, quantity, address, remark, now) {
  if (!product || !validateQuantity(quantity, product.stock)) throw new Error('商品或购买数量无效')
  const error = validateAddress(address)
  if (error) throw new Error(error)
  return {
    id: 'SW' + now + Math.random().toString(36).slice(2, 8).toUpperCase(),
    createdAt: now,
    status: '已提交（演示订单）',
    productId: product.id,
    productName: product.name,
    unitPrice: product.price,
    quantity,
    total: product.price * quantity,
    address: { name: address.name.trim(), phone: address.phone.trim(), detail: address.detail.trim() },
    remark: (remark || '').trim()
  }
}
module.exports = { validateQuantity, validateAddress, buildOrder }
