const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')
const source = fs.readFileSync(path.join(__dirname, '../public/admin.js'), 'utf8')
const code = source.slice(source.indexOf('let activeRequests ='), source.indexOf('function badge('))
const indicators = [{ hidden: true }, { hidden: true }]
const requests = []
let logins = 0
const context = {
  state: { csrf: 'test' },
  document: { querySelectorAll(selector) { assert.strictEqual(selector, '[data-request-loading]'); return indicators } },
  fetch: (url, options) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject })),
  loginView() { logins++ }
}
vm.createContext(context); vm.runInContext(code, context)
const visible = expected => indicators.forEach(item => assert.strictEqual(!item.hidden, expected))
const response = (ok = true, value = { ok: true }, status = 200) => ({ ok, status, json: async () => value })
async function run() {
  const first = context.api('/api/admin/session'); visible(true)
  requests[0].resolve(response()); await first; visible(false)
  const one = context.api('/api/admin/overview'), two = context.api('/api/admin/products')
  visible(true); requests[1].resolve(response()); await one; visible(true)
  const rejected = assert.rejects(two, /network/)
  requests[2].reject(new Error('network')); await rejected; visible(false)
  const http = context.api('/api/admin/products', { method: 'POST' })
  const badHttp = assert.rejects(http, /保存失败/)
  requests[3].resolve(response(false, { message: '保存失败' }, 500)); await badHttp; visible(false)
  const malformed = context.api('/api/admin/orders')
  const badJson = assert.rejects(malformed, /invalid JSON/)
  requests[4].resolve({ ok: true, json: async () => { throw new Error('invalid JSON') } }); await badJson; visible(false)
  const expired = context.api('/api/admin/logout', { method: 'POST' })
  const unauthorized = assert.rejects(expired, /登录失效/)
  requests[5].resolve(response(false, { message: '登录失效' }, 401)); await unauthorized; assert.strictEqual(logins, 1); visible(false)
  let finishJson
  const slow = context.api('/api/admin/uploads', { method: 'POST', body: 'file', headers: { 'Content-Type': 'image/png' } })
  requests[6].resolve({ ok: true, json: () => new Promise(resolve => { finishJson = resolve }) })
  await new Promise(resolve => setImmediate(resolve)); visible(true)
  assert.strictEqual(requests[6].options.headers['Content-Type'], 'image/png')
  finishJson({ image: '/uploads/test.png' }); await slow; visible(false)
  assert.strictEqual(vm.runInContext('activeRequests', context), 0)
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8')
  assert.strictEqual((html.match(/data-request-loading/g) || []).length, (html.match(/<dialog\b/g) || []).length + 1)
  for (const prefix of ['product', 'order', 'category']) assert(html.includes('id="' + prefix + '-query-spinner"'))
  assert.strictEqual((source.match(/\bfetch\(/g) || []).length, 1)
  console.log('后台加载状态测试通过：统一请求入口、并发计数、网络/接口/解析失败、登录过期、上传及全部弹窗/列表覆盖')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
