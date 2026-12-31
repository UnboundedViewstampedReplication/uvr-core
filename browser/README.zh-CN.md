# 浏览器集群仿真

一个教学用、独立运行的小型 UVR 集群浏览器仿真。它不是 Maelstrom，也不是测试
框架：它是一个把真实 sans-I/O 内核编译为 WebAssembly 运行、并在其周围仿真时钟
与虚构网络的页面，让协议的工作过程可以被观察。

英文版：[README.md](README.md)

## 边界

边界是 C ABI 接缝（`include/uvr.h`；`docs/uvr-durability-model.md` §12）。
宿主——页面里朴素的 `.mjs` 模块——拥有时间、传输、存储与命名。内核从不睡眠、
从不设定计时器、从不触碰存储。

边界跨越的每个结构体都由 25 字的 ABI 布局记录描述（`uvr_abi_layout`，
`include/uvr.h` 中的 `UVR_ABI_LAYOUT_WORDS`）。宿主持有自己的冻结布局常量，
在运行之前逐字比对模块的记录；不一致时报出第一个分歧的字并让页面停止。接缝的
分配器（`uvr_alloc`）与释放函数（`uvr_free`）拥有宿主缓冲区，每个缓冲区都以
分配时的长度释放；接缝返回的缓冲区则用接缝自己的释放函数回收。

## 仿真

一个按 `(due, seq)` 排序的全局事件队列。

- 超时是一个事件。每个副本的本地时钟以随机时长滴答；主循环把该副本的滴答事件
  排入一次抽样（均值 ± 抖动）所得的时刻。
- 消息是一个事件，携带虚构网络延迟加抖动。

主循环窥视队列头部，用 `setTimeout` 睡过墙钟差值，然后按顺序排空所有到期事件。
每个到期事件步进它的副本，副本发出的发送重新进入队列。网络分区丢弃跨越分区的
发送。

这套机制就是 `web/scheduler.mjs`：`createEventQueue` 拥有 `(due, seq)` 顺序，
`createScheduler` 以注入的时钟为节拍驱动主循环——页面传入 `setTimeout` 包装，
测试传入假时钟——暂停、恢复与变速都会重定基准而不丢失仿真时间。
`web/config.mjs` 导出唯一冻结的 `SIM_CONFIG`：滴答均值与抖动、主副本超时、
三节点集群规模、网络延迟与抖动，以及运行命名空间；驱动仿真的每个模块都读取
这些常量，冻结意味着没有任何东西能在页面运行时改写它们。

传输层本身是 `web/network.mjs`，虚构网络——纯机制：单向延迟、抖动与分区记账。
`createNetwork({ rng, config })` 从注入的有种子 `rng` 中为每次投递延迟抽样：
`latencyBaseMs` 加上 `±latencyJitterMs` 内的均匀抖动，向下保底 1 毫秒，因此一次
运行的延迟可以逐次抽样重放。分区是无序对上的记账：`cut(a, b)` 等于 `cut(b, a)`，
`heal(a, b)` 恢复该对，`healAll()` 清除全部，而 `deliverable(from, to)` 恰在
{from, to} 被切断时为假——副本发给自己的发送永远进不了网络，因为宿主在本地路由
它。跨越分区而在发出时被丢弃的发送计入 `dropped` 计数器，并由 `dropRow(from, to)`
产出冻结的 `drop` 行供页面日志展示。仿真逻辑延迟与抖动保留——真实延迟与损失永不
进入——且该层始终是纯机制：只是记账，绝非对抗性装置（无混沌、无长时压测）；保持
释放与复制是未来的旋钮，两者都未构建。

## 副本

编译好的模块字节只获取一次。每个副本是一个独立冲压出的 WebAssembly 实例，拥有
自己的线性内存，因此副本之间除仿真网络外不共享任何东西。宿主在置备时设定宿主
身份与地址簿（花名册）。

每个冲压实例都躲在自己的包装器之后——中间模块 `web/middle.mjs`——每个宿主 id
一个隔离的对象，驱动自己的 WASM 实例。宿主义务都在包装器内部：每个已发布的步骤
先按 `uvr-sim:<run>:<host>` 把打包日志直写到 `localStorage`，才放出其效果；它
看到的每个 `UVR_APPLY` 都把 `UVR_APPLIED` 喂回去，页面从不知情；其逐节点日志
记录飞行记录仪读取的五种行。页面只接触消息传递边界：`step(input)` 进——每个输
入都用决策自己的逻辑时间盖章，因为内核从不架设定时器——效果与具名拒绝出，外加
观察访问器。

## 存储接缝

日志记录写入 `localStorage`，键为 `uvr-sim:<run>:<host>`。

飞行记录仪在同一边界之后持久化逐节点行：JTD 记录，行键为
`uvr-sim:<run>:<host>:row:<n>`，日志检查点键为 `uvr-sim:<run>:<host>:<seq>`，
读取时逐条解析、校验并结构性冻结——遇到第一条坏记录即失败关闭，并指名该记录
及其错误对。盲目快速运行下的持久化策略是每节点有界环：每次追加都淘汰最旧的
记录，直到该节点回到其记录数与字节上限之内，因此一万事件的运行占用固定足迹——
配额与写入成本都不随运行长度增长——而分析视图要读的最新记录始终在。

诚实说明，直白陈述：内核运行于 `Stability::Volatile`。日志是对易失内核的观察，
不是持久性机制。C ABI 接缝只有置备，没有恢复或转世，因此重启是第一世的置备，
而不是一次脏重开。

## 页面

`lin-kv.html` 是打开运行的页面：一个真正在跑的三节点集群，在一个页面里带视图
切换器（`docs/decision-log.md` 条目 6）——同一次运行的四个视图：

- **run（运行）** — 开始、暂停与速度（0.5×、1×、4×），旁边是集群的当前状态：
  环上的三个朴素圆点，主副本是双环，事件点标出刚刚发生的事（`ui-concept/index.html`
  读取的词汇：节点是朴素圆点，主副本是双环）。
- **cluster（集群）** — 三个副本：身份、角色（主副本或跟随者，用文字说明，绝不仅靠
  颜色）以及它们已提交与已应用的前沿。
- **logs（日志）** — 飞行记录仪：每个节点的行，最新在前，经存储接缝失败关闭的
  `readAll` 读取，因此坏行按其名字被报告，而不是被渲染。
- **analysis（分析）** — 四路判决，由队列、未完成的客户端操作与各副本的前沿导出：
  队列中有记录时是 `still running（仍在运行）`；队列已排空而有操作未完成、或各前沿
  不一致，是 `locked up — a bug（锁死——一个缺陷）`（进展定律，决策日志条目 5）；
  队列已排空、前沿一致且越过零点，是 `converged（已收敛）`；已排空、一致且在零点，
  是 `committed nothing（尚未提交任何东西）`。

客户端消息自发产生、以温和的节奏广播到每个副本：只有主副本以效果作答——跟随者
记录拒绝——操作在第一个携带其操作 id 的应用处完成。页面是浅 DOM 的 Web 组件，
坐在带命名空间的 `sim:command` CustomEvent 之上，其纯 JSON detail 在派发前校验、
在处理时再校验一次。无障碍姿态为 WCAG 2.2 AA：一个 `h1`、地标、跳转链接、可见
焦点、24px 目标（主操作 44px）、状态绝不仅靠颜色、polite 实时区域、减少动态与
强制颜色支持、320px 重排。一条电池把页面结构钉在此规格上，两者漂移即失败。

`unittests.html` 是浏览器内诊断测试页：与命令行运行的同一批测试模块。页面把
固定场景渲染成一张 junit 风格的表格——列为 suite、case、pass/fail、time，
每个场景一行——并带打印样式，整张表格可从 Chrome 的打印对话框干净地打印。

## 契约

RFC 8927 JTD 是每个信任边界上的契约。两个边界 schema 位于 `schemas/`：
`sim-event.jtd.json` 把飞行记录仪的记录集钉死为封闭的 `kind` 判别联合——
`tick`、`deliver`、`send`、`apply`（携带操作 id 供客户端关联）、`refuse`、
`client`、`fault`、`drop`——而 `journal-record.jtd.json` 钉死持久化日志检查点
（`{host, seq, applied_slot, saved_at, journal_b64}`），其 `applied_slot` 即
暂停运行所报告的状态同步核算。schema 经钉定的 `jtd-codegen` `release/0.4.0`
编译为 `generated/*.mjs`（提交入库：`scripts/init.sh` 把生成器取到被忽略的
`.bin/`，`scripts/codegen.sh` 在其存在时重新生成、缺失时校验已提交模块——已
提交校验器缺失或损坏即硬错误），`web/validators.mjs` 各以一个名字再导出：
`validateSimEvent`、`validateJournalRecord`。取值在校验后解析、校验并结构性
冻结：任何东西都不会未经检查地从未知进入应用状态。

## 工具链

浏览器运行树中一字不差的 `.mjs` 文件：零运行时依赖，无打包器，无转译。

- `bun` 与 `bunx` 是唯一的包管理与运行命令。
- TypeScript 是唯一一个钉住版本的 npm 衍生开发工具，隔离在 `browser/` 之下，
  绝不到达页面：`typescript` 包加上它自己的 `@typescript/<platform>` 编译器
  二进制，再无其他。它只是 JSDoc 类型检查器，以 `--noEmit` 运行：没有 `.ts`
  文件、没有 `.d.ts` 文件、没有产物、没有转译。它在 `package.json` 中钉住精确
  版本，并以 `bun install --no-save` 安装，因此钉住的版本就是锁，它带来的集合
  就是检查器本体与它的平台二进制。
- `jtd-codegen` 是一个钉住版本的独立二进制，由提交的脚本取到 `browser/.bin/`。
  该目录是生成的工具，从不提交。

每个 `.mjs` 文件都带 JSDoc 类型，并由 `bunx tsc --noEmit` 把关。

## 检查

在仓库根目录，`make wasm` 构建页面获取的
wasm32-unknown-unknown cdylib：`browser/wasm/uvr.wasm`。它是生成产物，从不提交。

在 `browser/` 中：

- `make check` 先运行契约 codegen 步骤——当钉定的生成器存在于 `.bin/` 时从
  `schemas/` 重新生成 JTD 校验器，不存在时校验已提交的那些——然后在 bun 下运行
  测试模块，最后运行 `bunx tsc --noEmit`。
- `make serve` 在 `http://localhost:8271` 提供页面。

测试模块在两个运行器中运行——命令行的 bun 与浏览器的 `unittests.html`——两者
都加载真实的 `browser/wasm/uvr.wasm`。产物缺失是硬失败，并指名 `make wasm`。

## 浏览器基线

当前主流的 Chrome、Edge、Firefox 与 Safari。原生 ES 模块、顶层 `await`、
`WebAssembly`、`fetch`、`localStorage` 与 `AbortController` 是底线。架构中
不放置旧浏览器转译层。
