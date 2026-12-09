import type { Page } from 'playwright'

/** 目前适配的平台, 加新平台时在这里补一个 id */
export type PlatformId = 'chaoxing' | 'zhihuishu'

export interface LoginCredentials {
  /** 手机号 / 学号 / 用户名 */
  account: string
  password: string
}

export interface LoginContext {
  page: Page
  credentials: LoginCredentials
}

export interface QrCodeLoginOptions {
  /** 二维码图片要保存到的位置 */
  savePath: string
  /** 等待扫码登录的最长时间(毫秒) */
  timeout: number
}

/**
 * 平台登录适配器
 *
 * 每个平台只需要回答三个问题: 登录页在哪、怎么登、什么样算登录成功。
 * 上层的「先拿课程再执行」流程不关心平台差异, 只按 id 取对应的适配器。
 */
export interface PlatformAdapter {
  id: PlatformId
  name: string
  /** 登录入口地址 */
  loginUrl: string
  /** 登录成功后的落地页, 用来做二次校验 */
  homeUrl: string
  /** 当前地址是否处于「未登录 / 登录页」状态 */
  isLoginPage(url: string): boolean
  /** 当前地址是否处于「已登录」状态 */
  isLoggedIn(url: string): boolean
  /** 账号密码登录 */
  loginWithPassword(
    page: Page,
    credentials: LoginCredentials,
  ): Promise<void>
  /** 扫码登录(二维码会截图保存到 savePath) */
  loginWithQrCode(
    page: Page,
    options: QrCodeLoginOptions,
  ): Promise<void>
  /** 验证码登录, 只有支持的平台才实现 */
  loginWithVerification?(page: Page, account: string): Promise<void>
}
