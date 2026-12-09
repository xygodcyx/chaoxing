import type { PlatformAdapter, PlatformId } from './types'
import { chaoxingAdapter } from './chaoxing'
import { zhihuishiAdapter } from './zhihuishu'

export type { PlatformAdapter, PlatformId } from './types'

/** 所有已适配的平台, 顺序就是 --platform 列表的展示顺序 */
export const platformAdapters: Array<PlatformAdapter> = [
  chaoxingAdapter,
  zhihuishiAdapter,
]

export function listPlatformIds() {
  return platformAdapters.map((item) => item.id)
}

export function listPlatformNames() {
  return platformAdapters
    .map((item) => `${item.id}(${item.name})`)
    .join(', ')
}

/** 按 id 取适配器, 传空默认超星; 传了不认识的 id 直接抛错，避免静默用错平台 */
export function resolvePlatform(id?: string): PlatformAdapter {
  const target = (id || 'chaoxing').trim() as PlatformId
  const adapter = platformAdapters.find((item) => item.id === target)
  if (!adapter) {
    throw new Error(
      `不支持的平台: ${id}, 目前支持: ${listPlatformNames()}`,
    )
  }
  return adapter
}

/** 按地址猜平台, 用于「用户没指定平台但已经登录过」的场景 */
export function detectPlatformByUrl(url: string) {
  return (
    platformAdapters.find((item) => item.isLoggedIn(url))
    || platformAdapters.find((item) => item.isLoginPage(url))
    || null
  )
}
