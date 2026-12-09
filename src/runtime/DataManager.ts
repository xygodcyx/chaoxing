import type { Browser, Page } from 'playwright'
import Singleton from '../base/Singleton'
import type {
  CourseItem,
  TaskItem,
  UserStatus,
} from '../types/index'
import type { PlatformId } from '../platforms/types'

export class DataManager extends Singleton {
  static get Instance(): DataManager {
    return super.GetInstance<DataManager>()
  }

  /** info.phone 存储的是加密后的phone */
  public userStatus: UserStatus = {
    info: {
      phone: '',
    },
    curCourseName: '',
    curTaskName: '',
  }

  public curBrowser: Browser | null = null

  public lastQrCodeImagePath = ''

  public password: string = ''

  public onlyVideoMode: boolean = false

  /** 当前使用的平台, 登录时确定, 刷课时沿用 */
  public platform: PlatformId = 'chaoxing'

  public courseIndex: number = 2

  public globalTaskLink: string = ''

  public curTask: TaskItem | null = null
}
