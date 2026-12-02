const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const https = require('https')
const { execFileSync } = require('child_process')
const { createServer, serverConfig } = require('../server')
const { hashPassword } = require('../auth')
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shiwu-https-test-'))
const cert = path.join(directory, 'cert.pem'), key = path.join(directory, 'key.pem')
let server
function request(route, method = 'GET', body, origin) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname: '127.0.0.1', port: server.address().port, path: route, method, ca: fs.readFileSync(cert), headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) } }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
    req.end(body && JSON.stringify(body))
  })
}
;(async () => {
  assert.throws(() => serverConfig({ HTTPS_CERT_FILE: cert }), /必须同时填写/)
  assert.throws(() => serverConfig({ HTTPS_KEY_FILE: key }), /必须同时填写/)
  assert.throws(() => serverConfig({ HTTPS_CERT_FILE: cert, HTTPS_KEY_FILE: key }), /证书或私钥/)
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' })
  const env = { HTTPS_CERT_FILE: cert, HTTPS_KEY_FILE: key }
  assert.throws(() => serverConfig({ ...env, BACKEND_URL: 'http://localhost:3100' }), /必须使用 https/)
  fs.writeFileSync(path.join(directory, 'invalid.pem'), 'invalid certificate')
  assert.throws(() => serverConfig({ ...env, HTTPS_CERT_FILE: path.join(directory, 'invalid.pem') }), /证书或私钥/)
  const config = serverConfig(env)
  assert.strictEqual(config.publicUrl, 'https://127.0.0.1:3100')
  const password = await hashPassword('test-password')
  const user = { id: 1, username: 'admin', active: true, is_super: true, auth_version: 1, permissions: [], password_salt: password.salt, password_hash: password.hash }
  const store = { ensureAdmin: async () => {}, getAccountByName: async () => user, getHome: async () => ({ products: [] }), close: async () => {} }
  server = createServer({ tls: config.tls, store })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  assert.strictEqual((await request('/admin/')).status, 200)
  assert.strictEqual((await request('/api/home')).status, 200)
  const image = await request('/assets/cup.png')
  assert.strictEqual(image.status, 200); assert.strictEqual(image.headers['content-type'], 'image/png')
  const origin = 'https://127.0.0.1:' + server.address().port
  const login = await request('/api/admin/login', 'POST', { username: 'admin', password: 'test-password' }, origin)
  assert.strictEqual(login.status, 200)
  assert(login.headers['set-cookie'][0].includes('; Secure'))
  assert.strictEqual((await request('/api/admin/login', 'POST', {}, 'https://other.example.com')).status, 403)
  console.log('HTTPS 测试通过：证书配置校验、可信 TLS 连接、后台和图片访问、安全 Cookie 及来源校验')
})().catch(error => { console.error(error); process.exitCode = 1 }).finally(async () => {
  if (server) await new Promise(resolve => server.close(resolve))
  fs.rmSync(directory, { recursive: true, force: true })
})
