import express from 'express'
import path    from 'path'
import { fileURLToPath } from 'url'

const __dirname  = path.dirname(fileURLToPath(import.meta.url))
const VISION_URL = 'https://vision.api.cloud.yandex.net/vision/v1/batchAnalyze'
const GPT_URL    = 'https://llm.api.cloud.yandex.net/foundationModels/v1/completion'
const CITY       = 'Ульяновск'
const PORT       = process.env.PORT || 3000

const app = express()
app.use(express.json({ limit: '20mb' }))

// Статика React
const distPath = path.join(__dirname, '..', 'dist')
app.use(express.static(distPath))

// API
app.post('/api/yandex', async (req, res) => {
  const apiKey = process.env.YANDEX_API_KEY
  const folder = process.env.YANDEX_FOLDER_ID
  if (!apiKey || !folder) return res.status(500).json({ error: 'Ключи Yandex не настроены на сервере' })

  try {
    const { action } = req.body
    if (action === 'ocr')    return res.json(await doOCR(req.body, apiKey, folder))
    if (action === 'gpt')    return res.json(await doGPT(req.body.prompt, apiKey, folder, 1000))
    if (action === 'advice') return res.json(await doAdvice(req.body, apiKey, folder))
    if (action === 'deals')  return res.json(await doDeals(apiKey, folder))
    return res.status(400).json({ error: 'Неизвестный action' })
  } catch(e) {
    console.error(e.message)
    return res.status(500).json({ error: e.message })
  }
})

app.get('*', (_, res) => res.sendFile(path.join(distPath, 'index.html')))

app.listen(PORT, () => console.log(`ReceiptAI запущен: http://localhost:${PORT}`))

// ── OCR ───────────────────────────────────────────────────────────────────────
async function doOCR({ base64, mimeType }, apiKey, folder) {
  const r = await fetch(VISION_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Api-Key ' + apiKey },
    body: JSON.stringify({ folderId: folder, analyzeSpecs: [{ content: base64, features: [{ type: 'TEXT_DETECTION', textDetectionConfig: { languageCodes: ['ru','en'] } }] }] })
  })
  if (!r.ok) { const e = await r.json().catch(()=>({})); throw new Error('Vision: ' + (e?.error?.message || r.status)) }
  const data = await r.json()
  const lines = []
  for (const page of data?.results?.[0]?.results?.[0]?.textDetection?.pages || [])
    for (const block of page.blocks || [])
      for (const line of block.lines || []) {
        const t = (line.words||[]).map(w=>w.text).join(' ').trim()
        if (t) lines.push(t)
      }
  const rawText = lines.join('\n')
  if (!rawText) throw new Error('Не удалось прочитать текст. Сделайте более чёткое фото.')
  return { rawText }
}

// ── GPT ───────────────────────────────────────────────────────────────────────
async function doGPT(prompt, apiKey, folder, maxTokens, system) {
  const r = await fetch(GPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Api-Key ' + apiKey },
    body: JSON.stringify({
      modelUri: `gpt://${folder}/yandexgpt/latest`,
      completionOptions: { stream: false, temperature: 0.1, maxTokens: maxTokens || 1000 },
      messages: [
        { role: 'system', text: system || 'Отвечай только валидным JSON без markdown.' },
        { role: 'user',   text: prompt }
      ]
    })
  })
  if (!r.ok) { const e = await r.json().catch(()=>({})); throw new Error('GPT: ' + (e?.error?.message || r.status)) }
  const data = await r.json()
  return { text: data?.result?.alternatives?.[0]?.message?.text || '' }
}

// ── Advice ────────────────────────────────────────────────────────────────────
async function doAdvice({ expenses, deals }, apiKey, folder) {
  const byC = {}; let total = 0
  ;(expenses||[]).forEach(e => { byC[e.category]=(byC[e.category]||0)+e.amount; total+=e.amount })
  const L = { food:'Продукты',cafe:'Кафе',transport:'Транспорт',health:'Здоровье',entertainment:'Развлечения',clothes:'Одежда',home:'Дом',other:'Прочее' }
  const sum  = Object.entries(byC).sort((a,b)=>b[1]-a[1]).map(([c,a])=>`${L[c]||c}: ${a.toLocaleString('ru-RU')} ₽`).join(', ')
  const dt   = (deals||[]).length>0 ? '\nАКЦИИ: '+deals.map(d=>`${d.store}: ${d.product} — ${d.discount}`).join(', ') : ''
  const fuel = byC.transport>0 ? `\nНа топливо ${byC.transport.toLocaleString('ru-RU')} ₽ — посоветуй АЗС в ${CITY}.` : ''
  const prompt = `Расходы жителя ${CITY}: ${sum}. Итого: ${total.toLocaleString('ru-RU')} ₽.${fuel}${dt}\nДай 3 совета с суммой экономии в рублях. Начинай с эмодзи.`
  return doGPT(prompt, apiKey, folder, 800, 'Ты финансовый советник.')
}

// ── Deals ─────────────────────────────────────────────────────────────────────
async function doDeals(apiKey, folder) {
  const d5 = new Date(Date.now()+5*864e5).toLocaleDateString('ru-RU')
  const d3 = new Date(Date.now()+3*864e5).toLocaleDateString('ru-RU')
  const prompt = `10 акций в магазинах ${CITY} (Магнит, Пятёрочка, Перекрёсток). Цены 2026. Для каждой акции добавь поле address — адрес магазина в Ульяновске. Верни ТОЛЬКО JSON массив:
[{"store":"Магнит","address":"Ульяновск, ул. Гончарова, 21","product":"Молоко 1л","oldPrice":89,"newPrice":65,"discount":"−27%","category":"молочное","until":"${d5}"},{"store":"Пятёрочка","address":"Ульяновск, пр-т Нариманова, 75","product":"Курица 1кг","oldPrice":320,"newPrice":239,"discount":"−25%","category":"мясо","until":"${d3}"}]`
  const { text } = await doGPT(prompt, apiKey, folder, 1500)
  const m = text.replace(/```json\s*/gi,'').replace(/```\s*/g,'').match(/\[[\s\S]*\]/)
  let deals = []
  try { if (m) deals = JSON.parse(m[0]) } catch {}
  const fallbackAddresses = {
    'Магнит': 'Ульяновск, ул. Гончарова, 21',
    'Пятёрочка': 'Ульяновск, пр-т Нариманова, 75',
    'Перекрёсток': 'Ульяновск, ул. Радищева, 39'
  }
  deals = deals.map(d => ({ ...d, address: d.address || fallbackAddresses[d.store] || 'Ульяновск, адрес уточняйте в приложении магазина' }))
  return { deals }
}
