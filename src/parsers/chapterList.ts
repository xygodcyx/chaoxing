import type { Frame, Locator, Page } from 'playwright'
import type { TaskItem } from '../types/index'
import { BASE_TASK_URL } from '../consts/index'
import { LoggerManager } from '../runtime/LoggerManager'
import {
  CHAOXING_FALLBACK_ORIGIN,
  getUrlOrigin,
  readHiddenValues,
  readUrlParams,
  toAbsoluteUrl,
} from './pageContext'

/** 课程外壳页里能拿到的上下文, 用来拼任务页地址 */
const CONTEXT_KEYS = [
  'courseid',
  'clazzid',
  'cpi',
  'enc',
  'oldenc',
  'v',
  't',
  'ut',
  'heardUt',
  'stuenc',
]

/** 明确指向章节列表页面的地址特征 */
const CHAPTER_URL_RE
  = /studentcourse|studentchapter|\/mycourse\/chapter|\/course\/chapter|knowledge\/chapter/i

/** 课程外壳页里非「章节」标签的地址特征(任务/活动、讨论、作业、考试、资料、错题集、统计、AI助教、知识图谱等) */
const NON_CHAPTER_URL_RE
  = /mobilelearn\.chaoxing\.com|groupweb\.chaoxing\.com|stat2-ans\.chaoxing\.com|stuActiveList|\/active\/|topicList|\/work\/|exam-list|exam-ans|coursedata|stu-datalist|wrongque|study-data|getStuAiWorkBench|\/ai\/|knowgraph|knowledgeMap|\/portal\/|\/notice|\/bbs\//i

/** 高可信度的章节 iframe(明确指向章节或 studentcourse) */
const CHAPTER_IFRAME_SELECTORS = [
  'iframe#frame_content-zj[src]',
  'iframe[name="frame_content-zj"][src]',
  'iframe[src*="studentcourse"]',
  'iframe[src*="studentchapter"]',
  'iframe[src*="knowledge/chapter"]',
]

/** 通用内容 iframe: 课程默认激活「任务/活动」时也会命中(如 #frame_content-hd), 必须按 URL 二次校验 */
const GENERIC_IFRAME_SELECTORS = [
  'iframe#frame_content[src]',
  'iframe[id^="frame_content"][src]',
  'iframe[name^="frame_content"][src]',
  'iframe[src*="mycourse"]',
]

/** 左侧/顶部导航里「章节」这一项, 优先用显式标识, 不盲取当前激活的 curNav */
const CHAPTER_NAV_SELECTORS = [
  'li[dataname="zj"] a[data-url]',
  'a[data-url*="studentcourse"]',
  'a[title="章节"][data-url]',
  'li[pageheader="1"] a[data-url]',
  'li[dataname="zj"] a[href]',
  'a[title="章节"][href]',
  'a[href*="studentcourse"]',
]

/** 用来触发切换到「章节」标签的菜单项 */
const CHAPTER_TAB_SELECTORS = [
  'li[dataname="zj"] a',
  'a[data-url*="studentcourse"]',
  'a[title="章节"]',
  'li[pageheader="1"] a',
]

const NAV_TEXT_LINK_SELECTOR
  = '.stuNavigationList li a, .nav_side li a, .navshow li a'

interface RawChapterNode {
  id: string
  cls: string
  href: string
  onclick: string
  knowledgeid: string
  title: string
  text: string
  points: string
}

export function isNonChapterPageUrl(url: string) {
  if (!url) return true
  if (/^(?:about:|javascript:|#)/i.test(url.trim())) return true
  return NON_CHAPTER_URL_RE.test(url)
}

export function isLikelyChapterUrl(url: string) {
  if (isNonChapterPageUrl(url)) return false
  return CHAPTER_URL_RE.test(url)
}

/** 合并多处来源的课程上下文, 空串不会覆盖已有值 */
export function mergeCourseContext(
  ...contexts: Array<Record<string, string>>
) {
  const merged: Record<string, string> = {}
  for (const ctx of contexts) {
    for (const [key, value] of Object.entries(ctx)) {
      if (value) merged[key] = value
    }
  }
  return merged
}

/**
 * 读取课程上下文
 * 隐藏域优先(能拿到 enc / oldenc 等地址栏里没有的参数), 地址栏兜底
 */
export async function readCourseContext(
  target: Page | Frame,
  url: string,
  fallbackUrl = '',
) {
  const fromUrl = mergeUrlParams(fallbackUrl, url)
  const fromDom = await readHiddenValues(target, CONTEXT_KEYS)
  const context: Record<string, string> = {}
  for (const key of CONTEXT_KEYS) {
    const value = fromDom[key]
      || fromUrl[key]
      || fromUrl[key.toLowerCase()]
      || ''
    if (value) context[key] = value
  }
  if (!context.ut && context.heardUt) {
    context.ut = context.heardUt
  }
  return context
}

function mergeUrlParams(...urls: Array<string>) {
  const result: Record<string, string> = {}
  for (const url of urls) {
    if (!url) continue
    for (const [key, value] of Object.entries(readUrlParams(url))) {
      if (!value) continue
      result[key] = value
      result[key.toLowerCase()] = value
    }
  }
  return result
}

/**
 * 找到「章节列表」所在的页面地址
 *
 * 落点优先级:
 * 1. 已加载的章节 iframe(#frame_content-zj 或 src 指向 studentcourse; 自动忽略任务/讨论等非章节 iframe)
 * 2. 在外壳页点击「章节」导航项, 让页面自带脚本生成带完整参数的 #frame_content-zj
 * 3. 直接读取「章节」导航项的 data-url / href 并补齐课程参数(弹窗遮挡无法点击时也能工作)
 * 4. 用已知参数拼接 /mooc2-ans/mycourse/studentcourse
 * 5. 最后兜底: 未知但非排除名单的通用 iframe
 */
export async function resolveChapterPageUrl(
  page: Page,
  context: Record<string, string>,
) {
  const { chapterUrl, fallbackUrl } = await findChapterIframeUrl(page)
  if (chapterUrl) {
    LoggerManager.Instance.debug(`章节页面(iframe): ${chapterUrl}`)
    return chapterUrl
  }

  const switchedUrl = await trySwitchChapterTab(page)
  if (switchedUrl) {
    LoggerManager.Instance.debug(`章节页面(切换导航): ${switchedUrl}`)
    return switchedUrl
  }

  const navUrl = await findChapterNavUrl(page, context)
  if (navUrl) {
    LoggerManager.Instance.debug(`章节页面(导航): ${navUrl}`)
    return navUrl
  }

  if (context.courseid && context.clazzid) {
    const currentUrl = page.url()
    const baseOrigin = currentUrl.includes('/mooc2-ans/')
      ? getUrlOrigin(currentUrl)
      : CHAOXING_FALLBACK_ORIGIN
    const url = withCourseQuery(
      `${baseOrigin}/mooc2-ans/mycourse/studentcourse`,
      context,
    )
    if (url) {
      LoggerManager.Instance.debug(`章节页面(拼接): ${url}`)
      return url
    }
  }

  if (fallbackUrl) {
    LoggerManager.Instance.debug(`章节页面(iframe兜底): ${fallbackUrl}`)
    return fallbackUrl
  }

  return ''
}

async function findChapterIframeUrl(page: Page) {
  const origin = getUrlOrigin(page.url())

  for (const selector of CHAPTER_IFRAME_SELECTORS) {
    const urls = await readAttrUrls(page.locator(selector), ['src'], origin)
    for (const url of urls) {
      if (!isNonChapterPageUrl(url)) {
        return { chapterUrl: url, fallbackUrl: '' }
      }
    }
  }

  let fallbackUrl = ''
  for (const selector of GENERIC_IFRAME_SELECTORS) {
    const urls = await readAttrUrls(page.locator(selector), ['src'], origin)
    for (const url of urls) {
      if (isNonChapterPageUrl(url)) continue
      if (isLikelyChapterUrl(url)) {
        return { chapterUrl: url, fallbackUrl: '' }
      }
      if (!fallbackUrl) fallbackUrl = url
    }
  }

  return { chapterUrl: '', fallbackUrl }
}

async function trySwitchChapterTab(page: Page) {
  const origin = getUrlOrigin(page.url())
  const candidates = await findChapterTabLocators(page, origin)

  for (const tab of candidates) {
    try {
      if (!(await tab.isVisible())) continue
      await tab.click({ timeout: 1500 })
    }
    catch {
      continue
    }

    const deadline = Date.now() + 2500
    while (Date.now() < deadline) {
      const currentUrl = page.url()
      if (isLikelyChapterUrl(currentUrl)) return currentUrl

      const { chapterUrl } = await findChapterIframeUrl(page)
      if (chapterUrl) return chapterUrl

      await page.waitForTimeout(200)
    }
    break
  }

  return ''
}

async function findChapterTabLocators(page: Page, origin: string) {
  const result: Array<Locator> = []
  const seen = new Set<string>()

  const pushIfSafe = async (item: Locator) => {
    const signature = await inspectSafeChapterNavElement(item, origin)
    if (!signature || seen.has(signature)) return
    seen.add(signature)
    result.push(item)
  }

  for (const selector of CHAPTER_TAB_SELECTORS) {
    const locator = page.locator(selector)
    const count = await locator.count().catch(() => 0)
    for (let i = 0; i < count; i++) {
      await pushIfSafe(locator.nth(i))
    }
  }

  if (result.length > 0) return result

  const textNavs = page.locator(NAV_TEXT_LINK_SELECTOR)
  const count = await textNavs.count().catch(() => 0)
  for (let i = 0; i < count; i++) {
    const item = textNavs.nth(i)
    try {
      const text = ((await item.textContent()) || '').replace(/\s+/g, '').trim()
      if (text !== '章节') continue
      await pushIfSafe(item)
    }
    catch {}
  }

  return result
}

async function inspectSafeChapterNavElement(item: Locator, origin: string) {
  try {
    const info = await item.evaluate((el) => {
      const parentLi = el.closest('li')
      return {
        id: el.id || parentLi?.id || '',
        dataUrl: el.getAttribute('data-url') || '',
        href: el.getAttribute('href') || '',
        title: el.getAttribute('title') || '',
        text: (el.textContent || '').replace(/\s+/g, '').trim(),
        target: el.getAttribute('target') || '',
        openType: parentLi?.getAttribute('opentype') || '',
      }
    })
    if (info.target === '_blank' || info.openType === '1') return ''
    const raw = info.dataUrl || (isNavigableHref(info.href) ? info.href : '')
    if (raw) {
      const abs = toAbsoluteUrl(raw, origin)
      if (abs && isNonChapterPageUrl(abs)) return ''
    }
    return `${info.id}|${info.dataUrl}|${info.href}|${info.title}|${info.text}`
  }
  catch {
    return ''
  }
}

async function findChapterNavUrl(
  page: Page,
  context: Record<string, string>,
) {
  const origin = getUrlOrigin(page.url())

  for (const selector of CHAPTER_NAV_SELECTORS) {
    const urls = await readAttrUrls(
      page.locator(selector),
      ['data-url', 'href'],
      origin,
    )
    for (const base of urls) {
      if (isNonChapterPageUrl(base)) continue
      const url = withCourseQuery(base, context)
      if (url) return url
    }
  }

  const textNavs = page.locator(NAV_TEXT_LINK_SELECTOR)
  const count = await textNavs.count().catch(() => 0)
  for (let i = 0; i < count; i++) {
    const item = textNavs.nth(i)
    try {
      const text = ((await item.textContent()) || '').replace(/\s+/g, '').trim()
      if (text !== '章节') continue
      const urls = await readAttrUrls(item, ['data-url', 'href'], origin)
      for (const base of urls) {
        if (isNonChapterPageUrl(base)) continue
        const url = withCourseQuery(base, context)
        if (url) return url
      }
    }
    catch {}
  }

  return ''
}

async function readAttrUrls(
  locator: Locator,
  attrs: Array<string>,
  origin: string,
) {
  const urls: Array<string> = []
  const count = await locator.count().catch(() => 0)
  for (let i = 0; i < count; i++) {
    const item = locator.nth(i)
    for (const attr of attrs) {
      try {
        const raw = ((await item.getAttribute(attr)) || '').trim()
        if (!raw) continue
        if (attr === 'href' && !isNavigableHref(raw)) continue
        const abs = toAbsoluteUrl(raw, origin)
        if (abs) {
          urls.push(abs)
          break
        }
      }
      catch {}
    }
  }
  return urls
}

function isNavigableHref(href: string) {
  const trimmed = href.trim()
  if (!trimmed) return false
  return !/^(?:javascript:|#)/i.test(trimmed)
}

/**
 * 在页面(含子 frame)里解析章节任务
 * 新版把章节树塞进 iframe, 所以不能只看主文档
 */
export async function collectChapterTasks(
  page: Page,
  context: Record<string, string>,
) {
  let tasks = await parseChaptersInFrame(page.mainFrame(), context)
  if (tasks.length) return tasks

  const frames = page.frames()
  for (const frame of frames) {
    if (frame === page.mainFrame()) continue
    const frameUrl = frame.url()
    if (frameUrl && isNonChapterPageUrl(frameUrl)) continue

    const frameContext = mergeCourseContext(
      context,
      await readCourseContext(frame, frameUrl),
    )
    tasks = await parseChaptersInFrame(frame, frameContext)
    if (tasks.length) {
      LoggerManager.Instance.debug(
        `章节列表来自 iframe: ${frameUrl}`,
      )
      return tasks
    }
  }
  return []
}

/** 在章节页等待异步渲染完成后采集任务, 避免慢网络下固定等待不够导致漏解析 */
export async function waitForChapterTasks(
  page: Page,
  context: Record<string, string>,
  timeout = 6000,
) {
  const deadline = Date.now() + timeout
  while (true) {
    const tasks = await collectChapterTasks(page, context)
    if (tasks.length > 0 || Date.now() >= deadline) return tasks
    await page.waitForTimeout(300)
  }
}

function parseChaptersInFrame(
  frame: Frame,
  context: Record<string, string>,
) {
  return extractChapterNodes(frame).then((nodes) => {
    const seen = new Set<string>()
    const tasks: Array<TaskItem> = []
    for (const node of nodes) {
      const task = toTask(node, context)
      if (!task || seen.has(task.knowledgeid)) continue
      seen.add(task.knowledgeid)
      tasks.push({ ...task, index: tasks.length })
    }
    return tasks
  })
}

async function extractChapterNodes(frame: Frame) {
  try {
    return await frame.evaluate<Array<RawChapterNode>>(() => {
      const result: Array<RawChapterNode> = []
      const nodes = Array.from(
        document.querySelectorAll(
          [
            '[id^="cur"]',
            '[data-knowledgeid]',
            '[data-knowledge-id]',
            'a[href*="knowledgeid="]',
            '[onclick*="knowledgeid"]',
          ].join(', '),
        ),
      )
      for (const node of nodes) {
        const el = node as HTMLElement
        const titleNode = el.querySelector(
          '.chapter_title, .posCatalog_name, .chapter-name, .catalog_name, .catalogTitle, h3, h4',
        )
        const pointsNode = el.querySelector(
          '.catalog_points_yi, [class*="points"], [class*="jindu"], [class*="progress"]',
        )
        result.push({
          id: el.id || '',
          cls: typeof el.className === 'string' ? el.className : '',
          href: el.getAttribute('href') || '',
          onclick: el.getAttribute('onclick') || '',
          knowledgeid: el.getAttribute('data-knowledgeid')
            || el.getAttribute('data-knowledge-id')
            || '',
          title: el.getAttribute('title')
            || (titleNode ? titleNode.textContent || '' : ''),
          points: pointsNode ? pointsNode.textContent || '' : '',
          text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200),
        })
      }
      return result
    })
  }
  catch {
    return []
  }
}

function toTask(node: RawChapterNode, context: Record<string, string>) {
  const knowledgeid = resolveKnowledgeId(node)
  if (!knowledgeid) return null

  const title = cleanTitle(node.title || node.text)
  if (!title) return null

  const isFinish = resolveIsFinish(node)
  const lessCount = isFinish ? 0 : resolveLessCount(node)

  const searchObj = new URLSearchParams()
  searchObj.append('courseid', context.courseid || '')
  searchObj.append('clazzid', context.clazzid || '')
  searchObj.append('cpi', context.cpi || '')
  searchObj.append('num', '0')
  searchObj.append('v', '2025-0424-1038-4')
  searchObj.append('mooc2', '1')
  searchObj.append('isMicroCourse', 'false')
  searchObj.append('editorPreview', '0')
  searchObj.append('crossId', '')
  // 任务点(cards)要的是外壳页的 oldenc, 也就是章节页里的 #enc;
  // 新版外壳把两者分成了 #enc / #oldenc, 旧版只有一个, 所以按 oldenc 优先回退
  searchObj.append('enc', context.oldenc || context.enc || context.stuenc || '')
  searchObj.append('knowledgeid', knowledgeid)

  const task: TaskItem = {
    title,
    link: `${BASE_TASK_URL}?${searchObj.toString()}`,
    searchParams: searchObj.toString(),
    isFinish,
    lessCount: +lessCount,
    knowledgeid,
    index: 0,
  }

  LoggerManager.Instance.debug(`获取 ${task.title} 任务数据成功`)
  return task
}

function resolveKnowledgeId(node: RawChapterNode) {
  const candidates = [
    node.knowledgeid,
    node.id.match(/^cur(\d+)$/i)?.[1] || '',
    node.href.match(/knowledgeid=(\d+)/i)?.[1] || '',
    node.onclick.match(/knowledgeid[='"\s:]+(\d+)/i)?.[1] || '',
    node.text.match(/knowledgeid=(\d+)/i)?.[1] || '',
  ]
  for (const candidate of candidates) {
    // 超星的 knowledgeid 都是长数字, 短数字基本是别的 id
    if (/^\d{5,}$/.test(candidate)) return candidate
  }
  return ''
}

function resolveIsFinish(node: RawChapterNode) {
  const text = `${node.text} ${node.cls}`
  if (/未完成|未学完/.test(text)) return false
  if (/finish|complete|done/i.test(node.cls)) return true
  return /已完成|已学完/.test(node.text)
}

function resolveLessCount(node: RawChapterNode) {
  const points = node.points.replace(/[^\d]/g, '')
  if (points) return +points
  const matched = node.text.match(
    /(\d+)\s*(?:个)?\s*(?:任务点|待学|待完成|未完成)/,
  )
  return matched ? +matched[1] : 0
}

function cleanTitle(raw: string) {
  return raw
    .replace(/\s+/g, ' ')
    .replace(
      /(?:未完成|已完成|已学完|待完成|任务点|学习进度|查看详情|展开|收起)/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
}

function withCourseQuery(
  base: string,
  context: Record<string, string>,
) {
  let url: URL
  try {
    url = new URL(base)
  }
  catch {
    return ''
  }

  const params = url.searchParams
  const values: Record<string, string> = {
    courseid: context.courseid || params.get('courseid') || params.get('courseId') || '',
    clazzid: context.clazzid || params.get('clazzid') || params.get('clazzId') || '',
    cpi: context.cpi || params.get('cpi') || '',
    ut: params.get('ut') || context.ut || context.heardUt || 's',
    t: params.get('t') || context.t || '',
    stuenc: params.get('stuenc') || context.stuenc || context.enc || '',
  }

  for (const key in values) {
    if (values[key]) params.set(key, values[key])
  }

  return url.toString()
}
