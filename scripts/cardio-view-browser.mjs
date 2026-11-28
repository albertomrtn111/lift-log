// Recorre el banco de pruebas de la vista de cardio (scripts/cardio-view-preview.tsx)
// en un navegador sin interfaz: lo construye, lo sirve en local, comprueba los
// textos y el ancho a 375 px y en escritorio, en claro y en oscuro, y guarda
// capturas. No usa Supabase ni Next y no escribe nada fuera de CARDIO_VIEW_OUT.
//
//   CARDIO_PLAYWRIGHT_MODULE=/ruta/node_modules/playwright-core/index.mjs \
//   CARDIO_VIEW_OUT=/carpeta/temporal node scripts/cardio-view-browser.mjs
//
// Variables: CARDIO_VIEW_OUT (carpeta de salida y capturas; por defecto en el
// temporal del sistema), CARDIO_PLAYWRIGHT_MODULE (playwright o playwright-core),
// CARDIO_CHROME_CHANNEL (canal del navegador; por defecto «chrome», vacío para
// el de Playwright), CARDIO_ESBUILD (orden de esbuild; por defecto npx) y
// CARDIO_SKIP_BUILD=1 para reutilizar lo construido.
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.resolve(process.env.CARDIO_VIEW_OUT ?? path.join(os.tmpdir(), 'nexttrain-cardio-view'))
const shots = path.join(out, 'capturas')
fs.mkdirSync(shots, { recursive: true })

if (process.env.CARDIO_SKIP_BUILD !== '1') {
  const esbuild = process.env.CARDIO_ESBUILD ?? 'npx -y esbuild@0.28.2'
  execSync(`${esbuild} scripts/cardio-view-preview.tsx --bundle --format=esm --jsx=automatic --log-level=error`
    + ` --define:process.env.NODE_ENV='"production"' --outfile=${JSON.stringify(path.join(out, 'app.js'))}`, { cwd: root, stdio: 'inherit' })
  const css = ['src/index.css', 'src/styles/nt-premium.css', 'app/(app)/athlete-premium.css']
    .map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n')
  fs.writeFileSync(path.join(out, 'entry.css'), css)
  execSync(`node_modules/.bin/tailwind -c tailwind.config.ts -i ${JSON.stringify(path.join(out, 'entry.css'))} -o ${JSON.stringify(path.join(out, 'app.css'))}`
    + ` --content "./src/**/*.{ts,tsx,js},./app/**/*.tsx,./scripts/cardio-view-preview.tsx" --minify`, { cwd: root, stdio: 'ignore' })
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
const DESKTOP = { width: 1280, height: 900 }
const errors = []
const report = []

async function open(query, viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, isMobile: viewport.width < 768, hasTouch: viewport.width < 768 })
  page.on('pageerror', error => errors.push(`${query}: ${error.message}`))
  await page.goto(`${base}/?${query}`)
  await page.waitForSelector('.nt-cv')
  // La hoja entra con una animación: las capturas, cuando ha terminado
  await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)))
  return page
}

async function noHorizontalScroll(page, label) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert.ok(overflow <= 0, `${label}: hay scroll horizontal (${overflow} px)`)
}

async function forbiddenTexts(page, label) {
  const text = await page.evaluate(() => document.body.innerText)
  for (const bad of ['/km /km', 'parcial', 'contabilizados', 'estructurado', 'undefined', 'NaN', '0.3 min']) {
    assert.ok(!text.toLowerCase().includes(bad.toLowerCase()), `${label}: aparece «${bad}»`)
  }
}

// Proporción de píxeles distintos entre dos PNG, comparados en un lienzo del navegador.
let diffPage = null
async function pixelDiff(a, b) {
  diffPage ??= await browser.newPage()
  return diffPage.evaluate(async ([first, second]) => {
    const load = src => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = src })
    const [imageA, imageB] = await Promise.all([load(first), load(second)])
    if (imageA.width !== imageB.width || imageA.height !== imageB.height) return { sameSize: false, ratio: 1 }
    const canvas = document.createElement('canvas')
    canvas.width = imageA.width
    canvas.height = imageA.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(imageA, 0, 0)
    const dataA = context.getImageData(0, 0, canvas.width, canvas.height).data
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.drawImage(imageB, 0, 0)
    const dataB = context.getImageData(0, 0, canvas.width, canvas.height).data
    let different = 0
    for (let index = 0; index < dataA.length; index += 4) {
      if (dataA[index] !== dataB[index] || dataA[index + 1] !== dataB[index + 1] || dataA[index + 2] !== dataB[index + 2]) different++
    }
    return { sameSize: true, ratio: different / (dataA.length / 4), different }
  }, [`data:image/png;base64,${a.toString('base64')}`, `data:image/png;base64,${b.toString('base64')}`])
}

try {
  for (const theme of ['light', 'dark']) {
    // Galería: tarjeta, vista completa y compacta de cada fichero
    for (const [size, viewport] of [['movil', MOBILE], ['escritorio', DESKTOP]]) {
      const page = await open(`view=gallery&theme=${theme}`, viewport)
      const label = `galería ${size} ${theme}`
      await noHorizontalScroll(page, label)
      await forbiddenTexts(page, label)
      if (size === 'movil' && theme === 'light') {
        // Ningún dato se pierde: cada texto de la vista está en su componente
        const missing = await page.evaluate(() => {
          const expected = window.__cardioExpected
          const lost = []
          for (const section of document.querySelectorAll('[data-fixture]')) {
            const id = section.getAttribute('data-fixture')
            const text = section.querySelector('.nt-cv').textContent
            for (const piece of expected[id]) if (!text.includes(piece)) lost.push(`${id}: ${piece}`)
          }
          return lost
        })
        assert.deepEqual(missing, [], 'textos de la vista que no se pintan')
        const card = async id => page.locator(`[data-fixture="${id}"]`).first()
        assert.match(await (await card('v1:hibrido-estaciones')).locator('.nt-cv-cat').first().textContent(), /^Híbrido/)
        assert.match(await (await card('v2:hyrox-simulacion')).locator('.nt-cv-cat').first().textContent(), /^Hyrox/)
        assert.equal(await (await card('v1:natacion-6x100')).locator('.nt-cv-metrics').first().textContent(), '1100 m')
        assert.ok(!/\bkm\b/.test(await (await card('v1:natacion-6x100')).locator('.nt-cv').first().textContent()), 'natación con km')
        // Indicaciones largas plegadas y que se despliegan
        const long = (await card('v1:series-indicacion-larga')).locator('.nt-cv').first()
        const more = long.getByRole('button', { name: 'Ver todas las indicaciones' })
        assert.equal(await long.locator('.nt-cv-message-text[data-folded="true"]').count(), 1)
        await more.click()
        assert.equal(await long.locator('.nt-cv-message-text[data-folded="true"]').count(), 0)
        assert.equal(await long.getByRole('button', { name: 'Ver menos' }).count(), 1)
        // Las indicaciones cortas no se pliegan
        assert.equal(await (await card('v1:umbral-3x3')).locator('.nt-cv-more').count(), 0)
        report.push('galería: textos completos, Híbrido/Hyrox, natación en metros e indicaciones plegadas')
      }
      await page.screenshot({ path: path.join(shots, `galeria-${size}-${theme}.png`), fullPage: true })
      if (size === 'movil') {
        // Una captura por fichero (tarjeta, vista completa y compacta) para revisarlas a tamaño real
        fs.mkdirSync(path.join(shots, 'ficheros'), { recursive: true })
        for (const section of await page.locator('[data-fixture]').all()) {
          const id = (await section.getAttribute('data-fixture')).replace(':', '-')
          await section.screenshot({ path: path.join(shots, 'ficheros', `${id}-${theme}.png`) })
        }
      }
      await page.close()
    }

    // Ficha del atleta (hoja con la vista y «Tu registro» según el deporte)
    for (const fixture of ['v2:umbral-3x3', 'v2:hyrox-simulacion', 'v1:natacion-6x100', 'v1:series-indicacion-larga', 'v2:series-2x5x400', 'texto:texto-libre']) {
      for (const [size, viewport] of [['movil', MOBILE], ['movil-entera', { width: 375, height: 2200 }], ['escritorio', DESKTOP]]) {
        if (size === 'escritorio' && !['v2:umbral-3x3', 'v2:hyrox-simulacion'].includes(fixture)) continue
        const page = await open(`view=detail&theme=${theme}&fixture=${encodeURIComponent(fixture)}`, viewport)
        const label = `ficha ${fixture} ${size} ${theme}`
        await noHorizontalScroll(page, label)
        await forbiddenTexts(page, label)
        const dialog = page.getByRole('dialog')
        if (fixture === 'v1:natacion-6x100') assert.equal(await dialog.getByLabel('Distancia (m)').count(), 1, 'natación sin metros en el registro')
        if (fixture === 'v2:hyrox-simulacion') {
          assert.equal(await dialog.getByLabel('Tiempo total (min)').count(), 1)
          assert.equal(await dialog.getByLabel('Km de carrera (opcional)').count(), 1)
          assert.equal(await dialog.getByText('Ritmo medio', { exact: false }).count(), 0, 'híbrido con ritmo por km')
        }
        if (fixture === 'v1:natacion-6x100' && size === 'movil-entera' && theme === 'light') {
          await dialog.getByLabel('Distancia (m)').fill('1500')
          await dialog.getByLabel('Tiempo (min)').fill('30')
          assert.equal(await dialog.getByLabel('Ritmo medio (/100 m)').inputValue(), '2:00')
          await dialog.getByRole('button', { name: 'Guardar sesión' }).click()
          await page.waitForFunction(() => document.querySelector('output')?.textContent)
          const saved = JSON.parse(await page.locator('output').textContent())
          assert.equal(saved.actualDistanceKm, 1.5)
          assert.equal(saved.actualAvgPace, '2:00')
          await noHorizontalScroll(page, `${label} tras guardar`)
          report.push('ficha de natación: registro en metros guardado como 1,5 km con ritmo /100 m')
        }
        const name = fixture.replace(':', '-')
        await page.screenshot({ path: path.join(shots, `ficha-${name}-${size}-${theme}.png`) })
        await page.close()
      }
    }

    // Semana: resumen, tira de días, tarjetas del plan y de /running
    for (const [size, viewport] of [['movil', MOBILE], ['escritorio', DESKTOP]]) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: 2 })
      page.on('pageerror', error => errors.push(`week: ${error.message}`))
      await page.goto(`${base}/?view=week&theme=${theme}`)
      await page.waitForSelector('button')
      await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)))
      await noHorizontalScroll(page, `semana ${size} ${theme}`)
      await forbiddenTexts(page, `semana ${size} ${theme}`)
      await page.screenshot({ path: path.join(shots, `semana-${size}-${theme}.png`), fullPage: true })
      await page.close()
    }
  }

  // El componente con data-theme forzado se ve igual dentro y fuera del armazón del atleta,
  // y con la página en el tema contrario.
  for (const fixture of ['v2:umbral-3x3', 'v2:hyrox-simulacion', 'v1:natacion-6x100']) {
    for (const forced of ['light', 'dark']) {
      const captures = []
      for (const theme of ['light', 'dark']) {
        const page = await open(`view=compare&theme=${theme}&forced=${forced}&fixture=${encodeURIComponent(fixture)}`, { width: 800, height: 2400 })
        for (const where of ['outside', 'inside']) {
          // Sin las esquinas redondeadas, donde se ve el fondo de lo que hay detrás
          const box = await page.locator(`[data-compare="${where}"] .nt-cv`).boundingBox()
          const clip = { x: box.x, y: box.y + 20, width: box.width, height: box.height - 40 }
          captures.push({ where, theme, image: await page.screenshot({ clip }) })
        }
        await page.close()
      }
      const [first, ...rest] = captures
      for (const capture of rest) {
        const diff = await pixelDiff(first.image, capture.image)
        // Se admiten unos pocos píxeles de suavizado de bordes (menos de 1 de cada 2000)
        assert.ok(diff.sameSize && diff.ratio < 0.0005, `${fixture} forzado en ${forced}: distinto ${capture.where} con la página en ${capture.theme} (${JSON.stringify(diff)})`)
      }
      fs.writeFileSync(path.join(shots, `forzado-${fixture.replace(':', '-')}-${forced}.png`), first.image)
    }
  }
  report.push('data-theme forzado: misma imagen dentro y fuera del armazón y con la página en los dos temas')

  assert.deepEqual(errors, [])
  console.log(report.join('\n'))
  console.log(`Sin scroll horizontal a 375 px ni en escritorio, en claro y en oscuro. Capturas en ${shots}`)
} finally {
  await browser.close()
  server.close()
}
