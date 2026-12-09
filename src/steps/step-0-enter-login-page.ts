// save-auth
import path from 'path'
import { chromium } from 'playwright'
import { CHAOXING_DIR_URL } from '../consts/index'
import { LoggerManager } from '../runtime/LoggerManager'
import { ConfigManager } from '../runtime/ConfigManager'
import type { AccountTarget } from '../runtime/AccountManager'
import { getAuthStatePathByDir } from '../utils'
import { resolvePlatform } from '../platforms'
import { runLoginFlow } from './login-flow'

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36'

/**
 * 登录入口。
 * 这里只管浏览器的起和收, 怎么登、存到哪交给 runLoginFlow + 平台适配器
 */
export async function enterLoginPage(
  target: AccountTarget,
  platformId?: string,
) {
  const platform = resolvePlatform(platformId)
  const authPath = getAuthStatePathByDir(target.hash, platform.id)
  const qrSavePath = path.resolve(
    CHAOXING_DIR_URL,
    target.hash,
    `${Date.now().toString()}.png`,
  )

  const browser = await chromium.launch(
    ConfigManager.Instance.launchOption,
  )
  const context = await browser.newContext({
    userAgent: USER_AGENT,
  })
  const page = await context.newPage()

  try {
    await runLoginFlow(page, platform, {
      phone: target.account,
      hash: target.hash,
      label: target.label,
      qrSavePath,
      authPath,
    })
  }
  catch (error: any) {
    LoggerManager.Instance.error(
      `登录失败: ${error.message}`,
      error,
    )
  }
  finally {
    await browser.close()
  }
}
