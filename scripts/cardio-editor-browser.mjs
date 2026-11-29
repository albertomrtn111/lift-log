// Recorre el banco de pruebas del editor de cardio por pasos
// (scripts/cardio-editor-preview.tsx) en un navegador sin interfaz: lo
// construye, lo sirve en local y prueba, a 375 px y en escritorio y en claro y
// en oscuro, un rodaje en dos toques, series con una repetición dentro de otra,
// natación 10 × 100 con salida cada 1:45 y descansos en segundos, cambiar de
// modo y volver, editar una sesión v1 real, los errores junto al paso y, en
// híbrido, la simulación Hyrox Open mujer (y Pro), el buscador del catálogo en
// una estación, el EMOM alternando, el EMOM con todo en el minuto y un AMRAP. Guarda
// capturas y compara la vista previa con la ficha del atleta de la fila
// guardada. No usa Supabase ni Next y no escribe nada fuera de CARDIO_EDITOR_OUT.
//
//   CARDIO_PLAYWRIGHT_MODULE=/ruta/node_modules/playwright-core/index.mjs \
//   CARDIO_EDITOR_OUT=/carpeta/temporal node scripts/cardio-editor-browser.mjs
//
// Variables: CARDIO_EDITOR_OUT (salida y capturas; por defecto en el temporal
// del sistema), CARDIO_PLAYWRIGHT_MODULE (playwright o playwright-core),
// CARDIO_CHROME_CHANNEL (canal; por defecto «chrome», vacío para el de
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
const out = path.resolve(process.env.CARDIO_EDITOR_OUT ?? path.join(os.tmpdir(), 'nexttrain-cardio-editor'))
const shots = path.join(out, 'capturas')
fs.mkdirSync(shots, { recursive: true })

if (process.env.CARDIO_SKIP_BUILD !== '1') {
  const esbuild = process.env.CARDIO_ESBUILD ?? 'npx -y esbuild@0.28.2'
  execSync(`${esbuild} scripts/cardio-editor-preview.tsx --bundle --format=esm --jsx=automatic --log-level=error`
    + ` --define:process.env.NODE_ENV='"production"' --outfile=${JSON.stringify(path.join(out, 'app.js'))}`, { cwd: root, stdio: 'inherit' })
  const css = ['src/index.css', 'src/styles/nt-premium.css', 'app/(coach)/coach-premium.css']
    .map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n')
  fs.writeFileSync(path.join(out, 'entry.css'), css)
  execSync(`node_modules/.bin/tailwind -c tailwind.config.ts -i ${JSON.stringify(path.join(out, 'entry.css'))} -o ${JSON.stringify(path.join(out, 'app.css'))}`
    + ` --content "./src/**/*.{ts,tsx,js},./app/**/*.tsx,./scripts/cardio-editor-preview.tsx" --minify`, { cwd: root, stdio: 'ignore' })
  fs.writeFileSync(path.join(out, 'index.html'), '<!doctype html><html lang="es"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head>'
    + '<body><div id="root"></div><script type="module" src="/app.js"></script></body></html>')
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const server = http.createServer((request, response) => {
  const name = new URL(request.url, 'http://localhost').pathname
  if (name === '/favicon.ico') {
    response.writeHead(204).end()
    return
  }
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
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: viewport.width < 768, hasTouch: viewport.width < 768 })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(`${query}: ${error.message}`))
  page.on('console', message => { if (message.type() === 'error') errors.push(`${query}: ${message.text()}`) })
  await page.goto(`${base}/?${query}`)
  await page.waitForSelector('[data-cardio-editor], [data-athlete-view]')
  await settle(page)
  return page
}

async function settle(page) {
  await page.evaluate(() => document.fonts.ready.then(() => null))
  await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => null))))
  await page.waitForTimeout(60)
}

async function close(page) {
  await page.context().close()
}

async function noHorizontalScroll(page, label) {
  const overflow = await page.evaluate(() => {
    const editor = document.querySelector('[data-cardio-editor]')
    const columns = [...document.querySelectorAll('[data-editor-column], [role="dialog"]')]
    return Math.max(
      document.documentElement.scrollWidth - window.innerWidth,
      editor ? editor.scrollWidth - editor.clientWidth : 0,
      ...columns.map(column => column.scrollWidth - column.clientWidth),
    )
  })
  assert.ok(overflow <= 0, `${label}: hay scroll horizontal (${overflow} px)`)
}

async function forbiddenTexts(page, label) {
  const text = await page.evaluate(() => document.body.innerText)
  for (const bad of ['/km /km', 'parcial', 'contabilizados', 'estructurad', 'undefined', '0.3 min', 'Configuración rápida']) {
    assert.ok(!text.toLowerCase().includes(bad.toLowerCase()), `${label}: aparece «${bad}»`)
  }
  // «NaN» se busca como palabra y con sus mayúsculas («alternando» la contiene)
  assert.doesNotMatch(text, /\bNaN\b/, `${label}: aparece «NaN»`)
}

const editor = page => page.locator('[data-cardio-editor]')
const totals = page => page.locator('[data-totals-line]')

async function saved(page) {
  await page.waitForFunction(() => window.__cardioSaved)
  return page.evaluate(() => window.__cardioSaved)
}

async function shot(page, name, { full = false } = {}) {
  await settle(page)
  if (full) {
    // El editor tiene su propio scroll: se captura entero alargando la ventana
    const height = await page.evaluate(() => Math.max(...[...document.querySelectorAll('[data-editor-column]')].map(column => column.scrollHeight)) + 260)
    const size = page.viewportSize()
    await page.setViewportSize({ width: size.width, height: Math.max(size.height, height) })
    // En escritorio el diálogo tiene alto fijo: se alarga para la captura
    if (size.width >= 1024) await page.evaluate(value => { document.querySelector('[data-cardio-editor]').style.height = `${value - 40}px` }, Math.max(size.height, height))
    await settle(page)
    await page.screenshot({ path: path.join(shots, `${name}.png`) })
    await page.evaluate(() => { document.querySelector('[data-cardio-editor]').style.height = '' })
    await page.setViewportSize(size)
    await settle(page)
  } else {
    await page.screenshot({ path: path.join(shots, `${name}.png`) })
  }
}

// Proporción de píxeles distintos entre dos PNG, comparados en un lienzo del navegador.
let diffPage = null
async function pixelDiff(a, b) {
  diffPage ??= await browser.newPage()
  return diffPage.evaluate(async ([first, second]) => {
    const load = src => new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = reject; image.src = src })
    const [imageA, imageB] = await Promise.all([load(first), load(second)])
    if (imageA.width !== imageB.width || imageA.height !== imageB.height) return { sameSize: false, ratio: 1, a: [imageA.width, imageA.height], b: [imageB.width, imageB.height] }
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

async function clickSave(page) {
  await editor(page).getByRole('button', { name: /^Guardar/ }).click()
}

// Texto de la vista del atleta en el editor (escritorio: panel; móvil: hoja de vista previa)
async function previewText(page, desktop) {
  if (desktop) return page.locator('[data-athlete-preview] .nt-cv').first().innerText()
  await page.getByRole('button', { name: 'Así lo verá cuando guardes' }).click()
  await settle(page)
  const text = await page.locator('[data-athlete-preview] .nt-cv').last().innerText()
  await page.getByRole('button', { name: 'Cerrar la vista previa' }).click()
  await settle(page)
  return text
}

// Abre un paso: en móvil, la hoja; en escritorio, la fila se abre en su sitio.
async function openStep(page, text, desktop) {
  await editor(page).locator('li button[id]').filter({ hasText: text }).first().click()
  await settle(page)
  return desktop ? editor(page) : page.getByRole('dialog').last()
}

async function closeStep(page, desktop, text) {
  if (desktop) await editor(page).locator('li button[id][aria-expanded="true"]').first().click()
  else await page.getByRole('button', { name: 'Listo' }).click()
  await settle(page)
}

try {
  for (const theme of ['light', 'dark']) {
    for (const [size, viewport] of [['movil', MOBILE], ['escritorio', DESKTOP]]) {
      const desktop = size === 'escritorio'
      const tag = `${size}-${theme}`

      // 1. Rodaje sencillo: Carrera ya elegida, un toque en «Rodaje» y otro en Guardar
      {
        const page = await open(`theme=${theme}`, viewport)
        await noHorizontalScroll(page, `nueva ${tag}`)
        await shot(page, `nueva-${tag}`)
        let taps = 0
        await editor(page).getByRole('button', { name: 'Rodaje', exact: true }).click(); taps++
        await settle(page)
        assert.equal(await editor(page).getByLabel('Nombre').inputValue(), 'Rodaje 45 min')
        assert.equal(await totals(page).innerText(), '45 min')
        await shot(page, `rodaje-${tag}`)
        await clickSave(page); taps++
        const { payload, row } = await saved(page)
        assert.equal(taps, 2)
        assert.equal(payload.name, 'Rodaje 45 min')
        assert.equal(row.target_duration_min, 45)
        assert.equal(row.structure.version, 2)
        assert.equal(row.training_type, 'rodaje')
        await close(page)
        if (tag === 'movil-light') report.push('rodaje: 2 toques (Rodaje y Guardar) y se guarda «Rodaje 45 min» en v2 con 45 min')
      }

      // 2. Series con una repetición dentro de otra, editando un paso en la hoja o en la fila
      {
        const page = await open(`theme=${theme}`, viewport)
        await editor(page).getByRole('button', { name: 'Series', exact: true }).click()
        await settle(page)
        assert.equal(await editor(page).getByLabel('Nombre').inputValue(), 'Series 6 × 1 km')
        await editor(page).getByRole('button', { name: 'Repetición dentro' }).first().click()
        await settle(page)
        const panel = await openStep(page, 'Recupera 2 min', desktop)
        await panel.getByRole('button', { name: 'Descanso parado', exact: true }).click()
        await panel.getByLabel('Tiempo, en minutos y segundos').fill('1:30')
        await settle(page)
        await shot(page, `paso-${tag}`)
        await closeStep(page, desktop, 'Descanso 1 min 30 s')
        const text = await previewText(page, desktop)
        assert.match(text, /6 series de:/)
        assert.match(text, /3 veces:/)
        assert.match(text, /Descanso 1 min 30 s/)
        await noHorizontalScroll(page, `series ${tag}`)
        await shot(page, `series-anidadas-${tag}`, { full: true })
        await clickSave(page)
        const { row } = await saved(page)
        const outer = row.structure.sections.find(section => section.kind === 'main').items[0]
        assert.equal(outer.type, 'repeat')
        assert.ok(outer.items.some(item => item.type === 'repeat' && item.times === 3), 'falta la repetición de dentro')
        await close(page)
        if (tag === 'movil-light') report.push('series: repetición dentro de otra y descanso de 1:30 editado en la hoja; guardado en v2')
      }

      // 3. Natación 10 × 100 con salida cada 1:45 y descansos en segundos
      {
        const page = await open(`theme=${theme}`, viewport)
        await editor(page).getByRole('button', { name: /Natación/ }).click()
        await editor(page).getByRole('button', { name: 'Series', exact: true }).click()
        await settle(page)
        assert.equal(await editor(page).getByRole('button', { name: '25 m', exact: true }).getAttribute('aria-pressed'), 'true')
        await editor(page).getByLabel('Salida cada (opcional)').first().fill('1:45')
        await editor(page).getByRole('button', { name: 'Repetición', exact: true }).first().click()
        await settle(page)
        const text = await previewText(page, desktop)
        assert.match(text, /10 veces, salida cada 1:45:/)
        assert.match(text, /Descanso 20 s/)
        assert.doesNotMatch(text, /\bkm\b|0[.,]3 min/)
        assert.match(await totals(page).innerText(), / m\b/)
        await noHorizontalScroll(page, `natación ${tag}`)
        await shot(page, `natacion-${tag}`, { full: true })
        await close(page)
        if (tag === 'movil-light') report.push('natación: 10 × 100 m con salida cada 1:45, «Descanso 20 s» y totales en metros')
      }

      // 4. Cambiar de modo y volver
      {
        const page = await open(`theme=${theme}`, viewport)
        await editor(page).getByRole('button', { name: 'Series', exact: true }).click()
        await editor(page).getByRole('button', { name: 'Texto libre' }).click()
        await page.getByRole('alertdialog').getByText('Los pasos pasarán a ser texto. Puedes volver atrás mientras no guardes.').waitFor()
        await page.getByRole('button', { name: 'Pasar a texto' }).click()
        await settle(page)
        const free = await editor(page).getByLabel('Entrenamiento').inputValue()
        assert.match(free, /6 veces:/)
        await shot(page, `texto-${tag}`)
        await editor(page).getByRole('button', { name: 'Por pasos (tipo Garmin)' }).click()
        await settle(page)
        assert.equal(await editor(page).getByText('Texto que tenías (no se guarda)').count(), 1)
        assert.equal(await editor(page).getByLabel('Nombre').inputValue(), 'Series 6 × 1 km')
        assert.ok(await editor(page).locator('li button[id]').filter({ hasText: '1 km' }).count() > 0, 'no vuelven los pasos')
        await close(page)
        if (tag === 'movil-light') report.push('modo: por pasos → texto (con aviso) → por pasos recupera los pasos y deja el texto plegado')
      }

      // 5. Editar una sesión v1 real (umbral 3 × 3 km con 13 km a mano) y comparar con la ficha del atleta
      {
        const page = await open(`theme=${theme}&fixture=${encodeURIComponent('v1:umbral-3x3')}`, viewport)
        assert.equal(await totals(page).innerText(), '≈ 13 km (previsto) · ≈ 1 h 10 min')
        assert.match(await editor(page).getByLabel('Indicaciones para el atleta').inputValue(), /^Sesión clave de la semana/)
        const text = await previewText(page, desktop)
        assert.match(text, /3 veces:/)
        assert.match(text, /pulso 162–166 \(techo 168\)/)
        assert.match(text, /Recupera 300 m en 2 min · trote suave/)
        await editor(page).getByRole('button', { name: '¿Cómo se calcula?' }).click()
        await settle(page)
        assert.ok(await editor(page).getByText('se muestra la distancia que has previsto', { exact: false }).count() > 0)
        await noHorizontalScroll(page, `v1 ${tag}`)
        await forbiddenTexts(page, `v1 ${tag}`)
        await shot(page, `umbral-v1-${tag}`, { full: true })
        if (desktop) {
          // Fila abierta en su sitio
          await openStep(page, '3 km a 4:24', true)
          await shot(page, `umbral-v1-fila-${tag}`)
          await closeStep(page, true, '3 km a 4:24')
        }
        const previewShots = []
        if (desktop) {
          // Ventana alta para que la vista previa quepa entera en su columna
          await page.setViewportSize({ width: DESKTOP.width, height: 2400 })
          await page.evaluate(() => { document.querySelector('[data-cardio-editor]').style.height = '2300px' })
          for (const forced of ['light', 'dark']) {
            await editor(page).getByRole('group', { name: 'Tema de la vista previa' }).getByRole('button', { name: forced === 'light' ? 'Claro' : 'Oscuro' }).click()
            await settle(page)
            previewShots.push({ forced, image: await page.locator('[data-athlete-preview] [data-preview-frame] .nt-cv').screenshot() })
          }
          await page.evaluate(() => { document.querySelector('[data-cardio-editor]').style.height = '' })
          await page.setViewportSize(DESKTOP)
          await settle(page)
        }
        await clickSave(page)
        const { payload } = await saved(page)
        assert.match(payload.description, /^Sesión clave de la semana/)
        assert.equal(payload.declared.distance_m, 13000)
        assert.equal(payload.expectedUpdatedAt, '2026-11-28T09:00:00Z')
        for (const { forced, image } of previewShots) {
          // La misma fila guardada, en la ficha del atleta
          const athlete = await page.context().newPage()
          await athlete.goto(`${base}/?view=athlete&theme=${theme}&forced=${forced}`)
          await athlete.waitForSelector('[data-athlete-view] .nt-cv')
          await settle(athlete)
          const other = await athlete.locator('[data-athlete-view] .nt-cv').screenshot()
          const diff = await pixelDiff(image, other)
          fs.writeFileSync(path.join(shots, `comparar-previa-${theme}-${forced}.png`), image)
          fs.writeFileSync(path.join(shots, `comparar-ficha-${theme}-${forced}.png`), other)
          assert.ok(diff.sameSize && diff.ratio < 0.0005, `vista previa distinta de la ficha (${theme}/${forced}): ${JSON.stringify(diff)}`)
          await athlete.close()
        }
        await close(page)
        if (tag === 'movil-light') report.push('v1 real: abre con «≈ 13 km (previsto) · ≈ 1 h 10 min», indicaciones y pulso; guarda la indicación y el previsto')
        if (desktop) report.push(`vista previa = ficha del atleta de la fila guardada, píxel a píxel (página en ${theme}, componente en claro y oscuro)`)
      }

      // 6. Errores junto al paso y foco allí
      {
        const page = await open(`theme=${theme}`, viewport)
        await editor(page).getByRole('button', { name: 'Series', exact: true }).click()
        await settle(page)
        const panel = await openStep(page, '1 km', desktop)
        await panel.getByLabel('Distancia en kilómetros').fill('')
        await closeStep(page, desktop, 'Falta la distancia')
        await clickSave(page)
        await settle(page)
        const message = 'Este paso necesita cuánto dura: distancia, tiempo o libre.'
        assert.ok(await editor(page).getByText(message).count() > 0, 'falta el error junto al paso')
        const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-invalid'))
        assert.equal(focused, 'true', 'el foco no va al paso con el error')
        assert.equal(await page.evaluate(() => window.__cardioSaves ?? 0), 0)
        await shot(page, `error-${tag}`)
        await close(page)
        if (tag === 'movil-light') report.push('errores: el mensaje sale en el paso, el foco va allí y no se guarda')
      }

      // 8. Simulación Hyrox Open mujer: 16 pasos con sus cargas, estaciones como ejercicios y Pro
      {
        const page = await open(`theme=${theme}`, viewport)
        await editor(page).getByRole('button', { name: /Híbrido/ }).click()
        await editor(page).getByRole('button', { name: 'Simulación Hyrox', exact: true }).click()
        await settle(page)
        assert.equal(await editor(page).getByLabel('Nombre').inputValue(), 'Simulación Hyrox (Open)')
        assert.equal(await totals(page).innerText(), '8 km de carrera + 8 estaciones')
        const options = editor(page).locator('[data-hyrox-options]')
        assert.equal(await options.getByRole('button', { name: 'Open', exact: true }).getAttribute('aria-pressed'), 'true')
        assert.equal(await options.getByRole('button', { name: 'Mujer', exact: true }).getAttribute('aria-pressed'), 'true')
        assert.equal(await editor(page).locator('li button[id]').count(), 18)
        for (const line of ['SkiErg · 1000 m', 'Empuje de trineo · 50 m · 102 kg', 'Arrastre de trineo · 50 m · 78 kg', 'Paseo del granjero · 200 m · 2 × 16 kg', 'Zancadas con saco · 100 m · 10 kg', 'Wall balls · 100 rep · 4 kg a 2,7 m']) {
          assert.ok(await editor(page).locator('li button[id]').filter({ hasText: line }).count() === 1, `falta «${line}» en el editor`)
        }
        const text = await previewText(page, desktop)
        assert.match(text, /HYROX · SIMULACIÓN/i)
        assert.match(text, /8 km de carrera \+ 8 estaciones/)
        assert.match(text, /Wall balls · 100 rep · 4 kg a 2,7 m/)
        assert.doesNotMatch(text, /SkiErg · 1 km|Remoergómetro · 1 km/)
        await noHorizontalScroll(page, `hyrox ${tag}`)
        await forbiddenTexts(page, `hyrox ${tag}`)
        await shot(page, `hyrox-open-mujer-${tag}`, { full: true })
        // La hoja (o la fila) de una estación: ejercicio, cantidad, carga y altura
        const panel = await openStep(page, 'Wall balls · 100 rep', desktop)
        assert.equal(await panel.getByRole('combobox', { name: 'Ejercicio' }).inputValue(), 'Wall balls')
        assert.equal(await panel.getByLabel('Altura', { exact: true }).inputValue(), '2,7')
        assert.equal(await panel.getByLabel('Carga', { exact: true }).inputValue(), '4')
        await noHorizontalScroll(page, `estación ${tag}`)
        await shot(page, `estacion-${tag}`)
        await closeStep(page, desktop, 'Wall balls')
        // Pro: el esqueleto sin tocar se rehace con las cargas de Pro mujer
        await options.getByRole('button', { name: 'Pro', exact: true }).click()
        await settle(page)
        assert.equal(await editor(page).getByLabel('Nombre').inputValue(), 'Simulación Hyrox (Pro)')
        assert.ok(await editor(page).locator('li button[id]').filter({ hasText: 'Empuje de trineo · 50 m · 152 kg' }).count() === 1)
        await options.getByRole('button', { name: 'Open', exact: true }).click()
        await settle(page)
        await clickSave(page)
        const { row, payload } = await saved(page)
        assert.equal(payload.sport, 'hybrid')
        assert.equal(row.activity_type, 'Híbrido')
        assert.equal(row.target_distance_km, null)
        assert.equal(row.target_duration_min, null)
        const stations = row.structure.sections.find(section => section.kind === 'main').items.filter(item => item.type === 'station')
        assert.equal(stations.length, 8)
        assert.deepEqual(stations.map(item => item.exercise.catalog_id), ['cat-skierg', 'cat-empuje', 'cat-arrastre', null, 'cat-remo', 'cat-granjero', null, null])
        assert.deepEqual(stations[1].load, { kg: 102 })
        await close(page)
        if (tag === 'movil-light') report.push('Hyrox Open mujer: 16 pasos con cargas 102/78/2 × 16/10/4 kg a 2,7 m, enlazados con el catálogo los que existen; Pro rehace el esqueleto; se guarda sin totales')
      }

      // 9. Estación: buscar en el catálogo por alias y elegir; nombre libre si no está
      {
        const page = await open(`theme=${theme}`, viewport)
        await editor(page).getByRole('button', { name: /Híbrido/ }).click()
        await editor(page).getByRole('button', { name: /^Técnica/ }).click()
        await settle(page)
        const panel = await openStep(page, 'Falta el ejercicio', desktop)
        const search = panel.getByRole('combobox', { name: 'Ejercicio' })
        await search.fill('rower')
        await settle(page)
        const option = panel.getByRole('option', { name: /Remoergómetro/ })
        assert.equal(await option.count(), 1)
        await shot(page, `buscador-${tag}`)
        await option.click()
        await settle(page)
        assert.equal(await search.inputValue(), 'Remoergómetro')
        assert.ok(await panel.getByText('Está en el catálogo de ejercicios.').count() > 0)
        await closeStep(page, desktop, 'Remoergómetro')
        await clickSave(page)
        const { row } = await saved(page)
        const station = row.structure.sections[0].items[0].items[0]
        assert.deepEqual(station.exercise, { name: 'Remoergómetro', catalog_id: 'cat-remo' })
        await close(page)
        if (tag === 'movil-light') report.push('estación: «rower» encuentra Remoergómetro por alias y guarda su catalog_id')
      }

      // 10. EMOM alternando y EMOM con todo en el minuto
      {
        const page = await open(`theme=${theme}`, viewport)
        await editor(page).getByRole('button', { name: /Híbrido/ }).click()
        await editor(page).getByRole('button', { name: 'Empezar desde…' }).click()
        await page.getByRole('menuitem', { name: 'EMOM 12 min' }).click()
        await settle(page)
        assert.equal(await editor(page).getByLabel('Nombre').inputValue(), 'EMOM 12 min')
        assert.equal(await totals(page).innerText(), '3 estaciones · 25 min')
        assert.ok(await editor(page).getByText('= 12 min', { exact: true }).count() === 1)
        assert.ok(await editor(page).locator('li button[id]').filter({ hasText: /^Min 1/ }).count() === 1)
        assert.ok(await editor(page).locator('li button[id]').filter({ hasText: /^Min 2/ }).count() === 1)
        let text = await previewText(page, desktop)
        assert.match(text, /EMOM 12 min · un ejercicio por minuto:/)
        await noHorizontalScroll(page, `emom ${tag}`)
        await shot(page, `emom-alternando-${tag}`, { full: true })
        await editor(page).getByRole('button', { name: 'Todos dentro del mismo minuto' }).click()
        await settle(page)
        assert.equal(await editor(page).getByLabel('Nombre').inputValue(), 'EMOM 6 min')
        assert.equal(await totals(page).innerText(), '3 estaciones · 19 min')
        assert.ok(await editor(page).getByText('= 6 min', { exact: true }).count() === 1)
        assert.equal(await editor(page).locator('li button[id]').filter({ hasText: /^Min 1/ }).count(), 0)
        text = await previewText(page, desktop)
        assert.match(text, /EMOM 6 min · cada minuto:/)
        await noHorizontalScroll(page, `emom minuto ${tag}`)
        await forbiddenTexts(page, `emom ${tag}`)
        await shot(page, `emom-minuto-${tag}`, { full: true })
        await clickSave(page)
        const { row } = await saved(page)
        const emom = row.structure.sections.find(section => section.kind === 'main').items[0]
        assert.equal(emom.format, 'emom')
        assert.equal(emom.interval_scope, 'round')
        assert.equal(row.target_duration_min, 19)
        await close(page)
        if (tag === 'movil-light') report.push('EMOM: alternando «= 12 min» y 25 min en total; con todo en el minuto «= 6 min» y 19 min; se guarda con interval_scope')
      }

      // 11. AMRAP
      {
        const page = await open(`theme=${theme}`, viewport)
        await editor(page).getByRole('button', { name: /Híbrido/ }).click()
        await editor(page).getByRole('button', { name: 'Empezar desde…' }).click()
        await page.getByRole('menuitem', { name: 'AMRAP 20 min' }).click()
        await settle(page)
        assert.equal(await editor(page).getByLabel('Nombre').inputValue(), 'AMRAP 20 min')
        assert.equal(await totals(page).innerText(), '2 estaciones · 35 min')
        const text = await previewText(page, desktop)
        assert.match(text, /AMRAP 20 min · máximo de rondas:/)
        assert.match(text, /Empuje de trineo · 25 m · 102 kg/)
        await noHorizontalScroll(page, `amrap ${tag}`)
        await shot(page, `amrap-${tag}`, { full: true })
        await close(page)
        if (tag === 'movil-light') report.push('AMRAP 20 min: «2 estaciones · 35 min» y «máximo de rondas» en la vista del atleta')
      }

      // 7. Otro: nombre obligatorio
      {
        const page = await open(`theme=${theme}`, viewport)
        await editor(page).getByRole('button', { name: 'Otro', exact: true }).first().click()
        await clickSave(page)
        await settle(page)
        assert.ok(await editor(page).getByText('Escribe el nombre de la sesión (pádel, elíptica…).').count() > 0)
        await editor(page).getByLabel('Nombre').fill('Pádel')
        await clickSave(page)
        const { row } = await saved(page)
        assert.equal(row.activity_type, 'Pádel')
        await close(page)
      }
    }
  }

  // Ids del DOM únicos con el editor abierto
  {
    const page = await open('fixture=v2%3Aseries-2x5x400', DESKTOP)
    assert.equal(await page.evaluate(() => {
      const ids = [...document.querySelectorAll('[id]')].map(element => element.id)
      return new Set(ids).size === ids.length
    }), true, 'ids repetidos')
    await close(page)
  }

  // Con la simulación Hyrox (16 pasos y más) no hay retraso al escribir: filas memorizadas
  {
    const page = await open('fixture=v2%3Ahyrox-simulacion', MOBILE)
    const field = editor(page).getByLabel('Indicaciones para el atleta')
    await field.click()
    const started = Date.now()
    await field.pressSequentially('Ritmo de carrera constante y pasos cortos en el trineo.', { delay: 0 })
    const perKey = (Date.now() - started) / 55
    assert.ok(perKey < 60, `escribir va lento: ${perKey.toFixed(1)} ms por tecla`)
    report.push(`Hyrox: ${perKey.toFixed(1)} ms por tecla al escribir las indicaciones (móvil)`)
    await close(page)
  }

  // Con la simulación recién creada en escritorio, escribir en una estación abierta tampoco va lento
  {
    const page = await open('theme=light', DESKTOP)
    await editor(page).getByRole('button', { name: /Híbrido/ }).click()
    await editor(page).getByRole('button', { name: 'Simulación Hyrox', exact: true }).click()
    await settle(page)
    const panel = await openStep(page, 'Burpees con salto largo', true)
    const search = panel.getByRole('combobox', { name: 'Ejercicio' })
    await search.fill('')
    const started = Date.now()
    await search.pressSequentially('Burpees con salto largo', { delay: 0 })
    const perKey = (Date.now() - started) / 23
    assert.ok(perKey < 60, `escribir en la estación va lento: ${perKey.toFixed(1)} ms por tecla`)
    report.push(`Hyrox: ${perKey.toFixed(1)} ms por tecla al escribir el ejercicio de una estación (escritorio)`)
    await close(page)
  }

  assert.deepEqual(errors, [])
  console.log(report.join('\n'))
  console.log(`Sin scroll horizontal a 375 px ni en escritorio, en claro y en oscuro. Capturas en ${shots}`)
} finally {
  await browser.close()
  server.close()
}
