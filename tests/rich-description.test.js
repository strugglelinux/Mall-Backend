const assert = require('assert')
const { cleanDescription } = require('../rich-description')
const image = '/uploads/' + 'a'.repeat(32) + '.png'
const exists = src => src === image || src === '/assets/cup.png'
assert.strictEqual(cleanDescription('旧文字\n第二行，5 < 10 & 20 > 10', exists), '旧文字\n第二行，5 < 10 & 20 > 10')
const clean = cleanDescription('<h2>标题</h2><p style="text-align:center;position:fixed" onclick="alert(1)"><b>加粗</b><em>斜体</em><u>下划线</u></p><ul><li>说明</li></ul><img src="' + image + '" onerror="alert(1)"><script>alert(1)</script><iframe src="https://evil.test"></iframe>', exists)
assert(clean.includes('<h2>标题</h2>')); assert(clean.includes('text-align:center')); assert(clean.includes('<ul><li>说明</li></ul>'))
assert(clean.includes('max-width:100%')); assert(clean.includes('height:auto'))
for (const bad of ['onclick', 'onerror', '<script', '<iframe', 'position:fixed', 'alert(']) assert(!clean.includes(bad))
for (const src of ['javascript:alert(1)', '//evil.test/a.png', 'https://evil.test/a.png', 'data:image/svg+xml;base64,abc', '/uploads/missing.png', '/assets/../../.env']) assert.throws(() => cleanDescription('<p>文字</p><img src="' + src + '">', exists), /图片不存在/)
for (const value of ['', '<p><br></p>', '<script>bad</script>', '<p>&nbsp;</p>', '字'.repeat(20001), null]) assert.throws(() => cleanDescription(value, exists))
assert(cleanDescription('<img src="' + image + '">', exists).includes(image))
assert.strictEqual(cleanDescription(clean, exists), clean, '重复编辑保存不改变安全格式')
console.log('富文本过滤测试通过：纯文字兼容、格式和图片保留、响应式图片、脚本属性过滤、危险图片拒绝、空内容与长度限制')
