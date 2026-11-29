import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// Estas piezas de Radix guardan un estado común de la página: quién la bloquea,
// dónde está el foco o cuántas ventanas hay abiertas. Si hay dos copias instaladas,
// cada una lleva su cuenta. Así, un menú «⋯» que abre una confirmación deja el
// body con pointer-events: none y la pantalla no responde hasta recargar.
// Pasó desde NXT-141, cuando @radix-ui/react-dialog subió a 1.3.1.
const SHARED_STATE_PACKAGES = [
    '@radix-ui/react-dismissable-layer',
    '@radix-ui/react-focus-scope',
    '@radix-ui/react-focus-guards',
    '@radix-ui/react-dialog',
    'aria-hidden',
    'react-remove-scroll',
]

const root = fileURLToPath(new URL('..', import.meta.url))
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))

for (const name of SHARED_STATE_PACKAGES) {
    test(`${name} está instalado una sola vez`, () => {
        const copies = Object.entries(lock.packages)
            .filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`))
            .map(([path, info]) => `${path} (${info.version})`)

        assert.equal(
            copies.length,
            1,
            `Hay ${copies.length} copias de ${name}; alinea las versiones de Radix para que quede una:\n${copies.join('\n')}`,
        )
    })
}
