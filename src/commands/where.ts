import * as p from '@clack/prompts'

import { registerCommand } from './index'
import { CHAOXING_DIR_URL } from '../consts/index'
import { LoggerManager } from '../runtime/LoggerManager'
import type { CommandWhere } from '../types'
import path from 'path'
import {
  pickAccount,
  resolveAccountTarget,
} from '../runtime/AccountManager'
import { DataManager } from '../runtime/DataManager'

export function registerWhereCommand() {
  registerCommand<CommandWhere>(
    'where',
    '查看chaoxing的运行时目录',
    [
      {
        short: 'p',
        long: 'phone',
        type: 'string',
        description:
          '查看指定用户的运行时目录, 也可以直接给 chaoxing ls 里的 hash',
      },
      {
        short: 'i',
        long: 'index',
        type: 'string',
        description: '按 chaoxing ls 里的序号选账号',
      },
      {
        short: 'g',
        long: 'global',
        description: '查看全局运行时目录',
      },
    ],
    async (str) => {
      const global = str.global
      if (global) {
        LoggerManager.Instance.success(`${CHAOXING_DIR_URL}`)
        return
      }

      let target = await pickAccount(str.index, str.phone)
      if (str.index && !target) return

      if (!target) {
        const phone = (await p.password({
          message: '请输入手机号 (或 chaoxing ls 里的 hash)',
          validate(value) {
            if (!value) return '不能为空'
          },
        })) as string
        if (!phone) {
          LoggerManager.Instance.error('请提供手机号')
          return
        }
        target = await resolveAccountTarget(phone)
      }

      DataManager.Instance.userStatus.info.phone = target.hash
      LoggerManager.Instance.success(
        `${path.resolve(CHAOXING_DIR_URL, target.hash)}`,
      )
    },
  )
}
