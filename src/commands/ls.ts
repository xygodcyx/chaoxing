import c from 'ansi-colors'
import { registerCommand } from './index'
import { LoggerManager } from '../runtime/LoggerManager'
import { listAccounts } from '../runtime/AccountManager'
import type { CommandLs } from '../types/index'

const PLATFORM_LABELS: Record<string, string> = {
  chaoxing: '超星学习通',
  zhihuishu: '智慧树',
}

function displayWidth(text: string) {
  // 中文字符在终端里占两格
  return Array.from(text).reduce(
    (width, char) =>
      width + (/[\u4e00-\u9fa5\uff00-\uffef]/.test(char) ? 2 : 1),
    0,
  )
}

function pad(text: string, width: number) {
  const diff = width - displayWidth(text)
  return diff > 0 ? text + ' '.repeat(diff) : text
}

function formatTime(timestamp: number) {
  if (!timestamp) return '-'
  const date = new Date(timestamp)
  const pad2 = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function registerLsCommand() {
  registerCommand<CommandLs>(
    'ls',
    '列出所有已登录的账号(序号可以直接给 -i 用)',
    [],
    async () => {
      const accounts = await listAccounts()
      if (accounts.length === 0) {
        LoggerManager.Instance.warn(
          '还没有登录过任何账号, 先执行 chaoxing login 或 chaoxing debug',
        )
        return
      }

      const hasAlias = accounts.some(item => Boolean(item.alias))
      const rows = accounts.map((item, index) => {
        const row = [
          String(index + 1),
          item.hash,
          PLATFORM_LABELS[item.platform] ?? item.platform,
          item.alias || '',
          item.label,
          formatTime(item.updatedAt),
        ]
        return hasAlias ? row : [...row.slice(0, 3), ...row.slice(4)]
      })

      const header = hasAlias
        ? ['#', 'HASH', '平台', '备注', '账号', '最近登录']
        : ['#', 'HASH', '平台', '账号', '最近登录']
      const widths = header.map((title, column) =>
        Math.max(
          displayWidth(title),
          ...rows.map(row => displayWidth(row[column])),
        ),
      )

      const lines: Array<string> = ['']
      lines.push(
        header
          .map((title, column) => c.dim(pad(title, widths[column])))
          .join('  '),
      )
      rows.forEach((row) => {
        lines.push(
          row
            .map((cell, column) => c.cyan(pad(cell, widths[column])))
            .join('  '),
        )
      })
      lines.push('')

      // eslint-disable-next-line no-console
      console.log(lines.join('\n'))

      LoggerManager.Instance.info(
        `共 ${accounts.length} 个账号, 用 -i <序号> 选账号, 或用 -p <hash> 直接指定`,
      )
    },
  )
}
