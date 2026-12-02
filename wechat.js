const https = require('https')
function exchangeWechatCode(code) {
  if (!process.env.WECHAT_APPID || !process.env.WECHAT_APPSECRET) return Promise.reject(Object.assign(new Error('微信登录暂未开通，请联系店铺管理员'), { status: 503 }))
  const url = new URL('https://api.weixin.qq.com/sns/jscode2session')
  url.search = new URLSearchParams({ appid: process.env.WECHAT_APPID, secret: process.env.WECHAT_APPSECRET, js_code: code, grant_type: 'authorization_code' }).toString()
  return new Promise((resolve, reject) => {
    const fail = (message, status = 502) => reject(Object.assign(new Error(message), { status }))
    const req = https.get(url, res => {
      let body = ''
      res.on('data', chunk => { body += chunk; if (body.length > 32768) req.destroy(new Error('响应过大')) })
      res.on('error', () => fail('微信登录服务暂不可用，请重试'))
      res.on('end', () => {
        let data
        try { data = JSON.parse(body) } catch (_) { return fail('微信登录响应异常，请重试') }
        if (res.statusCode !== 200) return fail('微信登录服务暂不可用，请重试')
        if (data.errcode) return fail(data.errcode === 40029 || data.errcode === 40163 ? '微信登录凭证已失效，请重试' : '微信登录验证失败，请检查小程序配置或稍后重试', data.errcode === 40029 || data.errcode === 40163 ? 401 : 502)
        if (typeof data.openid !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(data.openid)) return fail('微信登录未返回有效用户标识')
        resolve({ openid: data.openid })
      })
    })
    req.setTimeout(5000, () => req.destroy(new Error('超时')))
    req.on('error', () => fail('微信登录服务暂不可用，请重试'))
  })
}
module.exports = { exchangeWechatCode }
