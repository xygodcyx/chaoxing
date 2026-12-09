import type { Option } from 'commander'
import os from 'node:os'

import path from 'node:path'
import { program } from 'commander'
import dotenv from 'dotenv'
import { getStorageDirName } from '../utils'
import { registerAliasCommand } from './alias'
import { registerClearCommand } from './clear'
import { registerDebugCommand } from './debug'
import { registerLsCommand } from './ls'
import { registerLoginCommand } from './login'
import { registerReselectCommand } from './reselect'

import { registerRunCommand } from './run'
import { registerWhereCommand } from './where'

function initCommandInfo() {
  program
    .name('chaoxing')
    .description('自动刷超星网课')
    .version('1.1.5')
}

interface CommandItem {
  short: string
  long: string
  type?: string
  description?: string
}

export interface CommandArgument {
  name: string
  /** 变长参数, 比如 alias 的备注名 */
  variadic?: boolean
  /** 可省略的位置参数 */
  optional?: boolean
  description?: string
}

export function registerCommand<T>(
  name: string,
  description: string,
  commandList: Array<CommandItem>,
  action: (
    str: T,
    options: Option,
    positionals: Array<string>,
  ) => void,
  argumentList: Array<CommandArgument> = [],
) {
  dotenv.config({
    path: path.resolve('.env'),
    override: true,
    quiet: true,
  })

  const envPath = path.resolve(
    process.env.NODE_ENV === 'production'
      ? os.homedir()
      : '',
    '.chaoxing',
    getStorageDirName(process.env.PHONE || ''),
    '.env',
  )

  dotenv.config({
    path: envPath,
    override: true,
    quiet: true,
  })
  const command = program.command(name)
  command.description(description)
  commandList.forEach((item) => {
    // short 留空就是只有长参数, 比如 --btnIndex
    const flags = item.short
      ? `-${item.short} --${item.long}`
      : `--${item.long}`
    command.option(
      `${flags} ${item.type
        ? `<${item.type}>`
        : ''} `,
      item.description,
    )
  })
  argumentList.forEach((item) => {
    const name = item.variadic
      ? `${item.name}...`
      : item.name
    const token = item.optional ? `[${name}]` : `<${name}>`
    command.argument(token, item.description)
  })

  // commander 回调是 [...位置参数, options, command],
  // 变长参数还会被塞成一个数组, 这里统一拍平
  command.action((...all: Array<unknown>) => {
    const options = all.length >= 2 ? all[all.length - 2] : all[0]
    const positionals = all
      .slice(0, Math.max(all.length - 2, 0))
      .flatMap(item => (Array.isArray(item) ? item : [item]))
      .filter((item): item is string => typeof item === 'string')
    return action(options as T, options as Option, positionals)
  })
}

export function registerAllCommand() {
  initCommandInfo()

  registerLoginCommand()
  registerDebugCommand()
  registerRunCommand()
  registerClearCommand()
  registerLsCommand()
  registerAliasCommand()
  registerWhereCommand()
  registerReselectCommand()

  program.parse()
}
