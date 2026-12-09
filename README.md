# chaoxing

基于 Playwright 的超星（学习通）命令行自动刷课与章节测验工具，支持多账号隔离存储、字体混淆解密（基于 [chaoxing_solution_of_font_confusion](https://github.com/TellMeYourWish/chaoxing_solution_of_font_confusion)）与 DeepSeek 自动答题。

登录命令同时支持超星与智慧树（知到），目前仅超星实现了自动刷课流程。

## 安装

环境要求：Node.js >= 18。

```bash
npm install -g chaoxing
npx playwright install chromium
```

本地源码运行：

```bash
pnpm install
npx playwright install chromium
pnpm build
```

## 快速开始

```bash
# 1. 登录（默认密码登录；-q 扫码，-v 短信验证码需配合 -s）
chaoxing login -q

# 2. 查看已登录账号及序号/hash
chaoxing ls

# 3. 执行刷课（-i 1 表示最近登录的账号）
chaoxing run -i 1
```

## 配置

支持通过 `.env` 配置默认值，加载优先级从高到低为：

1. 命令行参数
2. 账号本地缓存（`~/.chaoxing/<hash>/cache/`，记录上次刷课的课程与章节）
3. 账号私有配置：`~/.chaoxing/<hash>/.env`
4. 当前目录 `.env`
5. 全局配置：`~/.chaoxing/.env`

配置模板：

```env
PHONE=13800000000
PASSWORD=your_password
PLATFORM=chaoxing          # chaoxing(默认) / zhihuishu
DEEPSEEK_API_KEY=sk-xxxxxx # 留空则跳过章节测验
COURSE=国学智慧
TASK=第一章
COURSE_BTN_INDEX=2         # 旧版入口兜底用，通常无需设置
```

说明：账号会话、缓存与日志按 MD5 哈希隔离保存在 `~/.chaoxing/<hash>/`，控制台与日志默认对手机号做脱敏处理。

## 命令

### `run` 执行刷课

```bash
chaoxing run -i 1
chaoxing run -c "电影艺术" -s
chaoxing run -o
```

| 参数 | 缩写 | 说明 |
| :--- | :--- | :--- |
| `--phone <string>` | `-p` | 手机号，或 `chaoxing ls` 中的 hash |
| `--index <string>` | `-i` | 按 `chaoxing ls` 序号选账号，`1` 为最近登录 |
| `--platform <string>` | `-l` | 平台，默认 `chaoxing`（`zhihuishu` 暂未支持刷课） |
| `--course <string>` | `-c` | 指定课程名，留空从第一门开始 |
| `--task <string>` | `-t` | 指定起始章节名，留空从第一章开始 |
| `--btnIndex <string>` | | 旧版课程页导航栏章节位置（从 1 开始，默认 2） |
| `--show` | `-s` | 显示浏览器窗口，用于手动处理验证码或排查页面 |
| `--onlyVideo` | `-o` | 只刷视频不答题 |
| `--force` | `-f` | 强制从视频开头重新播放 |

### 账号与调试命令

- **`login`**：登录并保存持久化会话。支持 `-p <手机号|hash>`、`-i <序号>`、`-w <密码>`、`-l <chaoxing|zhihuishu>`、`-q`（终端直接绘制二维码并保存 PNG 到 `~/.chaoxing/<hash>/`）、`-v`（验证码，需配合 `-s`）、`-s`。超星与智慧树会话分别保存为 `auth/user.json` 与 `auth/zhihuishu.json`。
- **`debug`**：以独立进程启动可视化浏览器并交还给用户（程序退出后窗口不关闭）。已有有效凭证时直接打开平台首页，失效时可加 `-q` / `-w` 重新登录；支持同时传多个 `-p`（逗号分隔或重复传参）并与 `-i` 混用，启动后输出 CDP 调试端口与用户目录。
- **`ls`**：列出已登录账号的序号、hash、平台、备注、账号与最近登录时间。
- **`alias`**：设置、查看或清除账号备注，例如 `chaoxing alias -i 1 大号`、`chaoxing alias -i 1`、`chaoxing alias -i 1 --clear`。
- **`reselect`**：重新拉取并选择待刷课程（`-p <手机号>`）。
- **`clear`**：清除指定账号（`-p` / `-i`）或全部账号（`-a`）的缓存与进度。
- **`where`**：打印指定账号目录（`-p` / `-i`）或全局数据目录（`-g`）。

## 排查与开发

- **滑块或验证码**：加 `-s` 运行，或先用 `chaoxing debug` 打开窗口手动完成验证。
- **Linux 无头环境**：运行 `run` 时不要加 `-s`，并确保已安装 Playwright 系统依赖。
- **页面解析失败**：日志会输出命中的策略（如 `课程列表页面:`、`章节页面(iframe|切换导航|导航|拼接):`）。解析逻辑集中在 `src/parsers/`（`pageContext.ts`、`courseList.ts`、`chapterList.ts`），遇到新版 DOM 变化时可直接补充对应选择器；平台登录适配位于 `src/platforms/`。

## 许可协议

[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)
