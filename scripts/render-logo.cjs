// Rasterizes the logo into every icon PNG, each at its own size. Run with `npm run regen:logo`.
const { app, BrowserWindow } = require('electron')
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')

const root = path.dirname(__dirname)
const FULL = 'meow-coding-logo.svg'
// Fewer details, for places where the full mark would blur.
const SMALL = 'meow-coding-logo-small.svg'
const ICONS = [
  ['meow-coding-logo.png', 1024, FULL],
  ...[48, 64, 128, 256, 512].map(size => [`build/icons/${size}x${size}.png`, size, FULL]),
  ...[16, 24, 32].map(size => [`build/icons/${size}x${size}.png`, size, SMALL]),
  ['resources/tray-icon.png', 32, SMALL],
  ['src/renderer/src/assets/logo-mark.png', 64, SMALL]
]

function draw(svg, size) {
  return new Promise((resolve, reject) => {
    const image = new Image(size, size)
    image.onload = () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size })
      canvas.getContext('2d').drawImage(image, 0, 0, size, size)
      resolve(canvas.toDataURL('image/png').split(',')[1])
    }
    image.onerror = () => reject(new Error('the SVG could not be read'))
    image.src = `data:image/svg+xml,${encodeURIComponent(svg.replace('<svg ', `<svg width="${size}" height="${size}" `))}`
  })
}

app.setPath('userData', mkdtempSync(path.join(tmpdir(), 'meow-logo-')))
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadURL('data:text/html,')
  for (const [file, size, source] of ICONS) {
    const svg = readFileSync(path.join(root, source), 'utf8')
    const png = await win.webContents.executeJavaScript(`(${draw})(${JSON.stringify(svg)}, ${size})`)
    writeFileSync(path.join(root, file), Buffer.from(png, 'base64'))
    console.log(`${file} (${size}px, ${source})`)
  }
  app.exit(0)
}).catch(err => {
  console.error(err)
  app.exit(1)
})
