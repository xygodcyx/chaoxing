import fs from 'fs/promises'
import path from 'path'
import type { Page } from 'playwright'
import type { PlatformAdapter } from '../platforms/types'
import { readAccountName, verifyLogin } from '../platforms/shared'
import { writeAccountRecord } from '../runtime/AccountManager'
import { ConfigManager } from '../runtime/ConfigManager'
import { DataManager } from '../runtime/DataManager'
import { LoggerManager } from '../runtime/LoggerManager'
import { isFileExist, maskPhone } from '../utils'

export interface LoginFlowOptions {
  /** 原始手机号, 扫码登录 / 用 hash 选账号时可能是空串 */
  phone: string
  /** 账号目录名, 登录成功后把账号信息记到这个目录里 */
  hash: string
  /** 之前的展示名, 拿不到新名字时沿用 */
  label?: string
  /** 二维码图片的落盘位置 */
  qrSavePath: string
  /** 登录成功后要把会话写到哪里, 不传就只留在浏览器自己的 profile 里 */
  authPath?: string
  /** 等扫码的最长时间, 默认 180 秒 */
  timeout?: number
}

/**
 * 真正的登录动作: 选登录方式 -> 调平台适配器 -> 校验落地 -> 存会话。
 * 不碰浏览器生命周期, 谁起的浏览器谁负责收尾 (正常流程会关掉, debug 模式会留着)
 */
export async function runLoginFlow(
  page: Page,
  platform: PlatformAdapter,
  options: LoginFlowOptions,
) {
  LoggerManager.Instance.start(
    `开始登录 ${platform.name}(${platform.id})..`,
  )

  const useQrCode =
    ConfigManager.Instance.launchOption.isLoginWithQrCode
  const useVerification =
    ConfigManager.Instance.launchOption.isLoginWithVerification

  if (useQrCode) {
    // 上一张二维码图没用了, 先删掉, 免得用户扫到过期的
    if (
      DataManager.Instance.lastQrCodeImagePath
      && (await isFileExist(DataManager.Instance.lastQrCodeImagePath))
    ) {
      await fs
        .unlink(DataManager.Instance.lastQrCodeImagePath)
        .catch(() => null)
    }

    await platform.loginWithQrCode(page, {
      savePath: options.qrSavePath,
      timeout: options.timeout ?? 180 * 1000,
    })
    DataManager.Instance.lastQrCodeImagePath = options.qrSavePath
  }
  else if (useVerification) {
    if (!platform.loginWithVerification) {
      throw new Error(`${platform.name} 暂不支持验证码登录`)
    }
    await platform.loginWithVerification(page, options.phone)
  }
  else {
    if (!DataManager.Instance.password) {
      throw new Error('请提供密码')
    }
    await platform.loginWithPassword(page, {
      account: options.phone,
      password: DataManager.Instance.password,
    })
  }

  // 登录动作结束不代表一定成功, 回落地页确认一次
  await verifyLogin(page, platform)

  // 记一下这个目录是谁, ls / -i 都靠它认人
  const maskedPhone = options.phone ? maskPhone(options.phone) : ''
  const accountName = await readAccountName(page).catch(() => '')
  const label = accountName && maskedPhone
    ? `${accountName} ${maskedPhone}`
    : accountName || maskedPhone || options.label || ''
  await writeAccountRecord(options.hash, {
    platform: platform.id,
    label,
    updatedAt: Date.now(),
  }).catch(() => null)

  if (options.authPath) {
    await fs.mkdir(path.dirname(options.authPath), {
      recursive: true,
    })
    // 保存状态前最好等待一下网络静默，确保所有 Cookie 都已经 set 完毕
    await page
      .waitForLoadState('networkidle', { timeout: 15000 })
      .catch(() => null)
    await page.context().storageState({ path: options.authPath })

    LoggerManager.Instance.success(
      `状态已保存到 ${options.authPath}`,
    )
  }
}
