import type { Page } from 'playwright';
import { BASE_READ_URL } from '../../consts';
import { EVENTS_ENUM } from '../../enum';
import { DataManager } from '../../runtime/DataManager';
import EventManager from '../../runtime/EventManager';
import { LoggerManager } from '../../runtime/LoggerManager';
import type { TaskItem } from '../../types';
import { waitForRandomTime } from '../../utils';

/**
 * 阅读文档的 id 一般挂在 `data='{"id":"xxx"}'` 里, 但挂载位置各版本不同:
 * 老皮肤挂在 iframe 上, 新皮肤挂在附件卡片(li/div)上
 */
const DOC_DATA_SELECTORS = [
  'iframe[data]',
  '.ans-attach-online[data]',
  '.ans-attach-ct[data]',
  '[data-docid]',
];

/**
 * 找出阅读文档的 id
 *
 * 全程短超时探测: 页面里没有 iframe 时不会再干等 30 秒,
 * 找不到就交给上层跳过, 不把整轮跑崩
 */
export async function resolveDocId(page: Page) {
  const deadline = Date.now() + 5000;

  while (Date.now() < deadline) {
    for (const selector of DOC_DATA_SELECTORS) {
      try {
        const loc = page.locator(selector).first();
        if ((await loc.count()) === 0) continue;

        const raw = await loc.getAttribute('data');
        if (!raw) continue;

        try {
          const json = JSON.parse(raw);
          const id = json?.id ?? json?.docid ?? json?.objectid;
          if (id) return String(id);
        }
        catch {
          // data 不是 JSON, 换下一个选择器
        }
      }
      catch {}
    }

    // 有的版本把文档地址直接写在链接里
    try {
      const link = page.locator('a[href*="/mooc-ans/course/"]').first();
      if ((await link.count()) > 0) {
        const href = (await link.getAttribute('href')) || '';
        const matched = href.match(/\/course\/(\d+)\.html/);
        if (matched) return matched[1];
      }
    }
    catch {}

    await page.waitForTimeout(300);
  }

  return '';
}

export async function execReadTask(
  page: Page,
  task: TaskItem,
) {
  if (DataManager.Instance.globalTaskLink !== task.link) {
    LoggerManager.Instance.warn(
      `阅读任务 ${task.title} 与当前任务点不一致, 跳过`,
    );
    EventManager.Instance.emit(EVENTS_ENUM.TASK_DONE, task);
    return;
  }

  // 有些皮肤直接把文档读器开在当前页, 这时等一会儿就算完成
  const openedHere = await page
    .locator(
      '.docReader, #docReader, iframe[src*="/mooc-ans/course/"]',
    )
    .count()
    .catch(() => 0);

  if (openedHere > 0) {
    LoggerManager.Instance.info(
      '当前页面已经是阅读页面, 正在等待完成阅读（大约2-4秒）',
    );
    await waitForRandomTime(3000);
    LoggerManager.Instance.success('完成阅读章节');
    EventManager.Instance.emit(EVENTS_ENUM.TASK_DONE, task);
    return;
  }

  const docId = await resolveDocId(page);

  if (!docId) {
    LoggerManager.Instance.warn(
      `${task.title} 没有找到阅读文档地址, 跳过该任务, 当前页面: ${page.url()}`,
    );
    EventManager.Instance.emit(EVENTS_ENUM.TASK_DONE, task);
    return;
  }

  LoggerManager.Instance.info(
    `阅读文档 id: ${docId}, 正在打开文档页面...`,
  );

  await page.goto(`${BASE_READ_URL}/${docId}.html`);
  await page.waitForLoadState('domcontentloaded');

  LoggerManager.Instance.info(
    '当前页面为阅读页面, 正在等待完成阅读（大约2-4秒）',
  );
  await waitForRandomTime(3000);

  LoggerManager.Instance.success('完成阅读章节');
  EventManager.Instance.emit(EVENTS_ENUM.TASK_DONE, task);
}
