import fs from 'fs/promises'
import path from 'path'
import { spawn } from 'child_process'
import { chromium } from 'playwright'
import type { Browser } from 'playwright'

export interface DetachedBrowserOptions {
  /** 浏览器自己的用户目录, Cookie / 登录态都存在这里 */
  userDataDir: string
  /** 用无头模式跑, 默认关掉 (debug 模式就是要看得见) */
  headless?: boolean
}

export interface DetachedBrowserHandle {
  browser: Browser
  /** CDP 地址, 形如 http://127.0.0.1:12345 */
  endpoint: string
  /** 这次是不是新起的浏览器进程 */
  launched: boolean
  processId: number | null
}

/** 浏览器冷启动 + 连上去, 一般两三秒, 留够 30 秒的余量 */
const CONNECT_TIMEOUT = 30 * 1000
const PORT_FILE_NAME = 'DevToolsActivePort'

/**
 * 起一个"不归 Playwright 管"的浏览器, 然后通过 CDP 连上去。
 *
 * 关键点: 进程是 detached 起的, 我们断开连接或者进程退出, 浏览器都还活着。
 * 所以 debug 模式下登录完就能把窗口直接交给用户, 而不是关掉。
 * 同一个 profile 已经有窗口在跑时, 直接复用, 不再开第二个。
 */
export async function connectOrLaunchBrowser(
  options: DetachedBrowserOptions,
): Promise<DetachedBrowserHandle> {
  const { userDataDir } = options
  await fs.mkdir(userDataDir, { recursive: true })

  const portFile = path.join(userDataDir, PORT_FILE_NAME)

  const existing = await readEndpoint(portFile)
  if (existing && (await isEndpointAlive(existing))) {
    const browser = await chromium.connectOverCDP(existing)
    return { browser, endpoint: existing, launched: false, processId: null }
  }

  // 端口文件可能是上次崩掉时留下的, 不清掉会连到不存在的端口
  await fs.rm(portFile, { force: true })

  const child = spawn(chromium.executablePath(), buildArgs(userDataDir, options.headless), {
    detached: true,
    stdio: 'ignore',
  })
  child.unref()

  const endpoint = await waitForEndpoint(portFile, CONNECT_TIMEOUT)
  if (!endpoint) {
    throw new Error(
      `浏览器启动超时, 检查一下 ${userDataDir} 是不是被别的窗口占着`,
    )
  }

  const browser = await chromium.connectOverCDP(endpoint)
  return { browser, endpoint, launched: true, processId: child.pid ?? null }
}

function buildArgs(userDataDir: string, headless?: boolean) {
  const args = [
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    // Chromium 111 之后默认拒绝外来 WS 连接, 不放开会连不上
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    // 去掉自动化标记, 少被风控盯上
    '--disable-blink-features=AutomationControlled',
  ]

  if (headless) args.push('--headless=new')
  return args
}

async function readEndpoint(portFile: string) {
  try {
    const content = await fs.readFile(portFile, 'utf-8')
    const port = Number(content.split('\n')[0]?.trim())
    if (!Number.isInteger(port) || port <= 0) return ''
    return `http://127.0.0.1:${port}`
  }
  catch {
    return ''
  }
}

async function waitForEndpoint(portFile: string, timeout: number) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const endpoint = await readEndpoint(portFile)
    if (endpoint && (await isEndpointAlive(endpoint))) return endpoint
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  return ''
}

async function isEndpointAlive(endpoint: string) {
  try {
    const response = await fetch(`${endpoint}/json/version`, {
      signal: AbortSignal.timeout(1500),
    })
    return response.ok
  }
  catch {
    return false
  }
}
