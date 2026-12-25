# PCL2 个性化主页

[![GPLv3 License](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
![GitHub last commit](https://img.shields.io/github/last-commit/wlasfjdskfj/pcl-homepage)

> 本项目暂停更新，只进行服务器维护
> 
> 暂时不考虑恢复更新，请自行 fork 后修改代码使用

基于 Cloudflare Pages + Pages Functions（KV / D1）的 [Plain Craft Launcher 2](https://github.com/Meloong-Git/PCL) 自定义主页与动态配置后台。

预览页面：https://www.mkejga.de5.net/  
仓库地址：https://github.com/wlasfjdskfj/pcl-homepage

## 现在有什么

### 主页（`/` 或 `/Custom.xaml`）

- 日期、时段问候、每日一言（同一天同一 IP 固定，可在后台自定义）
- 节日横幅与倒计时：支持公历节日、农历节日和后台自定义节日/纪念日
- 幸运数字、幸运颜色（同 IP 同日固定）
- 按访问者公网 IP 定位的实时天气：主源 apihz（中国气象局），失败自动回退 `ipwho.is + Open-Meteo`，结果统一写 KV 缓存 1 小时
- 玩家 ID（PCL 的 `{user}` 标记）与公网 IP 展示
- 必应每日壁纸卡片（GitHub Actions 每 12 小时生成，拉取失败回退 `kkange.png`）
- 一键内存优化、清理垃圾、刷新页面
- 更多功能入口（通过 PCL「打开帮助」加载 `/panel.json` → `/panel.xaml`）
- 访问者 IP 封禁、服务器维护模式、维护白名单（主页和面板共享封禁规则）

### 更多功能面板（`/panel.xaml`）

- 每日一题：123 道 MC 题，按 IP 与北京时间日期每天一题（题库见 `functions/_lib/quiz.js`）
- 神秘彩蛋：50 条内容按 IP 与日期每天一条（见 `functions/_lib/content.js`）
- 画板与实用链接
- 横幅插图随季节与天气自动切换（`images/quiz/`，点图可看大图）

### 后台（`/admin`）

- 访问统计：D1 持久化、国家/地区分布、配额概览
- 公告（单条 / 多条轮播）、每日一言、倒计时、自定义节日、IP 封禁、维护模式与预计时间、天气缓存重置
- KV 存储查看与删除（关键系统键在服务端强制保护）
- 内置音乐试听/管理（`music/music.json` 加自定义音频直链）
- 登录安全：HttpOnly + Secure + SameSite=Strict Cookie、D1 会话；同一 IP 10 分钟内连续失败 5 次锁定 5 分钟

## 使用方式

### 作为 PCL2 下载源

打开 PCL2 → **设置 → 下载 → 下载源** → **自定义** → 输入：

```text
https://www.mkejga.de5.net/
```

### 本地文件使用

下载本仓库的 `Custom.xaml` 放进 PCL2 所在目录，然后在「设置 → 启动器 → 自定义主页」选择「本地文件」。

## 部署与配置

部署在 Cloudflare Pages：静态资源直接从仓库根目录发布，`functions/` 下的文件作为 Pages Functions 生效。无需本地打包。

### 绑定的云服务

| 绑定名 | 类型 | 用途 |
| --- | --- | --- |
| `HOMEPAGE_KV` | KV Namespace | 天气缓存、公告/一言/节日/维护/封禁等运行配置 |
| `STATS_DB` | D1 Database | 访问统计、后台会话、登录失败限速、音乐自定义列表（数据表首次使用时自动创建） |

### 环境变量（Pages → Settings → Environment variables）

| 变量名 | 必需 | 说明 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | 使用后台时必需 | `/admin` 登录密码，建议高复杂度随机字符串 |
| `APIHZ_ID` / `APIHZ_KEY` | 可选（天气主源） | apihz 接口凭证；不配置则天气直接走 Open-Meteo 备用链 |
| `CF_API_TOKEN` / `CF_ACCOUNT_ID` | 可选 | 后台读取 Cloudflare 配额用 |

`GITHUB_TOKEN` 在 GitHub Actions 中自动生成，用于工作流把生成后的壁纸 URL 提交回仓库。

## 本地开发与验收

依赖：Python 3.12+、Node.js（仓库已声明 `"type": "module"`，测试零第三方 npm 依赖）。

```bash
# 安装 Python 依赖（生成脚本与体检需要）
pip install -r requirements.txt

# 1. Node 回归测试（天气缓存、登录限速、节日匹配、占位符替换等）
npm test

# 2. Python XML 严格解析验收（中间件组装后的主页与面板）
python -m unittest discover -s tests -p "test_*.py"

# 3. 一键体检（加 --offline 跳过线上请求）
python scripts/doctor.py --offline

# 4. 手动重新生成壁纸与面板生成物
python scripts/generate.py
```

### 改代码时的注意点

- **静态版式改 `templates/*.tpl`**，然后运行 `python scripts/generate.py`；不要只手改根目录的 `Custom.xaml` / `panel.xaml`，否则下次定时任务会覆盖。
- **按人/按天变化的数据改 `functions/_middleware.js`**（占位符列表），模板里保留对应的 `__XXX__` 或 `<!-- __XXX__ -->` 标记。
- 后台写入的文本/属性进 XAML 前必须经过 `escapeXaml` / `escapeXamlAttr`；用 JS 替换占位符时用函数回调 `() => value`，避免 `$&` 被当成特殊替换符。
- **配置生效延迟**：封禁/维护/白名单有 10 秒实例内短缓存，公告/一言/节日等内容配置有 30 秒短缓存；天气版本号有 20 秒短缓存（后台「重置天气缓存」在最多约 20 秒内全局生效）。
- 定时工作流（`.github/workflows/generate.yml`）在每次定时/手动运行前会先执行上述回归测试、模板检查和离线体检，失败不会推送坏页面。

## 目录结构

```text
.
├── Custom.xaml / panel.xaml / panel.json  # 生成物与面板元数据
├── Custom.xaml.version                    # 版本时间戳（强制 PCL 更新）
├── functions/
│   ├── _middleware.js                     # 动态替换主页/面板、拦截封禁与维护
│   ├── admin.js                           # 后台页面与管理接口
│   └── _lib/                              # 天气、农历、题库、KV 缓存、登录限速等模块
├── templates/                             # 主页与面板模板
├── images/  music/                        # 横幅选图池与音频资源
├── scripts/                               # 生成脚本、一致性校验、doctor.py 体检
├── tests/                                 # Node 回归测试 + Python XML 解析验收
├── site/                                  # 仓库的网页介绍页
└── docs/                                  # 优化记录
```

## 常见问题

**PCL 里主页不更新？**  
在 PCL「自定义主页」里点刷新；`Custom.xaml.version` 每次访问都会返回新时间戳，正常配置下 PCL 会自动重新下载。

**天气一直显示「天气获取失败」？**  
检查 `APIHZ_ID` / `APIHZ_KEY` 是否正确；主源不可用时应自动走备用源。也可以在后台点击「重置天气缓存」，并确认 KV 绑定正常。

**后台登录提示“尝试次数过多”？**  
同一 IP 连续输错 5 次会锁 5 分钟，等待锁定结束即可。限速数据存在 D1 表 `admin_login_limits`。

**改了后台配置怎么没立刻变？**  
封禁/维护最多约 10 秒生效，普通文案配置最多约 30 秒生效，稍等并刷新即可。

## 致谢与许可

- 项目图标：复刻纸（复刻者自命名）
- 本项目代码采用 [GPLv3](LICENSE) 开源；请勿将页面用于商业用途。
