import type { Page } from 'playwright'

/**
 * 终端里最多用多少列画二维码。
 * 版本越高的码模块越多, 画到终端里会撑爆屏幕, 超了就只留图片文件
 */
export const QR_TERMINAL_MAX_COLUMNS = 72

/** QR 码的模块数: 版本 1..40, 每升一版多 4 个模块 */
const QR_MODULE_COUNTS = Array.from({ length: 40 }, (_, index) => 21 + index * 4)

/** 7x7 定位图案, 三个角各一个, 用来确认"这确实是二维码"并校准模块大小 */
const FINDER_PATTERN = [
  [1, 1, 1, 1, 1, 1, 1],
  [1, 0, 0, 0, 0, 0, 1],
  [1, 0, 1, 1, 1, 0, 1],
  [1, 0, 1, 1, 1, 0, 1],
  [1, 0, 1, 1, 1, 0, 1],
  [1, 0, 0, 0, 0, 0, 1],
  [1, 1, 1, 1, 1, 1, 1],
]

/** 定位图案的起点: 左上 / 右上 / 左下 (负数表示从 size 往回数) */
const FINDER_ORIGINS = [
  [0, 0],
  [0, -7],
  [-7, 0],
]

const ANSI_RESET = '\x1b[0m'
/** 上下两格都黑 / 都白 */
const CELL_DARK = '\x1b[40m '
const CELL_LIGHT = '\x1b[47m '
/** 上半黑下半白 / 上半白下半黑 */
const CELL_DARK_TOP = '\x1b[30;47m▀'
const CELL_LIGHT_TOP = '\x1b[37;40m▀'

export interface QrImageData {
  width: number
  height: number
  /** RGBA 顺序的像素, 长度 = width * height * 4 */
  data: Array<number>
}

export interface QrMatrix {
  /** 模块数(边长), 一定是奇数 */
  size: number
  /** modules[row][col], true 表示黑色模块 */
  modules: Array<Array<boolean>>
}

interface BinaryImage {
  width: number
  height: number
  dark: Uint8Array
}

/**
 * 把页面上的二维码 <img> 读成像素。
 * 用 naturalWidth/naturalHeight 取原图尺寸, 避免被 CSS 缩放成模糊的小图
 */
export async function readQrImageData(page: Page, selectors: Array<string>) {
  for (const selector of selectors) {
    try {
      const loc = page.locator(selector).first()
      if ((await loc.count()) === 0) continue
      if (!(await loc.isVisible().catch(() => false))) continue

      const image = await loc.evaluate((el) => {
        const img = el as HTMLImageElement
        const width = img.naturalWidth || img.width
        const height = img.naturalHeight || img.height
        if (!width || !height) return null

        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) return null
        context.drawImage(img, 0, 0, width, height)
        const pixels = context.getImageData(0, 0, width, height).data
        return { width, height, data: Array.from(pixels) }
      })

      if (image) return image as QrImageData
    }
    catch {
      // 跨域图片会让 canvas 变脏(getImageData 抛错), 换下一个选择器
    }
  }

  return null
}

/**
 * 从像素里把二维码的模块矩阵抠出来。
 * 不解码内容, 只认结构: 三处定位图案 + 中间的 timing pattern 对得上就算成功
 */
export function extractQrMatrix(image: QrImageData) {
  const binary = binarize(image)
  if (!binary) return null

  const box = darkBounds(binary)
  if (!box) return null

  const boxWidth = box.maxX - box.minX + 1
  const boxHeight = box.maxY - box.minY + 1
  if (boxWidth < 40 || boxHeight < 40) return null

  let best: {
    size: number
    score: number
    x0: number
    y0: number
    scaleX: number
    scaleY: number
  } | null = null

  for (const size of QR_MODULE_COUNTS) {
    const scaleX = boxWidth / size
    const scaleY = boxHeight / size
    // 一个模块至少要有两个像素, 再往上的版本这张图装不下
    if (scaleX < 2 || scaleY < 2) break
    if (Math.abs(scaleX - scaleY) > 0.08 * Math.max(scaleX, scaleY)) continue

    const score = scorePattern(binary, box.minX, box.minY, scaleX, scaleY, size)
    if (!best || score > best.score) {
      best = { size, score, x0: box.minX, y0: box.minY, scaleX, scaleY }
    }
  }

  if (!best || best.score < 0.95) return null

  const modules: Array<Array<boolean>> = []
  for (let row = 0; row < best.size; row++) {
    const line: Array<boolean> = []
    for (let col = 0; col < best.size; col++) {
      line.push(sampleModule(binary, best.x0, best.y0, best.scaleX, best.scaleY, row, col) === 1)
    }
    modules.push(line)
  }

  return { size: best.size, modules } as QrMatrix
}

/**
 * 把矩阵画成终端字符画。
 * 用半块字符 + 显式黑白背景色, 不管终端是深色还是浅色主题都能扫
 */
export function renderQrMatrix(
  matrix: QrMatrix,
  maxColumns = QR_TERMINAL_MAX_COLUMNS,
) {
  const { size, modules } = matrix
  const quietZone = 2
  const columns = size + quietZone * 2

  if (columns > maxColumns) return null

  const blank = `${CELL_LIGHT.repeat(columns)}${ANSI_RESET}`
  const lines: Array<string> = [blank]

  for (let row = 0; row < size; row += 2) {
    let line = CELL_LIGHT.repeat(quietZone)

    for (let col = 0; col < size; col++) {
      const top = modules[row][col]
      const bottom = row + 1 < size ? modules[row + 1][col] : false

      if (top && bottom) line += CELL_DARK
      else if (!top && !bottom) line += CELL_LIGHT
      else if (top) line += CELL_DARK_TOP
      else line += CELL_LIGHT_TOP
    }

    line += `${CELL_LIGHT.repeat(quietZone)}${ANSI_RESET}`
    lines.push(line)
  }

  lines.push(blank)

  return `${lines.join('\n')}\n`
}

/**
 * 在终端里直接把二维码画出来。
 * 图片是 data URI、或者和登录页同源时都能读; 读不到就返回 false, 调用方退回用文件
 */
export async function showQrCodeInTerminal(page: Page, selectors: Array<string>) {
  const image = await readQrImageData(page, selectors)
  if (!image) return false

  const matrix = extractQrMatrix(image)
  if (!matrix) return false

  // 再按终端实际的宽度收一次, 免得自动换行把码撕成两半
  const terminalColumns = process.stdout.columns || 80
  const art = renderQrMatrix(matrix, Math.min(QR_TERMINAL_MAX_COLUMNS, terminalColumns - 1))
  if (!art) return false

  process.stdout.write(`\n${art}\n`)
  return true
}

function binarize(image: QrImageData): BinaryImage | null {
  const { width, height, data } = image
  if (!width || !height) return null
  if (data.length < width * height * 4) return null

  const total = width * height
  const dark = new Uint8Array(total)
  let darkCount = 0

  for (let i = 0; i < total; i++) {
    const offset = i * 4
    // 透明当白底
    if (data[offset + 3] === 0) continue
    const luma = 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2]
    if (luma < 128) {
      dark[i] = 1
      darkCount++
    }
  }

  if (darkCount === 0 || darkCount === total) return null
  return { width, height, dark }
}

/**
 * 暗像素的外包围盒就是二维码本身的边界:
 * 三个定位图案分别贴着左上、右上、左下, 所以四条边都一定有黑模块
 */
function darkBounds(binary: BinaryImage) {
  const { width, height, dark } = binary
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!dark[y * width + x]) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }

  if (maxX < 0 || maxY < 0) return null
  return { minX, minY, maxX, maxY }
}

function scorePattern(
  binary: BinaryImage,
  x0: number,
  y0: number,
  scaleX: number,
  scaleY: number,
  size: number,
) {
  let matched = 0
  let total = 0

  for (const [rowOrigin, colOrigin] of FINDER_ORIGINS) {
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 7; col++) {
        const moduleRow = rowOrigin >= 0 ? rowOrigin + row : size + rowOrigin + row
        const moduleCol = colOrigin >= 0 ? colOrigin + col : size + colOrigin + col
        total++
        if (sampleModule(binary, x0, y0, scaleX, scaleY, moduleRow, moduleCol) === FINDER_PATTERN[row][col]) {
          matched++
        }
      }
    }
  }

  // timing pattern: 第 6 行从第 8 列开始黑白相间
  for (let col = 8; col <= size - 9; col++) {
    total++
    const expected = (col - 8) % 2 === 0 ? 1 : 0
    if (sampleModule(binary, x0, y0, scaleX, scaleY, 6, col) === expected) matched++
  }

  return total === 0 ? 0 : matched / total
}

/** 取模块中心的多数像素, 抵消抗锯齿和 1px 的边界误差 */
function sampleModule(
  binary: BinaryImage,
  x0: number,
  y0: number,
  scaleX: number,
  scaleY: number,
  row: number,
  col: number,
) {
  const centerX = x0 + (col + 0.5) * scaleX
  const centerY = y0 + (row + 0.5) * scaleY
  const radius = Math.max(1, Math.floor(Math.min(scaleX, scaleY) / 4))

  let darkCount = 0
  let count = 0

  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = Math.round(centerX + dx)
      const y = Math.round(centerY + dy)
      if (x < 0 || y < 0 || x >= binary.width || y >= binary.height) continue
      count++
      if (binary.dark[y * binary.width + x]) darkCount++
    }
  }

  return count > 0 && darkCount * 2 >= count ? 1 : 0
}
