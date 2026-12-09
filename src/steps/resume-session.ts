import fs from 'fs/promises'
import type { Page } from 'playwright'
import type { PlatformAdapter } from '../platforms/types'
import { LoggerManager } from '../runtime/LoggerManager'
import { isFileExist } from '../utils'

interface StorageStateFile {
  cookies?: Array<any>
  origins?: Array<{
    origin: string
    localStorage?: Array<{ name: string, value: string }>
  }>
}

/**
 * 用已经保存下来的登录状态直接打开平台首页, 不再走登录流程。
 *
 * 返回 true 表示凭证还有效、页面已经停在首页;
 * 返回 false 表示没有凭证或者凭证过期, 交给调用方决定要不要重新登录
 */
export async function resumeSession(
  page: Page,
  platform: PlatformAdapter,
  authPath: string,
) {
  if (!(await isFileExist(authPath))) return false

  let state: StorageStateFile
  try {
    state = JSON.parse(await fs.readFile(authPath, 'utf-8'))
  }
  catch {
    LoggerManager.Instance.warn(`读取登录状态失败: ${authPath}`)
    return false
  }

  const context = page.context()

  if (state.cookies?.length) {
    await context.addCookies(state.cookies).catch((e: any) => {
      LoggerManager.Instance.warn(`写入 Cookie 失败: ${e?.message}`)
    })
  }

  // localStorage 只能在页面里写, 用 init script 在每次导航前补上
  const origins = state.origins ?? []
  if (origins.length > 0) {
    await page.addInitScript((items: typeof origins) => {
      for (const item of items) {
        if (location.origin !== item.origin) continue
        for (const entry of item.localStorage ?? []) {
          try {
            localStorage.setItem(entry.name, entry.value)
          }
          catch {}
        }
      }
    }, origins)
  }

  try {
    await page.goto(platform.homeUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 60 * 1000,
    })
    await page.waitForTimeout(2500)
  }
  catch (e: any) {
    LoggerManager.Instance.warn(
      `打开 ${platform.homeUrl} 失败: ${e?.message}`,
    )
    return false
  }

  if (platform.isLoginPage(page.url())) {
    LoggerManager.Instance.warn(
      `${platform.name} 的登录状态已经失效了, 需要重新登录一次`,
    )
    return false
  }

  return true
}
