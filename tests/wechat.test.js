const assert = require('assert')
const fs = require('fs')
const vm = require('vm')
const path = require('path')
const { EventEmitter } = require('events')
const source = fs.readFileSync(path.join(__dirname, '../wechat.js'), 'utf8')
let reply, status = 200, lastUrl, calls = 0
const https = { get(url, callback) {
  calls++; lastUrl = url
  const req = new EventEmitter(); req.setTimeout = () => {}; req.destroy = error => req.emit('error', error)
  Promise.resolve().then(() => { const res = new EventEmitter(); res.statusCode = status; callback(res); res.emit('data', reply); res.emit('end') })
  return req
} }
const context = { require: name => { assert.strictEqual(name, 'https'); return https }, module: { exports: {} }, process: { env: {} }, URL, URLSearchParams }
vm.runInNewContext(source, context)
const exchange = context.module.exports.exchangeWechatCode
;(async () => {
  await assert.rejects(exchange('code'), error => error.status === 503); assert.strictEqual(calls, 0)
  context.process.env = { WECHAT_APPID: 'wx-test-app', WECHAT_APPSECRET: 'not-a-real-secret' }
  reply = JSON.stringify({ openid: 'verified-openid', session_key: 'never-return-this' })
  const user = await exchange('login-code')
  assert.strictEqual(user.openid, 'verified-openid'); assert(!Object.hasOwnProperty.call(user, 'session_key'))
  assert.strictEqual(lastUrl.origin, 'https://api.weixin.qq.com'); assert.strictEqual(lastUrl.pathname, '/sns/jscode2session'); assert.strictEqual(lastUrl.searchParams.get('js_code'), 'login-code'); assert.strictEqual(lastUrl.searchParams.get('grant_type'), 'authorization_code')
  reply = JSON.stringify({ errcode: 40029, errmsg: 'invalid code' }); await assert.rejects(exchange('invalid'), error => error.status === 401)
  reply = 'bad JSON'; await assert.rejects(exchange('invalid'), error => error.status === 502)
  reply = JSON.stringify({ openid: '<forged>' }); await assert.rejects(exchange('invalid'), error => error.status === 502)
  status = 500; reply = '{}'; await assert.rejects(exchange('invalid'), error => error.status === 502)
  console.log('微信接口封装测试通过：缺少密钥拒绝、官方HTTPS地址、OpenID校验、会话密钥不返回及无效凭证/异常响应处理')
})().catch(error => { console.error(error); process.exitCode = 1 })
