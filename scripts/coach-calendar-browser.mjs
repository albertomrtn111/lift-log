// Recorre el banco de pruebas del calendario del coach (scripts/coach-calendar-preview.tsx)
// en un navegador sin interfaz: lo construye, lo sirve en local y comprueba que la
// tarjeta del coach y la del atleta dicen lo mismo para las mismas filas (categoría,
// nombre, totales y color del deporte), que cada deporte se ve como tal (también las
// sesiones de Strava), sin emojis, sin cristal y sin scroll horizontal, a 375 px y en
// escritorio, en claro y en oscuro. Guarda capturas. No usa Supabase ni Next.
//
//   CARDIO_PLAYWRIGHT_MODULE=/ruta/node_modules/playwright-core/index.mjs \
//   COACH_CALENDAR_OUT=/carpeta/temporal node scripts/coach-calendar-browser.mjs
//
// Variables: COACH_CALENDAR_OUT (carpeta de salida y capturas; por defecto en el
// temporal del sistema), CARDIO_PLAYWRIGHT_MODULE (playwright o playwright-core),
// CARDIO_CHROME_CHANNEL (canal del navegador; por defecto «chrome», vacío para el de
// Playwright), CARDIO_ESBUILD (orden de esbuild; por defecto npx) y
// CARDIO_SKIP_BUILD=1 para reutilizar lo construido.
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.resolve(process.env.COACH_CALENDAR_OUT ?? path.join(os.tmpdir(), 'nexttrain-coach-calendar'))
const shots = path.join(out, 'capturas')
fs.mkdirSync(shots, { recursive: true })

if (process.env.CARDIO_SKIP_BUILD !== '1') {
  const esbuild = process.env.CARDIO_ESBUILD ?? 'npx -y esbuild@0.28.2'
  execSync(`${esbuild} scripts/coach-calendar-preview.tsx --bundle --format=esm --jsx=automatic --log-level=error`
    + ` --define:process.env.NODE_ENV='"production"' --outfile=${JSON.stringify(path.join(out, 'app.js'))}`, { cwd: root, stdio: 'inherit' })
  const css = ['src/index.css', 'src/styles/nt-premium.css', 'app/(coach)/coach-premium.css', 'app/(app)/athlete-premium.css']
    .map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n')
  fs.writeFileSync(path.join(out, 'entry.css'), css)
  execSync(`node_modules/.bin/tailwind -c tailwind.config.ts -i ${JSON.stringify(path.join(out, 'entry.css'))} -o ${JSON.stringify(path.join(out, 'app.css'))}`
    + ` --content "./src/**/*.{ts,tsx,js},./app/**/*.tsx,./scripts/coach-calendar-preview.tsx" --minify`, { cwd: root, stdio: 'ignore' })
  fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><html lang="es"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head>'
    + '<body><div id="root"></div><script type="module" src="/app.js"></script></body></html>')
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const server = http.createServer((request, response) => {
  const name = new URL(request.url, 'http://localhost').pathname
  const file = path.join(out, name === '/' ? 'index.html' : path.normalize(name).replace(/^\/+/, ''))
  if (!file.startsWith(out) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    response.writeHead(404).end()
    return
  }
  response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`

const { chromium } = await import(process.env.CARDIO_PLAYWRIGHT_MODULE ?? 'playwright')
const channel = process.env.CARDIO_CHROME_CHANNEL ?? 'chrome'
const browser = await chromium.launch({ headless: true, ...(channel ? { channel } : {}) })
const MOBILE = { width: 375, height: 812 }
const DESKTOP = { width: 1440, height: 900 }
const errors = []
const report = []

async function open(theme, viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, isMobile: viewport.width < 768, hasTouch: viewport.width < 768 })
  page.on('pageerror', error => errors.push(`${theme}: ${error.message}`))
  await page.goto(`${base}/?theme=${theme}`)
  await page.waitForSelector('[data-coach-cardio-card]')
  return page
}

// Lo que dice cada tarjeta, leído del DOM
async function readCards(page) {
  return page.evaluate(() => {
    const read = (selector, root) => root.querySelector(selector)?.textContent?.trim() ?? null
    const toneOf = element => [...(element?.classList ?? [])].find(name => /^nt-sport-(run|bike|swim|hybrid|other|strength)$/.test(name)) ?? null
    const cards = {}
    for (const holder of document.querySelectorAll('[data-fixture][data-side="coach"]')) {
      const card = holder.querySelector('[data-coach-cardio-card]')
      cards[holder.dataset.fixture] = {
        coach: {
          label: read('[data-card-label]', card),
          title: read('[data-card-title]', card),
          line: read('[data-card-metrics]', card) ?? read('[data-card-main]', card),
          metrics: read('[data-card-metrics]', card),
          main: read('[data-card-main]', card),
          tone: toneOf(card),
        },
      }
    }
    for (const holder of document.querySelectorAll('[data-fixture][data-side="athlete"]')) {
      const button = holder.querySelector('button')
      const accent = button.querySelector('span[aria-hidden]')
      cards[holder.dataset.fixture].athlete = {
        label: read('span.uppercase', button),
        title: read('h4', button),
        line: read('p', button),
        tone: toneOf(accent),
      }
    }
    return cards
  })
}

async function noHorizontalScroll(page, label) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 0, `${label}: hay scroll horizontal (${overflow} px)`)
}

async function cleanPage(page, label) {
  const { text, glass } = await page.evaluate(() => ({
    text: document.body.innerText,
    glass: [...document.querySelectorAll('[class*="backdrop-blur"]')].length,
  }))
  assert.equal(glass, 0, `${label}: hay fondos con cristal`)
  assert.ok(!/\p{Extended_Pictographic}/u.test(text), `${label}: aparece un emoji`)
  for (const bad of ['/km /km', 'parcial', 'contabilizados', 'estructurado', 'undefined', 'NaN', '0.3 min']) {
    assert.ok(!text.toLowerCase().includes(bad.toLowerCase()), `${label}: aparece «${bad}»`)
  }
}

try {
  for (const theme of ['light', 'dark']) {
    for (const [size, viewport] of [['movil', MOBILE], ['escritorio', DESKTOP]]) {
      const page = await open(theme, viewport)
      const label = `calendario ${size} ${theme}`
      await noHorizontalScroll(page, label)
      await cleanPage(page, label)
      const expected = await page.evaluate(() => window.__coachExpected)
      const cards = await readCards(page)
      for (const [id, card] of Object.entries(cards)) {
        const want = expected[id]
        // La tarjeta del coach pinta exactamente la vista (los mismos textos que ve el atleta)
        assert.equal(card.coach.label, want.label, `${id}: categoría del coach`)
        assert.equal(card.coach.title, want.title, `${id}: nombre del coach`)
        assert.equal(card.coach.metrics, want.metrics, `${id}: totales del coach`)
        assert.equal(card.coach.main, want.main, `${id}: bloque principal del coach`)
        assert.equal(card.coach.tone, `nt-sport-${want.tone}`, `${id}: color del deporte del coach`)
        // Coach y atleta dicen lo mismo para la misma fila
        assert.equal(card.athlete.label, card.coach.label, `${id}: categoría distinta (coach «${card.coach.label}», atleta «${card.athlete.label}»)`)
        assert.equal(card.athlete.title, card.coach.title, `${id}: nombre distinto`)
        assert.equal(card.athlete.line, card.coach.line, `${id}: totales distintos (coach «${card.coach.line}», atleta «${card.athlete.line}»)`)
        assert.equal(card.athlete.tone, card.coach.tone, `${id}: color distinto`)
      }
      // En la semana estrecha (96 px) el nombre ocupa el ancho de la tarjeta y como mucho dos líneas,
      // y no hay etiqueta visible: el tipo se ve por el icono (antes se partía letra a letra).
      const narrow = await page.evaluate(() => [...document.querySelectorAll('[data-narrow]')].map(holder => {
        const title = holder.querySelector('[data-card-title]')
        const label = holder.querySelector('[data-card-label]')
        const box = title.getBoundingClientRect()
        const lineHeight = parseFloat(getComputedStyle(title).lineHeight)
        return { id: holder.dataset.narrow, width: box.width, lines: Math.round(box.height / lineHeight), labelWidth: label.getBoundingClientRect().width }
      }))
      for (const { id, width, lines, labelWidth } of narrow) {
        assert.ok(width >= 60, `${label} ${id}: el nombre solo tiene ${Math.round(width)} px de ancho`)
        assert.ok(lines <= 2, `${label} ${id}: el nombre ocupa ${lines} líneas`)
        assert.ok(labelWidth <= 1, `${label} ${id}: la etiqueta del tipo se ve en la tarjeta`)
      }
      if (theme === 'light' && size === 'movil') {
        // Cada deporte se ve como tal, también las sesiones de Strava
        assert.equal(cards['texto:strava-bici-vacia'].coach.label, 'Bici')
        assert.equal(cards['texto:strava-bici-vacia'].coach.tone, 'nt-sport-bike')
        assert.equal(cards['texto:strava-carrera-vacia'].coach.label, 'Carrera')
        assert.match(cards['v1:hibrido-estaciones'].coach.label, /^Híbrido/)
        assert.equal(cards['v2:hyrox-simulacion'].coach.label, 'Hyrox · Simulación')
        assert.equal(cards['v2:hyrox-simulacion'].coach.line, '8 km de carrera + 8 estaciones')
        assert.equal(cards['v1:natacion-6x100'].coach.tone, 'nt-sport-swim')
        assert.ok(!/\bkm\b/.test(cards['v1:natacion-6x100'].coach.line ?? ''), 'natación con km')
        assert.equal(cards['v2:umbral-3x3'].coach.metrics, '≈ 13 km · ≈ 1 h 10 min')
        assert.equal(cards['v2:umbral-3x3'].coach.label, 'Series · Carrera')
        report.push(`${Object.keys(cards).length} filas: la tarjeta del coach y la del atleta dicen lo mismo (categoría, nombre, totales y color)`)
      }
      await page.screenshot({ path: path.join(shots, `calendario-${size}-${theme}.png`), fullPage: true })
      // Recorte de la semana del coach a tamaño real
      await page.locator('section[aria-label="Semana del coach"]').screenshot({ path: path.join(shots, `semana-coach-${size}-${theme}.png`) })
      await page.locator('section[aria-label="Semana estrecha"]').screenshot({ path: path.join(shots, `semana-estrecha-${size}-${theme}.png`) })
      await page.close()
    }
  }
  report.push('Sin emojis, sin cristal y sin scroll horizontal a 375 px ni en escritorio, en claro y en oscuro')
  assert.deepEqual(errors, [], 'errores en la página')
  console.log(report.join('\n'))
  console.log(`Capturas en ${shots}`)
} finally {
  await browser.close()
  server.close()
}
