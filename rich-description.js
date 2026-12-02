const sanitizeHtml = require('sanitize-html')
function cleanDescription(value, imageExists) {
  const fail = message => { throw Object.assign(new Error(message), { status: 400 }) }
  if (typeof value !== 'string' || !value.trim() || value.length > 20000) fail('商品详情须为1至20000字符（含格式）')
  if (!/<\/?[a-z][^>]*>/i.test(value)) return value.trim()
  const result = sanitizeHtml(value, {
    allowedTags: ['p', 'div', 'br', 'h2', 'h3', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'span', 'img'],
    allowedAttributes: { '*': ['style'], img: ['src', 'alt', 'style'] },
    allowedStyles: { '*': { 'max-width': [/^100%$/], height: [/^auto$/], display: [/^block$/], 'text-align': [/^(left|center|right)$/], 'font-weight': [/^(bold|[1-9]00)$/], 'font-style': [/^italic$/], 'text-decoration': [/^(underline|line-through)$/] } },
    transformTags: {
      img(tagName, attributes) {
        if (!imageExists(attributes.src || '')) fail('详情图片不存在，请通过插入图片上传')
        return { tagName, attribs: { src: attributes.src, alt: (attributes.alt || '').slice(0, 100), style: 'max-width:100%;height:auto;display:block' } }
      }
    },
    allowedSchemes: [], allowProtocolRelative: false
  }).trim()
  if (!sanitizeHtml(result, { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;/g, ' ').trim() && !/<img\s/i.test(result)) fail('请填写商品详情或插入图片')
  if (result.length > 20000) fail('商品详情最多20000字符（含格式）')
  return result
}
module.exports = { cleanDescription }
