const assert = require('assert')
const fs = require('fs')
const os = require('os')
const vm = require('vm')
const path = require('path')
const { createRequire } = require('module')
const filename = path.join(__dirname, '../database.js')
const source = fs.readFileSync(filename, 'utf8')
const localRequire = createRequire(filename)
const dotenv = localRequire('dotenv')
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shiwu-env-test-'))
const envFile = path.join(directory, '.env')
fs.writeFileSync(envFile, '# test config\nMYSQL_HOST=db.example\nMYSQL_PORT=3307\nMYSQL_USER=app\nMYSQL_PASSWORD="test@pass#hash"\nMYSQL_DATABASE=shop\n')
const context = { __dirname: path.dirname(filename), process: { env: {} }, require: name => name === 'dotenv' ? {
  config(options) {
    assert.strictEqual(options.path, path.join(path.dirname(filename), '.env'), '应按后台目录读取.env，不依赖启动目录')
    return dotenv.config({ path: envFile, processEnv: context.process.env, quiet: true })
  }
} : localRequire(name) }
try {
  vm.createContext(context)
  vm.runInContext(source.slice(0, source.indexOf('function readProduct(')), context)
  let config = context.databaseConfig()
  assert.strictEqual(config.host, 'db.example'); assert.strictEqual(config.port, 3307)
  assert.strictEqual(config.user, 'app'); assert.strictEqual(config.database, 'shop')
  assert.strictEqual(config.password, 'test@pass#hash', '带引号密码中的#不能被当作注释')
  context.process.env.MYSQL_HOST = 'override.example'; context.process.env.MYSQL_PASSWORD = ''
  dotenv.config({ path: envFile, processEnv: context.process.env, quiet: true })
  config = context.databaseConfig(); assert.strictEqual(config.host, 'override.example'); assert.strictEqual(config.password, '')
  config = context.databaseConfig({ host: '127.0.0.1', user: 'root', password: '', database: 'shiwu_test' })
  assert.strictEqual(config.host, '127.0.0.1'); assert.strictEqual(config.user, 'root'); assert.strictEqual(config.password, ''); assert.strictEqual(config.database, 'shiwu_test')
  context.process.env = {}
  config = context.databaseConfig(); assert.strictEqual(config.host, '127.0.0.1'); assert.strictEqual(config.user, 'root'); assert.strictEqual(config.password, '')
  console.log('数据库配置测试通过：后台目录.env读取、密码#字符、环境变量优先、显式空密码及测试连接覆盖')
} finally { fs.rmSync(directory, { recursive: true, force: true }) }
