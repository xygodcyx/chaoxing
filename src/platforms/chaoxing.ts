import * as p from '@clack/prompts'
import type { Page } from 'playwright'
import { LoggerManager } from '../runtime/LoggerManager'
import type {
  LoginCredentials,
  PlatformAdapter,
  QrCodeLoginOptions,
} from './types'
import { describeQrCode, presentQrCode, waitForQrCodeLogin } from './shared'

const LOGIN_URL = 'https://passport2.chaoxing.com/login'
const HOME_URL = 'https://i.mooc.chaoxing.com/space/index'

const SUCCESS_URL_RE =
  /^https:\/\/i\.mooc\.chaoxing\.com\/space\/index\?.*$/

async function waitForPasswordResult(page: Page) {
  try {
    const result = await Promise.race([
      page
        .waitForSelector('.err-tip', {
          state: 'visible',
          timeout: 10000,
        })
        .then(() => 'error')
        .catch(() => null),
      page
        .waitForURL(SUCCESS_URL_RE, { timeout: 60000 })
        .then(() => 'success')
        .catch(() => null),
    ])

    if (result === 'error') {
      const errTip = await page.locator('.err-tip').textContent()
      throw new Error(
        `登录失败, 请检查原因: ${errTip?.trim()}`,
      )
    }

    if (result === 'success') return

    await page.waitForURL(
      (url) => url.href.includes('i.mooc.chaoxing.com'),
      { timeout: 60000 },
    )
  }
  catch (e: any) {
    if (e?.message?.startsWith('登录失败')) throw e
    throw new Error(
      `登录响应超时, 请检查网络或验证码状态: ${e?.message}`,
    )
  }
}

export const chaoxingAdapter: PlatformAdapter = {
  id: 'chaoxing',
  name: '超星学习通',
  loginUrl: LOGIN_URL,
  homeUrl: HOME_URL,

  isLoginPage(url) {
    try {
      return new URL(url).hostname.startsWith('passport2.')
    }
    catch {
      return true
    }
  },

  isLoggedIn(url) {
    try {
      return new URL(url).hostname === 'i.mooc.chaoxing.com'
    }
    catch {
      return false
    }
  },

  async loginWithPassword(page, credentials: LoginCredentials) {
    await page.goto(LOGIN_URL)
    await page.waitForLoadState('domcontentloaded')

    await page.getByPlaceholder('手机号/超星号').fill(credentials.account)
    await page.getByPlaceholder('学习通密码').fill(credentials.password)

    await page.getByRole('button', { name: '登录' }).click()

    await waitForPasswordResult(page)

    LoggerManager.Instance.start('登录成功, 正在保存会话状态...')
  },

  async loginWithVerification(page, account) {
    await page.goto(`${LOGIN_URL}?loginType=2`)
    await page.waitForLoadState('domcontentloaded')

    await page.getByPlaceholder('手机号码').fill(account)
    await page.getByRole('link', { name: '获取验证码' }).click()

    const code = (await p.password({
      message: '验证码',
    })) as string
    await page.getByPlaceholder('验证码').fill(code)

    await page.getByRole('button', { name: '登录' }).click()

    await waitForPasswordResult(page)

    LoggerManager.Instance.start('登录成功, 正在保存会话状态...')
  },

  async loginWithQrCode(page, options: QrCodeLoginOptions) {
    await page.goto(LOGIN_URL)
    await page.waitForLoadState('domcontentloaded')

    const qrCode = await presentQrCode(page, options.savePath, [
      '.g_code img',
      '#qrCode img',
      'img[src*="qrcode"]',
      'img',
    ])

    if (!qrCode.saved && !qrCode.shown) {
      throw new Error('没有在超星登录页找到二维码')
    }

    await LoggerManager.Instance.success(
      `${describeQrCode(qrCode, options.savePath)} , 请在三分钟内扫描二维码`,
    )

    await waitForQrCodeLogin(page, this, options.timeout)

    LoggerManager.Instance.success('扫描成功, 请确认登录')
  },
}
