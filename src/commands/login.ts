import * as p from '@clack/prompts'

import { registerCommand } from './index'
import type { CommandLogin } from '../types/index'
import { enterLoginPage } from '../steps/step-0-enter-login-page'
import { DataManager } from '../runtime/DataManager'
import { CacheManager } from '../runtime/CacheManager'
import { CACHE_KEY_ENUM } from '../enum'
import { LoggerManager } from '../runtime/LoggerManager'
import { ConfigManager } from '../runtime/ConfigManager'
import { safeCallFunc } from '../utils'
import { listPlatformNames, resolvePlatform } from '../platforms'
import {
  pickAccount,
  readAccountRecord,
  resolveAccountTarget,
} from '../runtime/AccountManager'

export function registerLoginCommand() {
  registerCommand<CommandLogin>(
    'login',
    '登录',
    [
      {
        short: 'p',
        long: 'phone',
        type: 'string',
        description: '手机号, 也可以直接给 chaoxing ls 里的 hash',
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
        short: 'v',
        long: 'verification',
        description: '使用验证码登录',
      },
      {
        short: 'q',
        long: 'qrcode',
        description: '使用APP扫码登录',
      },
      {
        short: 's',
        long: 'show',
        type: '',
        description:
          '启动图形化浏览器, 查看实时运行状态（需要图形化操作系统）',
      },
    ],
    async str => {
      let target = await pickAccount(
        str.index,
        str.phone ?? process.env.PHONE,
      )
      if (str.index && !target) return

      if (!target) {
        const phone = (await p.password({
          message: '请输入手机号',
          validate(value) {
            if (!value || value.length !== 11) return '手机号格式不正确'
          },
        })) as string
        if (!phone) {
          LoggerManager.Instance.error('请提供手机号')
          return
        }
        target = await resolveAccountTarget(phone)
      }

      // 没显式指定平台时, 用这个账号上次登录的平台, 再不行才默认超星
      let platform
      try {
        platform = resolvePlatform(
          str.platform
          ?? process.env.PLATFORM
          ?? (await readAccountRecord(target.hash))?.platform,
        )
      }
      catch (error: any) {
        LoggerManager.Instance.error(error.message)
        return
      }

      DataManager.Instance.platform = platform.id
      ConfigManager.Instance.launchOption.headless = !str.show
      ConfigManager.Instance.launchOption.isLoginWithQrCode = str.qrcode
      ConfigManager.Instance.launchOption.isLoginWithVerification =
        str.verification

      let password = str.password ?? process.env.PASSWORD ?? ''
      if (!str.qrcode && !str.verification && !password) {
        password = (await p.password({
          message: '请输入密码',
          validate(value) {
            if (!value) return '密码不能为空'
          },
        })) as string
        if (!password) {
          LoggerManager.Instance.error('请提供密码')
          return
        }
      }
      DataManager.Instance.password = password

      DataManager.Instance.userStatus.info.phone = target.hash

      await CacheManager.Instance.reLinkCacheDirPath(target.hash)

      await CacheManager.Instance.save(
        `${CACHE_KEY_ENUM.USER_STATUS}`,
        DataManager.Instance.userStatus,
      )
      await safeCallFunc(
        async () => await enterLoginPage(target!, platform.id),
        {
          message: '执行 登录任务 时失败',
        },
      )
    },
  )
}
