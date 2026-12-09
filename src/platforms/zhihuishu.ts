import type { Locator, Page } from 'playwright'
import { LoggerManager } from '../runtime/LoggerManager'
import { ConfigManager } from '../runtime/ConfigManager'
import type { PlatformAdapter, QrCodeLoginOptions } from './types'
import {
  describeQrCode,
  detectCaptcha,
  presentQrCode,
  readPageError,
  waitForLoginResult,
  waitForQrCodeLogin,
} from './shared'

const LOGIN_URL = 'https://login.zhihuishu.com/?origin=zhs'
const HOME_URL = 'https://onlineweb.zhihuishu.com/onlinestuh5'

const ACCOUNT_INPUT =
  'input[name="mobile"], input[placeholder*="手机号"], input[placeholder*="用户名"]'

const QR_SELECTORS = [
  '.app-qrcode-wrapper .qrcode-box img',
  '.qrcode-box img',
  'img[src^="data:image"]',
  '.app-qrcode-wrapper img',
]

async function openLoginPage(page: Page) {
  await page.goto(LOGIN_URL, {
    waitUntil: 'domcontentloaded',
    timeout: 60 * 1000,
  })
  await page.waitForTimeout(1500)
}

/** 页面上有多个 tab 时, 切到目标 tab */
async function switchTab(page: Page, keywords: RegExp) {
  const candidates = [
    '.el-tabs__item',
    '[class*="tab"]',
    '[role="tab"]',
  ]
  for (const selector of candidates) {
    try {
      const items = page.locator(selector)
      const count = await items.count()
      for (let i = 0; i < count; i++) {
        const item = items.nth(i)
        const text = (await item.textContent({ timeout: 800 })) ?? ''
        if (!keywords.test(text)) continue
        if (!(await item.isVisible())) continue
        await item.click({ timeout: 3000 })
        await page.waitForTimeout(800)
        return true
      }
    }
    catch {}
  }
  return false
}

/** 勾选用户协议, 没勾的话点登录通常会直接失败 */
async function acceptAgreement(page: Page) {
  try {
    // 真实的 input 是 opacity:0 的, 直接点会报"元素在视口外", 要点它的外壳
    const wrappers = page.locator(
      '.el-checkbox:has(input[type="checkbox"]), label:has(input[type="checkbox"])',
    )
    const count = await wrappers.count()
    for (let i = 0; i < count; i++) {
      const wrapper = wrappers.nth(i)
      const box = wrapper.locator('input[type="checkbox"]').first()
      const checked = await box.isChecked().catch(() => true)
      if (checked) continue

      await wrapper.click({ timeout: 3000 }).catch(async () => {
        await box.check({ force: true, timeout: 2000 }).catch(() => null)
      })
      await page.waitForTimeout(300)
    }
  }
  catch {}
}

async function ensurePasswordForm(page: Page) {
  const passwordInput = page.locator('input[type="password"]').first()
  if ((await passwordInput.count()) > 0 && (await passwordInput.isVisible())) {
    return passwordInput
  }

  await switchTab(page, /密码|账号/)
  await page.waitForTimeout(500)
  return page.locator('input[type="password"]').first()
}

/**
 * 智慧树的登录按钮不是 <button>, 而是一个 div:
 *   div.primary.large.base-button-component.btn-block__grandient_login
 * 所以按"按钮的样子"从宽匹配, 找不到就退化成回车提交
 */
const SUBMIT_SELECTORS = [
  // 真实页面上的登录按钮, 注意要精确匹配: 同页还有"通过机构登录"/"通过微信登录"
  '.base-button-component:text-is("登录")',
  'div[class*="btn"]:text-is("登录")',
  'button:text-is("登录")',
  'button:has-text("登 录")',
  'form button.el-button--primary',
  '.el-form button.el-button--primary',
]

async function submit(page: Page, passwordInput: Locator) {
  for (const selector of SUBMIT_SELECTORS) {
    try {
      const candidate = page.locator(selector).first()
      if ((await candidate.count()) === 0) continue
      if (!(await candidate.isVisible())) continue
      await candidate.click({ timeout: 5000 })
      return
    }
    catch {}
  }

  // 有些版本没给按钮绑点击, 回车也能提交
  await passwordInput.press('Enter').catch(() => null)
  if (await page.locator(SUBMIT_SELECTORS.join(', ')).count() === 0) {
    throw new Error('没有找到智慧树的登录按钮, 页面结构可能变了')
  }
}

export const zhihuishiAdapter: PlatformAdapter = {
  id: 'zhihuishu',
  name: '智慧树 / 知到',
  loginUrl: LOGIN_URL,
  homeUrl: HOME_URL,

  isLoginPage(url) {
    try {
      const host = new URL(url).hostname
      return host.startsWith('login.') || host.startsWith('passport.')
    }
    catch {
      return true
    }
  },

  isLoggedIn(url) {
    try {
      return (
        !this.isLoginPage(url)
        && /zhihuishu\.com$/.test(new URL(url).hostname)
      )
    }
    catch {
      return false
    }
  },

  async loginWithPassword(page, credentials) {
    await openLoginPage(page)

    const passwordInput = await ensurePasswordForm(page)
    await passwordInput.waitFor({ state: 'visible', timeout: 15000 })

    const accountInput = page.locator(ACCOUNT_INPUT).first()
    await accountInput.waitFor({ state: 'visible', timeout: 15000 })
    await accountInput.fill(credentials.account)
    await passwordInput.fill(credentials.password)

    await acceptAgreement(page)
    await submit(page, passwordInput)

    await page.waitForTimeout(2000)

    const captcha = await detectCaptcha(page)
    if (captcha) {
      if (ConfigManager.Instance.launchOption.headless) {
        throw new Error(
          '智慧树触发了人机验证, 请用 -s 打开浏览器窗口后重试(需要手动完成验证)',
        )
      }
      await LoggerManager.Instance.warn(
        '智慧树触发了人机验证, 请在浏览器窗口里手动完成, 程序会等你最多两分钟',
      )
      await page
        .waitForURL((url) => !this.isLoginPage(url.href), {
          timeout: 120 * 1000,
        })
        .catch(() => null)
      if (this.isLoginPage(page.url())) {
        throw new Error('人机验证未完成, 登录失败')
      }
      LoggerManager.Instance.start('登录成功, 正在保存会话状态...')
      return
    }

    const result = await waitForLoginResult(page, this, 90 * 1000)

    if (result === 'timeout') {
      const error = await readPageError(page)
      throw new Error(
        `登录响应超时, 请检查账号密码${error ? `: ${error}` : ''}`,
      )
    }

    if (typeof result === 'object' && result.type === 'error') {
      throw new Error(`登录失败: ${result.error}`)
    }

    LoggerManager.Instance.start('登录成功, 正在保存会话状态...')
  },

  async loginWithQrCode(page, options: QrCodeLoginOptions) {
    await openLoginPage(page)

    // 默认可能是账号密码 tab, 先想办法切到扫码
    let qrCode = await presentQrCode(
      page,
      options.savePath,
      QR_SELECTORS,
    )
    if (!qrCode.saved && !qrCode.shown) {
      await switchTab(page, /扫码|二维码/)
      await page.waitForTimeout(800)
      qrCode = await presentQrCode(
        page,
        options.savePath,
        QR_SELECTORS,
      )
    }

    if (!qrCode.saved && !qrCode.shown) {
      throw new Error(
        '没有在智慧树登录页找到二维码, 页面结构可能变了',
      )
    }

    await LoggerManager.Instance.success(
      `${describeQrCode(qrCode, options.savePath)} , 请用知到APP扫码登录`,
    )

    await waitForQrCodeLogin(page, this, options.timeout)

    LoggerManager.Instance.success('扫码成功, 正在确认登录...')
  },
}
