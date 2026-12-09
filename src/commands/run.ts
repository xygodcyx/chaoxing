import type {
  CommandRun,
  CommandUserInfo,
  UserStatus,
} from '../types/index'

import os from 'node:os'
import path from 'node:path'
import * as p from '@clack/prompts'

import dotenv from 'dotenv'
import Action from '../action/Action'
import { CACHE_KEY_ENUM } from '../enum/index'
import { CacheManager } from '../runtime/CacheManager'
import { ConfigManager } from '../runtime/ConfigManager'
import { DataManager } from '../runtime/DataManager'
import { LoggerManager } from '../runtime/LoggerManager'

import { registerCommand } from './index'
import { resolvePlatform } from '../platforms'
import {
  pickAccount,
  resolveAccountTarget,
} from '../runtime/AccountManager'

export async function initUserStatus(
  commandUser: CommandUserInfo = {
    phone: '',
  },
) {
  if (!commandUser.phone) {
    LoggerManager.Instance.error(`手机号缺失`)
    throw new Error('手机号缺失')
  }

  await CacheManager.Instance.init(commandUser.phone)

  // 平台只认显式传入的参数: 缓存里的平台是上一次登录留下的,
  // 拿它推断「这次要刷哪个平台」会把超星账号带偏到别的平台上去
  const platform = resolvePlatform(
    commandUser.platform
    || process.env.PLATFORM
    || 'chaoxing',
  )
  DataManager.Instance.platform = platform.id

  const cacheUser = CacheManager.Instance.load<UserStatus>(
    `${CACHE_KEY_ENUM.USER_STATUS}`,
    {
      info: {
        phone: '',
      },
    },
  )

  if (!commandUser.phone && !cacheUser.info.phone) {
    LoggerManager.Instance.error(`手机号缺失`)
    throw new Error('手机号缺失')
  }

  DataManager.Instance.userStatus = {
    info: {
      phone: commandUser.phone,
    },
    curCourseName:
      commandUser.course
      || cacheUser.curCourseName
      || process.env.COURSE
      || '',
    curTaskName:
      commandUser.task
      || cacheUser.curTaskName
      || process.env.TASK
      || '',
  }

  await CacheManager.Instance.save(
    `${CACHE_KEY_ENUM.USER_STATUS}`,
    DataManager.Instance.userStatus,
  )
}

export function registerRunCommand() {
  registerCommand<CommandRun>(
    'run',
    '按提供的用户参数执行刷课任务（单用户）',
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
        short: 'l',
        long: 'platform',
        type: 'string',
        description: '平台, chaoxing(默认) / zhihuishu',
      },
      {
        short: 'c',
        long: 'course',
        type: 'string',
        description: '要刷的课程, 留空从第一个开始刷',
      },
      {
        short: 't',
        long: 'task',
        type: 'string',
        description: '要刷的章节, 留空从第一个开始刷',
      },
      {
        short: '',
        long: 'btnIndex',
        type: 'string',
        description: '课程章节按钮在nav栏里的位置(原 -i), 从1开始, 默认为2',
      },
      {
        short: 's',
        long: 'show',
        description:
          '启动图形化浏览器, 查看实时运行状态（需要图形化操作系统）',
      },
      {
        short: 'o',
        long: 'onlyVideo',
        description: '只刷视频不答题',
      },
      {
        short: 'f',
        long: 'force',
        description: '强制从视频开头开始重新刷',
      },
    ],
    async (str) => {
      DataManager.Instance.onlyVideoMode = str.onlyVideo
      const btnIndex = str.btnIndex ?? process.env.COURSE_BTN_INDEX
      DataManager.Instance.courseIndex = btnIndex
        ? parseInt(btnIndex)
        : 2

      let target = await pickAccount(
        str.index,
        str.phone ?? process.env.PHONE,
      )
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

      try {
        const course = str.course || process.env.COURSE
        const task = str.task || process.env.TASK
        const show = str.show

        ConfigManager.Instance.launchOption.headless = !show

        ConfigManager.Instance.launchOption.forceStart = str.force

        await initUserStatus({
          phone: target.hash,
          course,
          task,
          platform: str.platform,
        })

        if (DataManager.Instance.platform !== 'chaoxing') {
          LoggerManager.Instance.warn(
            `目前只适配了 ${DataManager.Instance.platform} 的登录, 该平台的刷课流程还在适配中`,
          )
          return
        }

        LoggerManager.Instance.success(
          `${target.label} 用户初始化成功, 开始执行相应的任务`,
        )

        const action = new Action(
          DataManager.Instance.userStatus,
        )

        await action.init()
      }
      catch (error: any) {
        LoggerManager.Instance.error(
          `任务初始化出错：${error.message}`,
          error,
        )
      }
    },
  )
}
