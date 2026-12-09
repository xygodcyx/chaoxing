import { registerCommand } from './index'
import type { CommandAlias } from '../types/index'
import {
  listAccounts,
  pickAccount,
  resolveAccountTarget,
  setAccountAlias,
} from '../runtime/AccountManager'
import { getAccountIndex } from '../runtime/AccountManager'
import { LoggerManager } from '../runtime/LoggerManager'

export function registerAliasCommand() {
  registerCommand<CommandAlias>(
    'alias',
    '给已登录的账号取个备注名(也叫别名), 不带备注时就是查看',
    [
      {
        short: 'i',
        long: 'index',
        type: 'string',
        description: '按 chaoxing ls 里的序号选账号',
      },
      {
        short: '',
        long: 'clear',
        description: '清掉这个账号的备注名',
      },
    ],
    async (str, _options, positionals) => {
      const [rawTarget, ...aliasWords] = positionals
      const alias = aliasWords.join(' ').trim()
      const hash = await resolveHash(str, rawTarget)

      if (!hash) return

      if (str.clear) {
        await setAccountAlias(hash, '')
        LoggerManager.Instance.success('备注已清掉')
        return
      }

      if (!alias) {
        const record = (await listAccounts()).find(
          item => item.hash === hash,
        )
        const position = await getAccountIndex(hash)
        LoggerManager.Instance.info(
          position > 0
            ? `第 ${position} 个账号 ${hash} 的备注: ${record?.alias || '(还没设置)'}`
            : `没有找到账号 ${hash}`,
        )
        return
      }

      await setAccountAlias(hash, alias)
      const position = await getAccountIndex(hash)
      LoggerManager.Instance.success(
        position > 0
          ? `第 ${position} 个账号已备注为「${alias}」`
          : `账号已备注为「${alias}」`,
      )
    },
    [
      {
        name: 'target',
        optional: true,
        description: '账号 hash 或手机号',
      },
      {
        name: 'alias',
        variadic: true,
        optional: true,
        description: '备注名, 可以带空格',
      },
    ],
  )
}

/** 位置参数和 -i 都支持, 位置参数优先 */
async function resolveHash(
  str: CommandAlias,
  rawTarget?: string,
) {
  if (rawTarget) {
    const target = await resolveAccountTarget(rawTarget)
    return target.hash
  }

  if (str.index) {
    const target = await pickAccount(str.index)
    return target?.hash ?? ''
  }

  const count = (await listAccounts()).length
  LoggerManager.Instance.error(
    count > 0
      ? '请指定账号: chaoxing alias <hash|手机号> "备注名", 或者用 -i <序号>'
      : '还没有登录过任何账号, 先执行 chaoxing login 或 chaoxing debug',
  )
  return ''
}
