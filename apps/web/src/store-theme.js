import { ZANQELA_THEME } from '@noor/catalog/theme'

const root = document.documentElement
const { colors, motion } = ZANQELA_THEME

for (const [name, value] of Object.entries(colors)) {
  const cssName = name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase())
  root.style.setProperty(`--zq-${cssName}`, value)
}

for (const name of ['fast', 'screen', 'hero']) {
  root.style.setProperty(`--zq-motion-${name}`, `${motion[name]}ms`)
}
root.style.setProperty('--zq-motion-ease', `cubic-bezier(${motion.easing.join(', ')})`)
root.style.setProperty('--zq-press-scale', motion.pressScale)
document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colors.primary)
