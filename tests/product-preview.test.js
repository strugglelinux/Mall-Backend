const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const source = fs.readFileSync(path.join(__dirname, '../public/admin.js'), 'utf8')
const form = { values: { name: '未保存商品', subtitle: '当前输入', price: '12.34', stock: '8', notes: '第一条\n第二条', image: '/assets/cup.png', description: '<h2>当前详情</h2>' } }
const editor = { textContent: '当前详情', querySelector: () => null }
const elements = { '#product-form': form, '#description-editor': editor, '#product-preview-content': {}, '#product-preview-error': {}, '#product-preview-dialog': { open: false, showModal() { this.open = true } } }
const calls = []
const context = {
  $: selector => elements[selector], state: { uploading: false }, toast() {}, syncDescription() {},
  FormData: class { constructor(value) { return Object.entries(value.values) } },
  async api(url, options) {
    calls.push({ url, options })
    if (options) return { description: JSON.parse(options.body).description }
    return { ...form.values, name: '已保存商品', price: 9900, stock: 5, notes: [] }
  }
}
vm.createContext(context)
vm.runInContext(source.slice(source.indexOf('const esc ='), source.indexOf('const date =')) + source.slice(source.indexOf('let previewVersion ='), source.indexOf('function orderUserDetails(')), context)
;(async () => {
  await context.previewProduct('')
  assert(elements['#product-preview-dialog'].open)
  let html = elements['#product-preview-content'].innerHTML
  assert(html.includes('未保存商品')); assert(html.includes('¥12.34')); assert(html.includes('<h2>当前详情</h2>')); assert(html.includes('第一条'))
  assert.strictEqual(calls.length, 1); assert.strictEqual(calls[0].url, '/api/admin/product-preview')
  assert.strictEqual(form.values.name, '未保存商品')
  await context.previewProduct('cup')
  html = elements['#product-preview-content'].innerHTML
  assert(html.includes('已保存商品')); assert(html.includes('¥99.00'))
  assert.strictEqual(calls[1].url, '/api/admin/products/cup')
  html = context.productPreviewHtml({ name: '<script>bad()</script>', subtitle: '<img onerror="bad()">', image: 'javascript:bad()', notes: ['<b>文字</b>'] })
  assert(!html.includes('<script>')); assert(!html.includes('src="javascript:')); assert(html.includes('&lt;script&gt;')); assert(html.includes('&lt;b&gt;文字&lt;/b&gt;'))
  console.log('商品预览测试通过：未保存表单、元转分、列表数据加载、富文本展示、文本转义及不触发商品保存')
})().catch(error => { console.error(error); process.exitCode = 1 })
