import * as p from '@clack/prompts'
import path from 'path'
import type { Browser, Page } from 'playwright'
import { CHAOXING_DIR_URL } from '../consts/index'
import { CACHE_KEY_ENUM } from '../enum'
import { listPlatformNames, resolvePlatform } from '../platforms'
import type { PlatformAdapter } from '../platforms/types'
import type { AccountTarget } from '../runtime/AccountManager'
import {
  pickAccount,
  resolveAccountTarget,
} from '../runtime/AccountManager'
import { CacheManager } from '../runtime/CacheManager'
import { ConfigManager } from '../runtime/ConfigManager'
import { DataManager } from '../runtime/DataManager'
import { LoggerManager } from '../runtime/LoggerManager'
import { connectOrLaunchBrowser } from '../runtime/detachedBrowser'
import { runLoginFlow } from '../steps/login-flow'
import { resumeSession } from '../steps/resume-session'
import type { CommandDebug } from '../types/index'
import { getAuthStatePathByDir } from '../utils'
import { registerCommand } from './index'

export function registerDebugCommand() {
  registerCommand<CommandDebug>(
    'debug',
    '只登录, 登完把浏览器原样留给你(不接管、不关闭)',
    [
      {
        short: 'p',
        long: 'phone',
        type: 'string...',
        description:
          '手机号或 chaoxing ls 里的 hash, 可以传多个, 也可以逗号分隔',
      },
      {
        short: 'i',
        long: 'index',
        type: 'string',
        description: '按 chaoxing ls 里的序号选账号, 1 是最近登录的那个',
      },
      {
        short: 'w',
        long: 'password',
        type: 'string',
        description: '密码',
      },
      {
        short: 'l',
        long: 'platform',
        type: 'string',
        description: `登录平台, 可选 ${listPlatformNames()}, 默认 chaoxing`,
      },
      {
        short: 'q',
        long: 'qrcode',
        description: '使用APP扫码登录',
      },
      {
        short: 'v',
        long: 'verification',
        description: '使用验证码登录',
      },
    ],
    async str => {
      let platform: PlatformAdapter
      try {
        platform = resolvePlatform(
          str.platform ?? process.env.PLATFORM,
        )
      }
      catch (error: any) {
        LoggerManager.Instance.error(error.message)
        return
      }

      const targets = await resolveTargets(str)

      ConfigManager.Instance.launchOption.isLoginWithQrCode =
        str.qrcode
      ConfigManager.Instance.launchOption.isLoginWithVerification =
        str.verification

      let password = str.password ?? process.env.PASSWORD ?? ''
      // 只有真的要重新登录时才问密码, 拿凭证直接开首页的时候不该打扰用户
      const getPassword = async () => {
        if (password) return password
        password = (await p.password({
          message: '登录状态已失效, 请输入密码(或者改用 -q 扫码)',
          validate(value) {
            if (!value) return '密码不能为空'
          },
        })) as string
        if (!password) throw new Error('请提供密码')
        return password
      }

      for (const target of targets) {
        await openDebugWindow(target, platform, {
          qrcode: Boolean(str.qrcode),
          verification: Boolean(str.verification),
          hasPassword: Boolean(password),
          getPassword,
        })
      }
    },
  )
}

/**
 * 一个账号的调试流程: 起(或复用)一个 detached 浏览器 -> 登录 -> 断开连接。
 * 断开连接后浏览器还在跑, 后面的操作就交给用户了
 */
interface DebugOptions {
  qrcode: boolean
  verification: boolean
  hasPassword: boolean
  getPassword: () => Promise<string>
}

async function openDebugWindow(
  target: AccountTarget,
  platform: PlatformAdapter,
  options: DebugOptions,
) {
  const profileDir = path.resolve(
    CHAOXING_DIR_URL,
    target.hash,
    'debug',
  )
  const qrSavePath = path.resolve(
    CHAOXING_DIR_URL,
    target.hash,
    `${Date.now().toString()}.png`,
  )

  DataManager.Instance.platform = platform.id
  DataManager.Instance.userStatus.info.phone = target.hash

  // 和 login 命令保持一致: 缓存目录跟着账号走, 后面 run 才能接着用
  await CacheManager.Instance.reLinkCacheDirPath(target.hash)
  await CacheManager.Instance.save(
    `${CACHE_KEY_ENUM.USER_STATUS}`,
    DataManager.Instance.userStatus,
  )

  LoggerManager.Instance.start(
    `${target.label} 正在准备调试浏览器..`,
  )

  let handle: Awaited<ReturnType<typeof connectOrLaunchBrowser>>
  try {
    handle = await connectOrLaunchBrowser({ userDataDir: profileDir })
  }
  catch (error: any) {
    LoggerManager.Instance.error(
      `${target.label} 浏览器启动失败: ${error.message}`,
      error,
    )
    return
  }

  const authPath = getAuthStatePathByDir(target.hash, platform.id)

  try {
    const page = await pickPage(handle.browser)

    // 有凭证就直接开首页, 不再折腾一次登录
    const resumed = await resumeSession(page, platform, authPath)
    if (resumed) {
      LoggerManager.Instance.success(
        `${target.label} 已用保存的凭证打开 ${platform.homeUrl}`,
      )
    }
    else {
      const wantsLogin = options.qrcode
        || options.verification
        || options.hasPassword

      if (!wantsLogin) {
        LoggerManager.Instance.warn(
          `${target.label} 没有可用的登录凭证, 加 -q 扫码或 -w 密码登录一次`,
        )
      }
      else {
        if (!options.qrcode && !options.verification) {
          DataManager.Instance.password = await options.getPassword()
        }
        await runLoginFlow(page, platform, {
          phone: target.account,
          hash: target.hash,
          label: target.label,
          qrSavePath,
          authPath,
        })
        LoggerManager.Instance.success(`${target.label} 登录完成`)
      }
    }
  }
  catch (error: any) {
    LoggerManager.Instance.error(
      `${target.label} 执行失败: ${error.message}`,
      error,
    )
  }
  finally {
    // 只断开 CDP 连接。浏览器是 detached 起的, 不会跟着这个进程退出
    await handle.browser.close().catch(() => null)
  }

  LoggerManager.Instance.info(
    [
      `${target.label} 的浏览器已经交给你了, 不会再被接管, 也不会自动关闭:`,
      `  CDP 调试端口: ${handle.endpoint}`,
      `  用户目录: ${profileDir}`,
      `  想收工直接把这个窗口关掉就行`,
    ].join('\n'),
  )
}

/** -i 和 -p 可以一起用, 也能一次给多个号, 这里统一成账号列表 */
async function resolveTargets(str: CommandDebug) {
  const targets: Array<AccountTarget> = []
  const seen = new Set<string>()

  const push = (target: AccountTarget | null) => {
    if (!target || seen.has(target.hash)) return
    seen.add(target.hash)
    targets.push(target)
  }

  if (str.index) {
    const target = await pickAccount(str.index)
    if (!target) return []
    push(target)
  }

  const rawList = (Array.isArray(str.phone)
    ? str.phone
    : str.phone
      ? [str.phone]
      : [])
    .flatMap(item => String(item).split(/[,，\s]+/))
    .map(item => item.trim())
    .filter(Boolean)

  const fallback = process.env.PHONE
    ? process.env.PHONE.split(/[,，\s]+/)
      .map(item => item.trim())
      .filter(Boolean)
    : []

  for (const value of rawList.length > 0 ? rawList : fallback) {
    push(await resolveAccountTarget(value))
  }

  if (targets.length > 0) return targets

  const input = (await p.password({
    message: '请输入手机号 (或 chaoxing ls 里的 hash)',
    validate(value) {
      if (!value) return '不能为空'
    },
  })) as string

  if (!input) {
    LoggerManager.Instance.error('请提供手机号')
    return []
  }
  push(await resolveAccountTarget(input))
  return targets
}

/** 尽量复用浏览器里已经开着的标签页, 避免我们新建的页面在断开后消失 */
async function pickPage(browser: Browser): Promise<Page> {
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const pages = context.pages()
  const usable = pages.find(page => {
    const url = page.url()
    return !url.startsWith('devtools://')
  })
  return usable ?? pages[0] ?? (await context.newPage())
}
