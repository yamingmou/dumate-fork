# dumate-fork

**给百度搭子（DuMate）补上「任务分支」。**

搭子内部本来就有这个能力，只是当前账号类型不给入口。这个工具调它自己的接口，把分支做出来。

```bash
node bin/dumate-fork.mjs fork <会话id>
```

刷新搭子侧边栏，分支就出现在会话列表里。原会话一个字不动。

---

## 它解决什么

一条长会话聊到一半，想换个方向试，只能另开一个从头再来。

搭子其实支持「任务分支」——从某条消息处切开，此前上下文带进分支，原会话不受影响。但界面上没有这个入口。

我们查了一下，结论是：

- **这个能力在产品里是存在的**（界面上有整套分支文案），只是当前账号类型看不到入口
- **不是因为「灰度没开」**，所以等下去不会等出按钮

至于是哪种账号能看到——**我们只验证了自己的账号看不到**。企业账号能不能用，我们没有账号可测，不替产品做任何承诺。

这个工具就是补上那个按钮。

> 排查过程记在 [docs/how-we-figured-out.md](./docs/how-we-figured-out.md)（只讲思路和现象，不涉及产品的内部实现）。

## 它是从哪里来的

2026 年 11 月 29 日，北京亦庄，**OPC 超级派暨 iCAN 2026 全国总决赛**。我在其中的 **OPC 开放麦（Open Show）** 做了一段分享。

活动由北京经济技术开发区（北京亦庄）举办，主题「AI 派生万物」。
北京市政府门户网站有报道：[OPC 超级派暨 iCAN2026 全国总决赛在北人亦创国际会展中心举办](https://www.beijing.gov.cn/ywdt/gzdt/202612/t20261201_4961942.html)。

分享结束后，有位观众过来问：「我日常用百度搭子，想给会话打个分支，找不到入口，能做吗？」

于是就有了这个项目。

<p align="center">
  <img src="./docs/assets/opc-openmic-stage.jpg" width="300" alt="OPC 开放麦 · 分享现场">
  <img src="./docs/assets/opc-openmic-audience.jpg" width="300" alt="OPC 开放麦 · 台下">
</p>

**这是这个仓库存在的唯一原因** —— 不是我想研究这个客户端，是那天有人站在台下问了一句。

我上一个同类项目是 [qw-edit](https://github.com/yamingmou/qw-edit)（千问办公的编辑撤回/重新生成）。那个最后被官方原生实现，归档了。这次是同一套判断方法，换了个客户端。

> **和 [session-fork-core](https://github.com/yamingmou/session-fork-core) 的关系**
> 那个是长期维护的通用引擎，用「存储级复制」支持 6 个产品。
> **本项目独立**：搭子内部有 fork 接口，所以这里走「调它自己的接口」，形态天然原生。两者不共享代码，也不做适配器。

## 怎么装

> **先分清一件事**：这个工具**操作的对象只有一个 —— 百度搭子**。
> 它本身是个普通的 Node 脚本，和你的 AI 助手是两回事：助手只是替你把命令跑了，
> 真正被读写的、被分叉的，始终是搭子里的会话。
> 所以：**助手用哪个都行，但机器上必须装着并登录着百度搭子。**

**你不用敲命令。** 把这个仓库的地址丢给你的 agent，说一句：

> 帮我装一下这个：https://github.com/yamingmou/dumate-fork
> 装好之后，以后我说「给这个会话打个分支」，你就用它。

agent 会自己 clone、检查环境、跑通自检。**装完你只需要记住一句话。**

### ⚠️ 装完还要装「技能」这一步

**「能跑」不等于「装上了」。**

`doctor` 通过只说明工具能用，但新会话的 agent **不会自动知道有这个工具** —— 除非你把 `SKILL.md` 放进它的技能目录。

一句话让 agent 做：

> 跑 `node dumate-fork.mjs install`，把它装进技能目录。

或者你自己指定位置：

```bash
node dumate-fork.mjs install                    # 自动探测已知技能目录
node dumate-fork.mjs install --to <技能目录>     # 指定位置
node dumate-fork.mjs uninstall                  # 卸载
```

它会探测 `~/.workbuddy/skills`、`~/.claude/skills`、`~/.codex/skills` 等常见位置，把 `SKILL.md` + 自包含的 `dumate-fork.mjs` 一起放进去。

**装完之后开一个新会话。** 当前会话里 agent 不会重新加载技能列表。

> 如果你就是想手动跑命令，不装技能也行 —— 那样只是少了「新会话自动识别」这一层。

### 如果你想更快：单文件

整个工具就是一个 `.mjs` 文件，零依赖。不用 clone，下载一个文件就能跑：

```bash
curl -fsSL https://raw.githubusercontent.com/yamingmou/dumate-fork/main/dist/dumate-fork.mjs -o dumate-fork.mjs
node dumate-fork.mjs doctor
```

Windows PowerShell：

```powershell
curl.exe -fsSL https://raw.githubusercontent.com/yamingmou/dumate-fork/main/dist/dumate-fork.mjs -o dumate-fork.mjs
node dumate-fork.mjs doctor
```

两种方式功能完全一样。完整 clone 约 700K（压缩包约 150K）。

### `git clone` 失败怎么办

有人的网络会拦 `github.com` 的 git 协议（报 `CONNECT tunnel failed` / `502`）。三种绕法，任选：

```bash
# 1. 用归档包（推荐，走 codeload 域，通常不被拦）
curl -fL https://codeload.github.com/yamingmou/dumate-fork/tar.gz/refs/heads/main -o df.tar.gz
tar -xzf df.tar.gz && cd dumate-fork-main

# 2. 换 SSH
git clone git@github.com:yamingmou/dumate-fork.git

# 3. 干脆不要仓库 —— 只下那一个文件（见上一节）
```

> ⚠️ 用归档包解出来的目录**没有 git 历史**，将来 `git pull` 会失败。只是能用，不是完整克隆。

### 三种扔给 agent 的方式（任选）

| 方式 | 怎么做 |
|---|---|
| **给仓库地址** | 直接把 `https://github.com/yamingmou/dumate-fork` 发过去，说「装这个」 |
| **给压缩包** | 下载 zip 拖进对话框，说「装这个」 |
| **给这段话** | 复制下面整段，粘给 agent |

```
请帮我安装 dumate-fork（给百度搭子补任务分支的工具）：
https://github.com/yamingmou/dumate-fork

要求：
1. clone 到本地任意目录，记住这个目录的绝对路径
2. 确认 Node.js ≥ 18（没有就帮我装）
3. 在该目录下跑 `node bin/dumate-fork.mjs doctor` 自检，把结果告诉我
4. 自检失败就按报错提示我操作（最常见是「先在搭子里发一条消息」再重试）
5. 装好后读一遍仓库里的 SKILL.md，以后我说「给这个会话打个分支」你就照它做

注意：以后执行时用绝对路径，别假定当前目录。
```

### 装好之后怎么用

**用一句话就够了：**

> **「给这个会话打个分支」**

agent 会自己去列会话、找断点、调接口。你只需要刷新一下搭子的侧边栏，分支就在那儿了。

想指定从哪切开：

> 「从这个会话的『下一步你可以选』那条消息打个分支」

**如果 agent 说找不到会话**，让它先跑一次 `doctor`——通常是搭子启动后还没发过消息（日志里还没有 key）。

### 前置条件

- **Node.js ≥ 18**（`fetch` 是 18 才有的）
- **百度搭子已登录，且发过至少一条消息** —— 工具要从日志里读凭据
- macOS / Windows / Linux 都可以（macOS 已实测，另两个待你反馈）

### 第一次为什么慢

说清楚，免得你以为工具本身有问题：

| 环节 | 耗时 | 能不能省 |
|---|---|---|
| 下载代码 | 1–5 秒（约 700K） | 已经很快 |
| 解压 / 安装依赖 | **0 秒**（零依赖） | — |
| 跑自检 | 0.1 秒 | — |
| **装 Node.js** | **3–10 分钟**（视网络） | ⚠️ **不能**。Windows 上要下载安装包、走向导、重开终端 |
| **agent 摸索环境** | 1–5 分钟 | ✅ 已优化：`doctor` 现在**一次列全所有前置条件**，不用试错 |

**真正的大头是装 Node.js。** 如果你机器上已经有 Node ≥ 18（`node -v` 能出版本号），整个安装通常十几秒。

如果已经装了 Node 却还是慢，多半是 agent 在反复试 —— 让它先跑 `node dumate-fork.mjs doctor`，输出会直接告诉它缺什么。

---

## 如果你要用命令行

以下全部是 agent 在背后做的动作。**只有想手动控制时才需要看。**

```bash
git clone https://github.com/yamingmou/dumate-fork.git
cd dumate-fork

node bin/dumate-fork.mjs doctor          # 自检
node bin/dumate-fork.mjs list            # 看有哪些会话
node bin/dumate-fork.mjs messages <id>   # 看消息（拿到消息 id）
node bin/dumate-fork.mjs fork <id>       # 分叉
```

### 实际输出

```bash
$ node bin/dumate-fork.mjs doctor
DuMate 运行时
  workspace   ws_0000000000ff
  port        <port>
  credential  a1b2c3d4…8f90
  directory   /Users/you/.qianfan/workspace/<account>

健康检查 ... ok
会话列表 ... 6 个

一切正常。

下一步
  node /…/bin/dumate-fork.mjs list
  node /…/bin/dumate-fork.mjs fork <会话id>
```

```bash
$ node bin/dumate-fork.mjs list
共 6 个会话

  ses_a1b2c3…E0001  本地  季度数据分析
  ses_a1b2c3…E0004  云端  产品定位讨论
  …
```

```bash
$ node bin/dumate-fork.mjs fork ses_a1b2c3d4e5f6a7b8EXAMPLE0001 \
    --msg msg_f1e2d3c4b5a69788EXAMPLE00b

准备分叉
  源会话   季度数据分析
  cutoff   msg_f1e2d3…E000b

调用产品原生 fork ... ok

完成
  分支 id   ses_a1b2c3d4e5f6a7b8EXAMPLE0002
  标题      季度数据分析（3）
  执行环境  desktop
```

刷新侧边栏，分支就出现了，顶部带一行「从 季度数据分析 创建的分支」，点它回跳原会话。

### 全部命令

| 命令 | 作用 |
|---|---|
| `doctor` | 自检：一次列出所有前置条件 |
| `list` | 列出会话（标出本地/云端） |
| `messages <id> [--limit N]` | 看消息，附消息 id |
| `fork <id>` | **从最后一条已结束的回复**分叉（推荐） |
| `fork <id> --msg <消息id>` | 从指定消息分叉 |
| `fork <id> --dry-run` | 只看计划，不写入 |
| `install` / `install --to <目录>` | 装进技能目录 |
| `uninstall` | 卸载 |

> **拆分点必须是已经跑完的回复。** 用户发的消息本身不算「结束」，
> 拿它当拆分点会被产品拒绝。不给 `--msg` 时工具会自动选，这是最稳的用法。

## 它不做什么

三条自己划的线：

- **不改客户端本体** —— 不修改客户端文件，自动更新不受影响
- **不改用户数据** —— 不直接写数据库；调的是产品自己的接口，让它自己写
- **不联网** —— 只连 `127.0.0.1`，工具自身不发起任何外部请求
- **不开调试端口** —— 不需要 CDP

失败的方式是安全的：拿不到 key 就报错退出，不写任何东西。

## 它为什么是安全的

不碰客户端，只做三件事：

1. **从产品自己的运行日志里拿到本地调用凭据**（它把凭据写进了调试日志）
2. **探测本地服务的端口**（端口每次启动都变，所以探测，不写死）
3. **调产品自己的接口**做分支

关键点：**第 3 步跑的是产品自己的逻辑，不是我们另写一套。** 所以落库形态天然正确，不需要我们理解它的内部结构。

> 失败的教训写在 [docs/how-we-figured-out.md](./docs/how-we-figured-out.md)。

细节只写到「思路」这一层，见 [docs/how-we-figured-out.md](./docs/how-we-figured-out.md)。

## 一个使用上的提醒

**分支只在本地会话上可用。**

会话有两种执行环境（本地 / 云端），`list` 里会标出来。云端会话走的是服务端，这个工具不适用。

如果你在云端会话上试，会失败——**这是预期行为，不是 bug。**

## 边界

- **只适用本地会话**。`list` 里标「云端」的走服务端，本地接口不认。
- **key 每次启动变**。工具每次运行重读，不用你管。
- **跟版本耦合**。日志格式变了就取不到 key，这时工具报错退出，不会损坏任何东西。
- **平台**：macOS 已实测。Windows / Linux 代码路径已按各平台约定写好（Electron 是跨平台的），但**我没有真机验证过** —— 如果你在这两个平台上跑，遇到问题请开 issue，把 `doctor` 的输出发我（**发之前把凭据那行打码**）。
- **企业版 / 云端会话 / Windows 未验证**。详见 [docs/how-we-figured-out.md](./docs/how-we-figured-out.md) 的「没验证到的」一节。

> 本文档所有示例里的会话 id、消息 id、账号、路径、标题**都是虚构的**。
> 仓库带一个发布前闸门 `npm run check`，会自动拦真实 id / key / 账号 / 路径 / 邮箱。

## 安全提示

- 本工具读的是**你自己机器上的日志**，里面有你的本地调用凭据。**别把日志贴到公开地方。**
- 请勿在不受信任或多人共用的机器上使用。
- 这是本地提权面（任何能读该日志的进程都能调接口）。请自行判断风险。

## 免责声明

**这不是官方工具。** 本项目由个人开发，与百度、百度智能云、DuMate（百度搭子）官方**没有任何关联**，未获官方认可或授权。相关名称归其官方团队所有。

本工具按「现状」提供，不附带任何保证。**不修改客户端本体不等于被官方允许**——客户端的使用条款可能限制自动化控制或修改运行行为，请在安装前自行确认相关条款。使用第三方工具增强客户端产生的任何后果由使用者自行承担。

**如果官方将来开放了个人版入口，请直接用官方功能，本项目会归档。**

## 许可

[MIT](./LICENSE)

---

*一个自用工具。它最好的结局就是被官方取代。*
