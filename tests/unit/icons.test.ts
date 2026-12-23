import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import * as icons from '../../src/renderer/src/components/icons'

const SRC = resolve(__dirname, '../../src/renderer/src')

describe('icon set', () => {
  it.each(Object.entries(icons))('%s renders on the 24 grid with drawable paths', (_name, Icon) => {
    const html = renderToStaticMarkup(createElement(Icon, { size: 14 }))
    expect(html).toContain('viewBox="0 0 24 24"')
    expect(html).toContain('width="14"')
    expect(html).toMatch(/<(path|circle) /)
    expect(html).not.toMatch(/NaN|undefined/)
  })

  it('is the only place that imports lucide-react', () => {
    const offenders = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .filter(file => /\.tsx?$/.test(file) && !/components[\\/]icons\.ts$/.test(file))
      .filter(file => readFileSync(join(SRC, file), 'utf8').includes("from 'lucide-react'"))
    expect(offenders).toEqual([])
  })
})
