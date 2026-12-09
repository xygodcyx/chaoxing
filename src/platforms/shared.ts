import fs from 'fs/promises'
import path from 'path'
import type { Page } from 'playwright'
import { LoggerManager } from '../runtime/LoggerManager'
import { showQrCodeInTerminal } from '../utils/qrTerminal'
import type { PlatformAdapter } from './types'

const ACCOUNT_NAME_SELECTORS = [
  '[class*="user-name"]',
  '[class*="userName"]',
  '[class*="nickName"]',
  '[class*="nick-name"]',
  '.userinfo .name',
  '#nickName',
  '.name-title',
  '.header .name',
]

/**
 * 读到页面上的账号名, 用来给 ls 展示。
 * 找不到就返回空串, 调用方自己用手机号或 hash 兜底
 */
export async function readAccountName(page: Page) {
  for (const selector of ACCOUNT_NAME_SELECTORS) {
    try {
      const loc = page.locator(selector).first()
      if ((await loc.count()) === 0) continue
      if (!(await loc.isVisible())) continue
      const text = ((await loc.textContent({ timeout: 1000 })) || '')
        .trim()
        .replace(/\s+/g, ' ')
      if (text.length < 2 || text.length > 24) continue
      if (/登录|注册|退出|欢迎/.test(text)) continue
      return text
    }
    catch {}
  }
  return ''
}

/** 读页面上第一个可见的错误提示, 没有则返回空串 */
export async function readPageError(page: Page) {
  const selectors = [
    '.el-message--error .el-message__content',
    '.el-message__content',
    '.el-form-item__error',
    '.err-tip',
    '.error-tip',
  ]
  for (const selector of selectors) {
    try {
      const loc = page.locator(selector).first()
      if ((await loc.count()) === 0) continue
      const text = (await loc.textContent({ timeout: 1500 })) ?? ''
      if (text.trim()) return text.trim()
    }
    catch {}
  }
  return ''
}

/** 有没有出现滑块 / 点选类的人机验证 */
export async function detectCaptcha(page: Page) {
  const selectors = [
    '.nc-container',
    '#nc_1_wrapper',
    '.yidun_slider',
    '.yidun_popup',
    '.yidun_panel',
    '.yidun_intelli-tips',
    'iframe[src*="yidun"]',
    '.geetest_panel',
  ]
  for (const selector of selectors) {
    try {
      const loc = page.locator(selector).first()
      if ((await loc.count()) === 0) continue
      // 有些平台会把验证组件预渲染成隐藏状态, 只有真的弹出来才算
      if (await loc.isVisible()) return selector
    }
    catch {}
  }
  return ''
}

/**
 * 等到页面离开登录页。
 * 返回 'success' 表示已跳走, 'error' 表示页面给了错误提示, 'timeout' 表示一直没动静
 */
export async function waitForLoginResult(
  page: Page,
  platform: PlatformAdapter,
  timeout = 60 * 1000,
) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (!platform.isLoginPage(page.url())) return 'success' as const
    const error = await readPageError(page)
    if (error) return { type: 'error' as const, error }
    await page.waitForTimeout(1000)
  }
  return 'timeout' as const
}

/**
 * 保存二维码图片。
 * 优先截元素, 元素找不到时再截整个二维码区域, 保证至少能给用户一张图
 */
export async function saveQrCodeImage(
  page: Page,
  savePath: string,
  selectors: Array<string>,
) {
  await fs.mkdir(path.dirname(savePath), { recursive: true })

  for (const selector of selectors) {
    try {
      const loc = page.locator(selector).first()
      if ((await loc.count()) === 0) continue
      await loc.waitFor({ state: 'visible', timeout: 10000 })
      // 等图片真正解码完, 否则截出来是空白
      await page.waitForTimeout(600)
      await loc.screenshot({ path: savePath })
      return true
    }
    catch {}
  }

  return false
}

/**
 * 把二维码同时投到两个地方: 存一份 PNG 备用, 终端里直接画出来。
 * 终端画不出来(图是跨域的、或者码太大)也不影响流程, 还有文件可以扫
 */
export async function presentQrCode(
  page: Page,
  savePath: string,
  selectors: Array<string>,
) {
  const saved = await saveQrCodeImage(page, savePath, selectors)
  const shown = await showQrCodeInTerminal(page, selectors)
  return { saved, shown }
}

/** 给用户看的一句话: 终端里画出来了就说终端, 只剩文件就说文件路径 */
export function describeQrCode(
  qrCode: { saved: boolean; shown: boolean },
  savePath: string,
) {
  if (qrCode.shown) return '二维码已显示在下方终端'
  return `二维码已保存到 ${savePath}`
}

/**
 * 轮询等待扫码结果。
 * 二维码过期 / 页面报错都会被立刻识别, 不让用户干等满三分钟
 */
export async function waitForQrCodeLogin(
  page: Page,
  platform: PlatformAdapter,
  timeout: number,
) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (!platform.isLoginPage(page.url())) return

    const error = await readPageError(page)
    if (/过期|失效|重新获取|刷新/.test(error)) {
      throw new Error(`二维码已失效, 请重新执行 login: ${error}`)
    }

    try {
      const expired = await page
        .getByText(/二维码[^。]{0,10}(失效|过期)/)
        .count()
      if (expired > 0) {
        throw new Error('二维码已失效, 请重新执行 login')
      }
    }
    catch (e: any) {
      if (e?.message?.includes('二维码已失效')) throw e
    }

    await page.waitForTimeout(2000)
  }

  throw new Error('等待扫码登录超时, 请重新执行 login')
}

/** 登录后回到落地页确认一次, 落回登录页就说明没成功 */
export async function verifyLogin(
  page: Page,
  platform: PlatformAdapter,
) {
  try {
    await page.goto(platform.homeUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 60 * 1000,
    })
    await page.waitForTimeout(2500)
  }
  catch (e: any) {
    LoggerManager.Instance.warn(
      `登录后回访 ${platform.homeUrl} 失败(不影响已保存的会话): ${e?.message}`,
    )
    return
  }

  if (platform.isLoginPage(page.url())) {
    throw new Error(
      `登录未生效, 访问 ${platform.homeUrl} 后被跳回了登录页`,
    )
  }

  LoggerManager.Instance.success(`登录状态校验通过: ${platform.name}`)
}
