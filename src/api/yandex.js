const API = '/api/yandex'

async function call(action, payload = {}) {
  const r = await fetch(API, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ action, ...payload }) })
  if (!r.ok) { const e = await r.json().catch(()=>({})); throw new Error(e?.error || 'Ошибка ' + r.status) }
  return r.json()
}

function extractJSON(text) {
  const s = text.replace(/```json\s*/gi,'').replace(/```\s*/g,'').trim()
  const start = s.indexOf('{')
  if (start === -1) return null
  let depth=0, inStr=false, esc=false
  for (let i=start; i<s.length; i++) {
    const ch=s[i]
    if (esc){esc=false;continue} if(ch==='\\' && inStr){esc=true;continue}
    if(ch==='"'){inStr=!inStr;continue} if(inStr)continue
    if(ch==='{')depth++; if(ch==='}'){depth--;if(depth===0)return s.slice(start,i+1)}
  }
  return null
}

function parseAmt(raw) {
  const s = String(raw||0).replace(/[≡=\s₽руб]/gi,'').replace(/[^\d.,]/g,'').replace(',','.')
  return parseFloat(s)||0
}

export async function parseReceiptImage(file) {
  const base64 = await new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(r.result.split(',')[1]); r.onerror=rej; r.readAsDataURL(file) })
  const mimeType = file.type?.startsWith('image/') ? file.type : 'image/jpeg'
  const today = new Date().toISOString().split('T')[0]

  const { rawText } = await call('ocr', { base64, mimeType })
  if (!rawText?.trim()) throw new Error('Не удалось прочитать текст. Сделайте более чёткое фото.')

  const prompt = `Текст чека:\n${rawText}\n\nНайди: ИТОГ/ИТОГО/К ОПЛАТЕ — число справа (≡ и = игнорируй).\nВерни JSON:\n{"store":"название","amount":519.19,"date":"${today}","items":["товар (тип)"],"category":"food|cafe|transport|health|entertainment|clothes|home|other","subcategory":"мясо|молочное|хлеб|овощи|фрукты|крупы|напитки|сладкое|рыба|другое"}`

  const { text } = await call('gpt', { prompt })
  const json = extractJSON(text)
  if (!json) throw new Error('GPT не вернул данные. Попробуйте другое фото.')
  let p; try { p=JSON.parse(json) } catch(e) { throw new Error('Ошибка разбора: '+e.message) }
  const amount = parseAmt(p.amount)
  if (!amount) throw new Error('Сумма = 0. Убедитесь что строка ИТОГ видна на фото.')
  return { store:String(p.store||'Магазин'), amount, date:String(p.date||today), items:Array.isArray(p.items)?p.items.filter(Boolean).slice(0,30):[], category:String(p.category||'other'), subcategory:String(p.subcategory||'') }
}

export async function getAIAdvice(expenses, deals=[]) {
  const { text } = await call('advice', { expenses, deals })
  return text || 'Не удалось получить советы.'
}

export async function fetchCurrentDeals() {
  const { deals } = await call('deals')
  return deals || []
}
