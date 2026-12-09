import fs from 'fs/promises'
import path from 'path'
import { CHAOXING_DIR_URL } from '../consts/index'
import type { PlatformId } from '../platforms/types'
import { LoggerManager } from './LoggerManager'
import { getStorageDirName, maskPhone } from '../utils'

/** 一个账号的运行目录里存一份自己的说明文件, 方便 ls 时认得出来是谁 */
const ACCOUNT_FILE_NAME = 'account.json'

export interface AccountRecord {
  /** 运行目录名, 也就是 md5(phone) 的前 16 位 */
  hash: string
  /** 自动识别出来的名字: 页面上的昵称 / 手机号打码 / 扫码账号 xxxx */
  label: string
  /** 用户自己取的备注名, 优先级比 label 高 */
  alias?: string
  platform: PlatformId
  /** 最近一次登录时间 */
  updatedAt: number
}

export interface AccountTarget {
  hash: string
  /** 原始手机号, 只在不认识 hash 的时候有值 */
  account: string
  /** 日志里用的展示名, 有备注就优先用备注 */
  label: string
  /** 用户取的备注名 */
  alias?: string
  /** 这次是直接用 hash 选的账号 */
  isHash: boolean
}

function getAccountDir(hash: string) {
  return path.resolve(CHAOXING_DIR_URL, hash)
}

function getAccountFilePath(hash: string) {
  return path.resolve(getAccountDir(hash), ACCOUNT_FILE_NAME)
}

/** 这个目录是不是一个账号目录 (只要存在就算, 老账号没有 account.json 也认) */
export async function isAccountDir(hash: string) {
  try {
    const stat = await fs.stat(getAccountDir(hash))
    return stat.isDirectory()
  }
  catch {
    return false
  }
}

export async function readAccountRecord(
  hash: string,
): Promise<AccountRecord | null> {
  try {
    const content = await fs.readFile(getAccountFilePath(hash), 'utf-8')
    const record = JSON.parse(content)
    return {
      hash,
      label: String(record.label || ''),
      alias: record.alias ? String(record.alias) : undefined,
      platform: (record.platform || 'chaoxing') as PlatformId,
      updatedAt: Number(record.updatedAt) || 0,
    }
  }
  catch {
    return null
  }
}

/** 登录成功后调用, 顺手把账号信息写进目录, 以后 ls / -i 都靠它 */
export async function writeAccountRecord(
  hash: string,
  patch: Partial<Omit<AccountRecord, 'hash' | 'alias'>> & {
    /** 传 null 表示明确清掉备注 */
    alias?: string | null
  },
) {
  const old = await readAccountRecord(hash)
  const record: Omit<AccountRecord, 'hash'> = {
    label: patch.label || old?.label || '',
    alias: patch.alias === null
      ? undefined
      : patch.alias ?? old?.alias,
    platform: patch.platform || old?.platform || 'chaoxing',
    updatedAt: patch.updatedAt || Date.now(),
  }
  if (!record.label) record.label = `账号 ${hash.slice(0, 8)}`

  await fs.mkdir(getAccountDir(hash), { recursive: true })
  await fs.writeFile(
    getAccountFilePath(hash),
    JSON.stringify(record, null, 2),
    'utf-8',
  )
  return record
}

/**
 * 列出所有账号, 最近登录的排在前面。
 * 没有 account.json 的老目录也列出来, 用目录的修改时间兜底
 */
export async function listAccounts(): Promise<Array<AccountRecord>> {
  let entries
  try {
    entries = await fs.readdir(CHAOXING_DIR_URL, {
      withFileTypes: true,
    })
  }
  catch {
    return []
  }

  const list: Array<AccountRecord> = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (!/^[0-9a-f]{8,32}$/i.test(entry.name)) continue

    const record = await readAccountRecord(entry.name)
    if (record) {
      list.push(record)
      continue
    }

    // 老目录没有记录文件: 有 cache / auth / logs 才算账号目录
    const dir = getAccountDir(entry.name)
    let hasRuntime = false
    for (const name of ['cache', 'auth', 'logs']) {
      const exist = await fs
        .stat(path.resolve(dir, name))
        .then(() => true)
        .catch(() => false)
      if (exist) {
        hasRuntime = true
        break
      }
    }
    if (!hasRuntime) continue

    const stat = await fs.stat(dir).catch(() => null)
    list.push({
      hash: entry.name,
      label: `账号 ${entry.name.slice(0, 8)}`,
      platform: 'chaoxing',
      updatedAt: stat?.mtimeMs ?? 0,
    })
  }

  return list.sort((a, b) => b.updatedAt - a.updatedAt)
}

/**
 * 把用户输入的手机号 / hash 统一成账号目标。
 * -p 既可以是手机号, 也可以直接是 `ls` 列出来的 hash
 */
export async function resolveAccountTarget(
  input: string,
): Promise<AccountTarget> {
  const value = String(input).trim()

  if (/^[0-9a-f]{8,32}$/i.test(value) && (await isAccountDir(value))) {
    const hash = value.toLowerCase()
    const record = await readAccountRecord(hash)
    return {
      hash,
      account: '',
      label: record?.alias || record?.label || `账号 ${hash.slice(0, 8)}`,
      alias: record?.alias,
      isHash: true,
    }
  }

  const hash = getStorageDirName(value)
  const record = await readAccountRecord(hash)
  return {
    hash,
    account: value,
    label: record?.alias || record?.label || maskPhone(value),
    alias: record?.alias,
    isHash: false,
  }
}

/** 按 `ls` 里的序号选账号, 序号从 1 开始, 1 是最近登录的那个 */
export async function resolveAccountByIndex(
  index: string | number,
): Promise<AccountTarget | null> {
  const list = await listAccounts()
  const position = Number(index)
  if (!Number.isInteger(position) || position < 1 || position > list.length) {
    return null
  }

  const record = list[position - 1]
  return {
    hash: record.hash,
    account: '',
    label: record.alias || record.label,
    alias: record.alias,
    isHash: true,
  }
}

/**
 * 从 -i / -p 两种入参里挑一个账号。
 * 需要交互输入时返回 null, 交给调用方去 prompt
 */
export async function pickAccount(
  index?: string,
  phone?: string,
): Promise<AccountTarget | null> {
  if (index) {
    const target = await resolveAccountByIndex(index)
    if (!target) {
      const count = (await listAccounts()).length
      LoggerManager.Instance.error(
        `没有第 ${index} 个账号, 当前一共 ${count} 个, 先执行 chaoxing ls 看看`,
      )
      return null
    }
    return target
  }

  if (phone) return resolveAccountTarget(phone)
  return null
}

/** 账号在 ls 列表里的序号, 找不到返回 0 */
export async function getAccountIndex(hash: string) {
  const list = await listAccounts()
  const position = list.findIndex(item => item.hash === hash)
  return position === -1 ? 0 : position + 1
}

/** 给账号取备注, 传空字符串就是清掉备注 */
export async function setAccountAlias(hash: string, alias: string) {
  const trimmed = alias.trim().replace(/\s+/g, ' ')
  const old = await readAccountRecord(hash)
  const record: Omit<AccountRecord, 'hash' | 'alias'> & {
    alias?: string | null
  } = {
    label: old?.label || '',
    alias: trimmed || null,
    platform: old?.platform || 'chaoxing',
    updatedAt: Date.now(),
  }
  await writeAccountRecord(hash, record)
  return trimmed
}
