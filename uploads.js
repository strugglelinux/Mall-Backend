const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { PNG } = require('pngjs')
const jpeg = require('jpeg-js')
const maxBytes = 5 * 1024 * 1024
const uploadPattern = /^\/uploads\/([a-f0-9]{32}\.(?:png|jpg))$/
function uploadError(message, status) { return Object.assign(new Error(message), { status }) }
async function saveUpload(req, directory) {
  const type = (req.headers['content-type'] || '').split(';')[0].trim()
  if (!['image/png', 'image/jpeg'].includes(type)) { req.resume(); throw uploadError('仅支持 JPG 和 PNG 图片', 415) }
  const chunks = []
  let size = 0
  for await (const chunk of req) { size += chunk.length; if (size <= maxBytes) chunks.push(chunk) }
  if (size > maxBytes) throw uploadError('图片不能超过 5MB', 413)
  const buffer = Buffer.concat(chunks)
  try {
    let image
    if (type === 'image/png') {
      if (buffer.length < 33 || !buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('PNG 格式不正确')
      const width = buffer.readUInt32BE(16), height = buffer.readUInt32BE(20)
      if (!width || !height || width > 4096 || height > 4096 || width * height > 12000000) throw new Error('图片分辨率过大')
      image = PNG.sync.read(buffer, { checkCRC: true })
    } else {
      if (buffer.length < 4 || buffer[0] !== 255 || buffer[1] !== 216) throw new Error('JPEG 格式不正确')
      image = jpeg.decode(buffer, { maxResolutionInMP: 12, maxMemoryUsageInMB: 128 })
    }
    if (image.width > 4096 || image.height > 4096 || image.width * image.height > 12000000) throw new Error('图片分辨率过大')
  } catch (_) { throw uploadError('图片损坏或分辨率过大，请使用边长不超过4096像素、总像素不超过1200万的有效图片', 400) }
  const name = crypto.randomBytes(16).toString('hex') + (type === 'image/png' ? '.png' : '.jpg')
  await fs.promises.mkdir(directory, { recursive: true })
  await fs.promises.writeFile(path.join(directory, name), buffer, { flag: 'wx' })
  return { image: '/uploads/' + name }
}
module.exports = { saveUpload, uploadPattern, maxBytes }
