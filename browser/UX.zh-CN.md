# UVRScope 播放体验

## 权威与视觉语言

UVRScope 回放磁带；它不在浏览器中运行集群。环、副本、日志、飞行中的消息、暂停符号、
暂停时的方向箭头和圆形超时弧使用受 [RaftScope](https://github.com/ongardie/raftscope)
启发并保留来源署名的视觉语言。这是一个 UVR 演示，不是对 RaftScope 录像的复刻：本规范和
操作员反馈是验收权威，不要求视频比对。

安静加载是明确设计：新页面暂停在视频零点，按下 Play 之前没有动画。

磁带时间和视频时间是不同的量。磁带时间是模拟记录的不可变逻辑时间；视频时间是确定性的
呈现时钟。编译后的显示计划可以拉伸、压缩或保持磁带区间，也可以为消息添加虚构的中间帧、
引入保持或终点保持。这些操作都不会改写磁带事实。

默认视频速率在速度 1 下每墙钟秒推进 10 个显示毫秒。固定速度集合为 `1`、`2`、`4`；每个
速度都精确倍增该速率。这些是 UVR 演示默认值，不是从录像推断的值。

| 设置 | 每墙钟毫秒的显示毫秒 | 每墙钟秒的显示毫秒 | 每个 60 Hz 帧的显示毫秒 |
|---|---:|---:|---:|
| 1 | 0.01 | 10 | 1/6 |
| 2 | 0.02 | 20 | 1/3 |
| 4 | 0.04 | 40 | 2/3 |

## 作者面向的播放配置

播放和呈现在播放器元素上配置。实时页面的完整声明为：

```html
<!-- UVR 演示时序。播放和构图绝不会改写磁带事实。 -->
<uvrscope-player
  id="player"
  data-playback-display-ms-per-wall-second="10"
  data-playback-frames-per-second="60"
  data-playback-frame-gap-rebase-ms="500"
  data-display-fact-hold-ms="0"
  data-message-min-motion-ms="250"
  data-message-motion-scale-percent="100"
  data-message-tail-hold-ms="100"
  data-message-gap-ms="0"
  data-message-easing="linear"
  data-heartbeat-interval-ms="50"
  data-election-timeout-unit-ms="100"
  data-election-alarm-min-ms="100"
  data-election-alarm-max-ms="200">
</uvrscope-player>
```

九个播放与呈现属性是编译显示计划或帧时钟的独立输入：

| 属性 | 冻结字段 | 单位 | 默认值 | 有效范围 |
|---|---|---|---:|---|
| `data-playback-display-ms-per-wall-second` | `displayMsPerWallSecond` | 速度 1 下每墙钟秒的显示毫秒 | 10 | 整数 1–1000 |
| `data-playback-frames-per-second` | `framesPerSecond` | 每墙钟秒发布的 Play 帧数 | 60 | 整数 1–240 |
| `data-playback-frame-gap-rebase-ms` | `frameGapRebaseMs` | 墙钟毫秒 | 500 | 整数 1–60000，且至少为两个帧量子 |
| `data-display-fact-hold-ms` | `factHoldMs` | 缓冲末端前每个非 tick 磁带事实处的显示保持毫秒 | 0 | 整数 0–60000 |
| `data-message-min-motion-ms` | `messageMinMotionMs` | 消息运动的最小显示毫秒 | 250 | 整数 0–60000 |
| `data-message-motion-scale-percent` | `messageMotionScalePercent` | 用作显示运动的磁带飞行时长百分比 | 100 | 整数 1–1000 |
| `data-message-tail-hold-ms` | `messageTailHoldMs` | 运动结束后在目标处的显示保持毫秒 | 100 | 整数 0–60000 |
| `data-message-gap-ms` | `messageGapMs` | 消息簇之间的最小显示毫秒 | 0 | 整数 0–60000 |
| `data-message-easing` | `messageEasing` | 封闭的运动变换 | `linear` | `linear` 或 `smoothstep` |

十三个属性均为必填。数值必须是安全整数范围内的规范无符号十进制整数。三个帧时钟值还必须
满足：

```text
frameGapRebaseMs × framesPerSecond >= 2000
```

缺失、格式错误、越界、不一致或未知的 `data-playback-*`、`data-display-*` 或
`data-message-*` 声明都会在 Worker 打开或动画开始前，于 `#status` 显示具名的 boot refusal。
经验证的对象会被冻结，并在 seed 重开时复用。如果球事实未配对、磁带事实不单调、计划坐标
非有限或超出安全整数，或者非自发消息的运动时长非正，编译也会具名失败关闭。

其余播放量是封闭的确定性映射，而不是隐藏旋钮：

| 量 | 映射 |
|---|---|
| 速度倍增器 | 恰好 `1`、`2`、`4`；默认 `1` |
| 事实映射 | 带可配置保持的单调分段映射；当前配置使用单位斜率 |
| 消息运动 | 最小时长加磁带时长百分比；与播放速率独立 |
| 消息保持 | 可配置的目标终点保持 |
| 消息间距 | 不重叠消息簇之间的可配置最小间隔 |
| 长回调间隔 | `rebase`：丢弃该间隔且不发布帧 |
| 缓冲区末端 | 默认钳制并 `hold`；现有页面 API 也允许显式 `loop` |
| 预填充阈值 | 缓冲磁带区间的 `0.8` |
| Step | 下一个不同的显示节拍，包括消息构图边界 |

## 磁带事实与编译显示计划

磁带时间使用逻辑毫秒。磁带 `at`、`sent`、`arrive` 和 `next_due` 都是事实。客户端间隔、
网络延迟抽取和 nemesis 时刻是故事生成输入。播放和呈现配置绝不会改写它们。

浏览器把缓冲磁带编译为冻结的显示计划。计划有两部分：从视频时间到磁带时间的事实映射，
以及添加呈现专用运动和保持的消息片段。播放器只消费这个计划。

令 `T = [t_0, t_1, …, t_n]` 为由零点、每个非 tick 事实时刻和缓冲磁带末端组成的升序不同
磁带时刻。令 `h` 为 `factHoldMs`。事实映射定义为：

```text
x[0] = 0
x[i+1] = x[i] + h + (t[i+1] - t[i])       for i = 0 … n-1

factAt(t[i]) = x[i]

tapeAt(x):
  if x >= x[n]: return t[n]
  choose i with x[i] <= x < x[i+1]
  if x < x[i] + h: return t[i]
  return t[i] + (x - (x[i] + h))
```

区间 `[x[i], x[i] + h)` 是磁带事实 `t[i]` 处的显示保持。区间剩余部分按每显示毫秒一个逻辑
毫秒推进磁带时间。当 `h = 0` 时，这个中性配置退化为 `tapeAt(x) = x`；恒等映射只是特例，
不是不变量。其他单调分段配置只要提供同样的确定性逆映射，就可以在不改变播放器的情况下编译。

计划只可追加。追加磁带 slab 可以扩展事实映射并添加更晚的消息片段，但绝不能改变已经可用
的视频时间处的场景。追加的事实映射从旧计划末端开始。如果消息保持超出了旧事实映射末端，
中间的视频区间就保持为旧磁带末端。新消息片段在应用间距前也以旧计划末端为下限，因此未来
内容不会出现在现有前缀中。

## 消息构图

非自发消息具有磁带发送时刻 `sent` 和到达时刻 `arrive`。编译器按 subject 配对球的 `put`
和 `take`，并从 `src_at` 读取这两个磁带时刻。`sent === arrive` 的自发消息没有弦，也没有球
片段。

在簇间距处理前，每个非自发消息使用：

```text
scale = messageMotionScalePercent / 100
motionMs = max(messageMinMotionMs, scale × (arrive - sent))
motionEnd = factAt(arrive)
motionStart = motionEnd - motionMs
visibleStart = motionStart
visibleEnd = motionEnd + messageTailHoldMs
```

当 `visibleStart <= x < visibleEnd` 时球可见。其分数为：

```text
u(x) = clamp((x - motionStart) / motionMs, 0, 1)
v(x) = ease(u(x))

ease(u) = u                         when messageEasing = linear
ease(u) = u × u × (3 - 2 × u)       when messageEasing = smoothstep
position(x) = messageSpec(from, to, v(x))
```

因此球可以出现在磁带发送之前，或在磁带到达之后停留在目标处。这些是呈现帧；发送和到达
事实仍严格位于磁带记录的位置。

消息片段按 `(visibleStart, visibleEnd, subject)` 排序。重叠或相接的片段形成一个簇。相邻簇
之间，如果下一簇开始于 `previousClusterEnd + messageGapMs` 之前，则把整个下一簇及所有
后续簇移动缺少的显示时间。簇内片段保持相对偏移。默认间距为零。

计划末端为事实映射末端和最后一个消息 `visibleEnd` 中的较大者。视频时间精确钳制到该末端。

## 解析视频帧

对于视频时间 `x`：

1. 计算磁带时间 `τ = tapeAt(x)`。
2. 在 `τ` 处解析服务器、日志、文字、丢弃符号和超时 lead 事实。
3. 在 `x` 处叠加每个活动球片段，使用其自身的缓动和保持规则。
4. 从 `τ` 而不是 `x` 绘制超时弧。

磁带 `take` 仍是事实，但不会提前移除仍处于终点保持的编译球片段。这是磁带事实与显示视频
之间刻意的分离。

状态前缀为：

```text
<phase> · video <(x/1000).toFixed(3)> s of <(planEnd/1000).toFixed(3)> s · tape <τ.toFixed(3)> ms
```

磁带文字只追加事实，绝不覆盖 phase、视频时间或磁带时间。

## 浏览器拥有的帧时钟

浏览器拥有渲染帧网格。令 `R` 为 `displayMsPerWallSecond`，`F` 为
`framesPerSecond`，`G` 为 `frameGapRebaseMs`，`m` 为所选速度倍增器：

```text
FRAME_MS = 1000 / F
DISPLAY_MS_PER_FRAME = FRAME_MS × (R / 1000) × m = R × m / F

x[0] = 按下 Play 时的暂停视频时间
x[n] = min(planEnd, x[n-1] + DISPLAY_MS_PER_FRAME)
```

`requestAnimationFrame` 只提供时间戳，不决定播放速率。尚未完成完整 `FRAME_MS` 的回调不
发布任何内容。因此当 `F = 60` 时，120 Hz 回调流渲染 60 个 Play 帧/秒。不足一帧的回调时间
会累计，直到形成完整帧。如果配置速率高于回调供给速率，一个回调可以消费多个帧量子，但仍
只发布一个渲染帧；它按这些量子之和推进。

回调间隔 `wallMs >= G` 时，时钟在该时间戳重新基准化，丢弃该间隔和已累计的小数部分，且不
发布帧。下一个普通回调从新网格开始。非正或非有限间隔不发布任何内容。暂停期间的墙钟时间
从不累计。恢复从精确的暂停视频时间开始。改变 Speed 只影响后续帧，绝不移动当前视频时间。

对于速度为 `m` 的任意显示跨度 `d`，墙钟时长为：

```text
wallMs(d, m) = 1000 × d / (R × m)
```

增大 `m` 会增加每个已发布帧消耗的显示时间，因此可能减少在可用墙钟时间内绘制的消息中间
位置数。它不会重新编译计划、改变消息片段或改写任何磁带事实。

## 控件

- **Play/Pause** 是一个切换按钮。暂停时显示 `Play`，播放时显示 `Pause`。在计划末端按
  Play 会安静地保持。
- **Step** 移动到下一个大于当前视频时间的不同显示节拍，并保持暂停。显示节拍是每个
  `factAt(t[i])`，以及每个消息的 `visibleStart`、`motionStart`、`motionEnd` 和
  `visibleEnd`。
- **Speed** 恰好为 `1`、`2`、`4`。它改变后续帧推进的显示毫秒数，不改变显示计划、事件
  身份或帧率。
- **Video time** 范围从零到编译计划末端。拖动会暂停并直接定位；Play 从定位处恢复。
- **Seed + Apply seed** 用相同配置在重开的磁带上重新编译，从视频零点重启并保持暂停。
  纯玩家重置是权威；端到端 reopen 代际屏障是独立的集成要求。
- **Crash random non-leader** 在下一个排队的逻辑分派处 fork 当前磁带，随机崩溃两个
  非主节点之一，并通过真实 UVR 重生路径重新渲染后缀。已经观看的前缀保持不变。替换渲染
  期间以及重新配置期间按钮禁用。
- **Status** 是礼貌 live region，并使用上面的视频/磁带前缀。

在缓冲末端，播放器精确钳制、暂停并安静保持，除非页面显式使用
`onBufferEnd: "loop"` 打开。缓冲磁带区间 80% 处的预填充请求是传输策略，不是播放计时器。
它既不插入视频时间，也不改变帧时钟。

## 随机非主节点崩溃与重生

崩溃控件是实时 Worker 磁带服务上的故障注入动词，不是浏览器动画。预录制的 fixture 和 story
管道保持只读。新页面仍然安静加载并暂停。启动后，当当前配置拥有三个存活投票者和一个
primary 时控件可用。按下后锁定当前视频时间 `x0`，暂停
播放，并在替换提交或被拒绝之前禁用导航、seed 修改和重复崩溃请求。如果请求前正在播放，
成功交换后从同一个 `x0` 恢复；如果原本暂停，则继续保持暂停。失败请求保留旧磁带，并暂停在
`x0`，以便清楚显示具名拒绝。

令已安装计划中的 `τ0 = tapeAt(x0)`。服务重放相同的 seed、genesis 花名册、脚本化 scenario
和宿主超时配置，然后选择严格晚于 `τ0` 的第一个排队分派：

```text
c = min { due(q) | q 是重放宇宙中的排队记录，且 due(q) > τ0 }
```

在 `c` 处，真实核心的当前视图和已提交配置选择当前 primary `p`。候选者是配置顺序中除 `p`
之外的正权重成员。Gate 2 要求恰好两个候选者。在 `c` 处分派任何记录之前，从整个宇宙唯一的
种子流于其精确重放位置取下一个抽取值 `u`，进行均匀选择：

```text
victim = candidates[floor(u × 2)]
```

该抽取通过崩溃事实中的确定性结果记录。它不来自环境随机性，也不会扰动前缀，因为发生在
`c > τ0`。受害者选择仍由种子决定且可复现。新身份生成与此分离：宿主用两个 u64 构造一个
128 位身份，最高有效字等于 Unix 纪元毫秒，最低有效字来自浏览器加密随机数。零和已使用身份
会被拒绝。这种有意使用环境密码学意味着独立运行之间的崩溃后身份不要求重复；受害者以及崩溃
前的每个字节仍保持确定。

演示没有持久应用数据或 boot marker 存储。每个副本只有一个宿主持有的事实在崩溃后保留：
它通过轮询现有 `uvr_replica_progress` 观测获得的最大已知已提交 slot，并显示在日志窗格中。
它是显示和上下文状态，不是核心 upcall。其他副本状态全部重置。新的
`uvr_replica_join`/`Reincarnate` 从仅含 genesis 的核心状态开始；保留的宿主 slot 不会注入
核心宣布。

只有真实发生 `GetState`/`NewState` 消息时，才绘制状态传输球。现有磁带事实和小的值会被记录，
但演示不会伪造 no-data 传输、假 `NewState` 或把普通流量改标为传输。如果没有真实传输，
就不显示传输球。这是明确接受的、对早期 frontier-only 传输方案的偏离：UVR 核心、C ABI 和
线上协议保持不变。

后端从相同的打开参数渲染候选磁带。包含 `c` 的 slab 之前的每个 slab，以及该 slab 中 `c`
之前的每个事件，都必须与旧磁带逐字节一致。第一个变化的事件是 `c` 处的崩溃事实。任何不匹配
都是具名拒绝；候选磁带绝不会安装。崩溃节拍之后的旧缓冲未来被有意替换。这是 fork，不是只可
追加的 refill。

令 `x_c` 为旧计划中 `c` 的视频坐标。当 `c` 超出缓冲磁带末端时，从旧事实映射末端和旧计划
末端的较大者开始，用相同的保持规则扩展，从而始终保证 `x0 < x_c`。新计划复制 `c` 以下
磁带时刻的旧事实映射坐标，复用发送事实位于 `c` 之前的每个旧消息片段，并把所有仅属于候选
计划的片段下限设为 `x_c`。间距操作绝不能移动在 `x_c` 之前开始的片段。fork 不变量为：

```text
对于每个满足 0 <= x < x_c 的视频 x：
  Scene_new(x) = Scene_old(x)  逐字节成立
```

当前锁定帧满足 `x0 < x_c`，因此交换不会改变操作员已经观看的内容。在 `x_c` 处，崩溃副本
消失：它的服务器、超时 lead 和日志 subject 被 take，待处理闹钟被取消，之后发往该身份的发送
被丢弃。`c` 之前发出的发送仍是不可变磁带事实；排队中的交付若目标是已崩溃身份，就在原到达
时刻记录为 ignored，而不是追溯改写发送。

在崩溃节拍，受害者消失：harness 不再向它传递消息，也不再轮询它。宿主只保留其最大已知
已提交 slot 上下文。重启事件安排在现有全局队列上，逻辑时间为
`crashAt + max(1, ceil(restartLatencyMs))`。`restartLatencyMs` 是宿主配置，最小为 1 ms。
默认值为 338 ms，即三次真实 lin-kv 崩溃到就绪测量值（64.96、194.66、337.86 ms）的最大值
向上取整。到该事件时，宿主生成 UUIDv7 风格身份，并在同一席位启动新生命。该节点初始是权重 0
的备用节点。对于单位权重的三节点情形，可见成员顺序为：

```text
era 2：DECREMENT(old), JOIN(new)   -> old 权重 0，new 权重 0
era 3：INCREMENT(new), LEAVE(old)  -> old 不存在，new 权重 1
```

令 `i` 为受害者在崩溃前配置中的零基索引。`DECREMENT` 不改变顺序，`JOIN(new)` 在 `i`
处插入，因此 era 2 的顺序为 `pre[0:i] + [new] + pre[i:]`。相邻的 fresh 行和 old 行权重
都为 0；其他存活行保持原权重。对于 genesis 花名册：

```text
受害者 n2（i = 1）：[n1, n2′, n2, n3] -> 权重 [1, 0, 0, 1]
受害者 n3（i = 2）：[n1, n2, n3′, n3] -> 权重 [1, 1, 0, 0]
```

Era 3 增加 fresh 行权重并移除 old 行，两种情况下 fresh 生命都留在受害者原位置，权重为
`[1, 1, 1]`。

宿主只路由消息、tick 和普通核心输入，包括现有 `AdminForceView` 路径，观察核心已提交配置，
并在稳定 leader 能够继续序列时重新宣布。它绝不编写成员行或在渲染器中提升节点。旧身份此后
不再投票。era 3 之后客户端仍能提交是验收的一部分。

UVR 自动执行恢复和重新配置序列。Era 2 提交后，harness 的自动重新配置控制器计算在 era 2
正权重顺序下仍选择同一 leader 的最小正视图前进量，并对该目标提交现有 `AdminForceView`
输入。这是论文的保主 era 边界和核心的 §14.2/§8.7.8 路径，不是用户选择或崩溃手动动作。
核心随后运行真实 `StartViewChange`/`DoViewChange`/`StartView` 交换，新生命向稳定 leader
重新宣布，由 tick 驱动的强制续执行提出 era 3。普通 story golden 保持不变，因为该控制器
只用于崩溃后的 fork。

替换磁带、转换后的 timeline 和 fork 后的显示计划在提交前全部验证并冻结。随后在一个同步页面
提交中替换磁带缓冲、blocks、rows、resolver、plan、run id 和玩家缓冲。保留现有玩家实例、视频
时间和速度；滑块和节拍集合从新计划更新，帧时钟重新基准化，并绘制一帧。该提交内部没有
await。提交前失败会中止候选并保持旧磁带、计划、玩家和场景不变。

可见状态保留正常的 phase/视频/磁带前缀，并追加具名生命周期事实，例如
`n2 crashed at tape 123.000 ms`、`n2′ standby`，以及当受害者为 `n2` 时的
`membership era 2: n1 weight 1, n2′ weight 0, n2 weight 0 (down), n3 weight 1`。
当受害者为 `n3` 时，顺序改为 `n1, n2, n3′, n3`。撇号区分新生命，而环和日志行保留持久
宿主席位。颜色绝不是唯一信号。渲染期间状态显示
`crash pending: re-rendering from tape …`；协议等待期间报告已提交 era 和重新配置仍在等待。
提交前的拒绝指出阶段，例如未知或过期 run、没有稳定非主节点对、前缀不匹配、无效 timeline
或提交失败，并说明旧磁带已被保留。如果真实核心在交换后拒绝重生输入或强制步骤，状态改为
`reincarnation failed: <core reason>`：崩溃仍是磁带事实，不伪造成员配置成功，Apply seed
是显式重置路径。

## 宿主选举闹钟与 Commit 心跳

故事磁带由运行在真实 UVR 核心之上的演示宿主录制。每个副本拥有一个选举闹钟：
`{ due, generation }`。逻辑零点时，宿主按花名册顺序从整个宇宙唯一的种子流为每个
follower 抽取闹钟，抽取发生在首个核心 tick 和网络延迟抽取之前。genesis primary 不
抽取，拥有无限闹钟。配置的规则向上取整到磁带的整数逻辑毫秒：

```text
due = ceil(now + alarmMinMs + draw() × (alarmMaxMs - alarmMinMs))
```

闹钟从 genesis 起通过携带 `next_due = due` 的 `tick` 事实可见。磁带的 uint32 字段用
`4294967295` 表示 primary 的无限闹钟哨兵；渲染器的 primary 规则仍严格为满。同一有限
截止时间作为普通 `{ kind: "timeout", due, generation }` 记录进入现有全局 `(due, seq)`
队列。相同截止时间按插入顺序分派。超时不是浏览器计时器，也没有独立的显示时钟。

当前 primary 真实的单向 UVR `Commit` 消息同时是心跳。宿主按目标保留核心发出的精确消息
字节，每 `heartbeatIntervalMs` 逻辑毫秒重放一次；它既不构造新线上消息，也不期待回复。
第一次重放发生在核心发送后一个心跳间隔。Prepare 及其他消息不重置闹钟。

当副本成功接收发送者为其当前 primary、视图匹配的 `Commit` 时，宿主取代其闹钟：递增
generation，抽取并记录一个配置范围 `alarmMinMs`–`alarmMaxMs` 内的新闹钟，再将新超时
入队。该抽取发生在接收分派及其释放的发送之后；因此同一流具有唯一的总顺序。被取代的
队列记录仍留在原位置。它最终分派时 generation 已不匹配，因此什么也不做：不制造核心
输入、消息、frontier 或显示事实。

未被取代的超时以副本的下一个 ballot 调用现有核心 `AdminForceView` 输入。核心执行其普通
`enter_view_change` 路径，发出真实的 `StartViewChange` 消息并推进持久视图和 frontier。
只有在这个真实转换之后，宿主才抽取并记录下一个闹钟。因此显示的服务器状态和消息流量
来自核心发出的磁带事实，绝不来自仅在浏览器中生成的视图转换动画。primary 没有待处理
超时；停止的副本也没有。

## 演示配置与协议不变量

默认的 50 逻辑毫秒心跳、种子抽取的 100–200 逻辑毫秒闹钟和圆形弧是 UVR 演示宿主配置，
不是 VRR/UVR 数学要求。UVR 从视图和配置确定 primary。因此，针对同一目标视图同时发送的
`StartViewChange` 参与同一个 UVR fence 与 evidence 过程；它们不是 Raft 或 Paxos 的
leader 对决。随机化可以分散重试，但防止同一视图出现两个同时 leader 并不需要随机化。
核心的视图、quorum、fence 和 frontier 规则仍是协议权威；宿主只选择何时提出超时输入。

上面完整声明中的四个宿主属性均为必填，并使用明确的逻辑毫秒名称。宿主按相同顺序从同一
种子流抽取 `ceil(now + alarmMinMs + draw() × (alarmMaxMs - alarmMinMs))`。弧的分母为
`2 × electionTimeoutUnitMs`；心跳按 `heartbeatIntervalMs` 递归。如果属性缺失、不是规范
的无符号十进制整数、超过安全整数或 uint32 上限，或者违反以下任一约束，声明必须失败关闭，
并在 Worker 打开前显示具名的 boot refusal：

```text
electionTimeoutUnitMs <= alarmMinMs <= alarmMaxMs <= 2 × electionTimeoutUnitMs
heartbeatIntervalMs < alarmMinMs
2 × electionTimeoutUnitMs <= 4294967295
```

计算出的闹钟超出磁带 uint32 范围时同样拒绝。这些检查不改变核心的视图、quorum、fence
和 frontier 规则。播放配置没有选举超时或弧窗口字段：宿主配置和 timeline 的 lead 行是
这些逻辑值的唯一权威。

## 超时弧

外弧从十二点方向顺时针绘制，宽度为 5，使用 lead 行的逻辑窗口。对于视频时间 `x`，先
计算 `τ = tapeAt(x)`：

```text
window = 2 × electionTimeoutUnitMs
fraction = clamp((alarm - τ) / window, 0, 1)
```

闹钟就是最近记录的 `next_due`，所以可见弧与排队中的超时共享同一截止时间。取代闹钟的
Commit 在接收瞬间同时替换截止时间和倒计时。过期超时不改变两者。primary 的闹钟为无穷大，
所以弧为满。停止服务器的闹钟为零，所以在非负磁带时间其弧为空，且服务器显示为灰色。
当磁带表达候选状态时，投票圆与外弧是不同的视觉事实。事实保持期间磁带时间不变，因此弧
也冻结，而视频时间继续前进。

## 默认磁带的最初几秒

默认磁带以三个副本、已建立的 primary 开始，第一组消息在逻辑 1 ms 发送。球 1 在 8 ms
到达，球 2 在 19 ms 到达。下一组客户端消息在 500 ms。这些是磁带事实，不是动画节拍。

使用默认声明时，`h = 0`、`R = 10`、`F = 60`、最小运动为 250 显示毫秒、运动缩放为
100%、终点保持为 100 显示毫秒、簇间距为零、缓动为线性。

默认终点保持在 1x 下持续 10 墙钟秒，在 2x 下持续 5 墙钟秒，在 4x 下持续 2.5 墙钟秒。
改变 `R` 会按 `10 / R` 缩放每个显示时长，而不改变任何磁带时刻或重新编译计划。

## 验收标准

1. 安静加载暂停在视频零点，没有动画或状态漂移。
2. 速度集合恰好为 `1`、`2`、`4`；默认 1x 每墙钟毫秒推进 0.01 显示毫秒，2x/4x 精确
   倍增。
3. 使用默认声明时，三秒 Play 在所有速度下发布 180 帧，分别到达 30、60、120 显示毫秒。
4. 半帧回调不发布任何内容；当 `F = 60` 时，120 Hz 回调流发布 60 个 Play 帧/秒。
5. 达到配置的 `frameGapRebaseMs` 或更多的间隔重新基准化且不推进；下一个正常帧继续
   运行。
6. 事实映射是文档中的单调分段映射。非零 `factHoldMs` 插入精确保持，`tapeAt` 是其确定性
   逆映射；恒等映射只是零保持的特例。
7. 消息片段遵循文档中的最小值、缩放、终点保持、簇间距和缓动公式。球可以在发送前或到达后
   可见，而不改变任何一个磁带事实。
8. 增大速度可能减少固定墙钟区间内绘制的中间位置数，而编译计划和磁带事实保持逐字节
   相同。
9. Pause 冻结精确视频帧；Step 落到下一个显示节拍；Speed 不改变当前位置；Video time
   暂停并定位；Seed 重新编译并暂停重置到零点。
10. 状态、按钮、滑块、暂停符号和绑定玩家在每个已发布帧上一致，状态区分视频时间和磁带
    时间。
11. 每个服务器都有使用其 lead 行逻辑窗口和 `tapeAt(x)` 的外超时弧；primary 弧为满，停止
    服务器弧为空。
12. 相同的纯 `.mjs` 文件在 bun 和 `unittests.html` 下运行，包括最初几秒和帧率用例。契约
    边界保持 parse → validate → freeze → compile → render，无运行时依赖或框架。
13. 更快和更慢的声明、非默认事实保持和非默认消息构图都流经公开的 HTML → page →
    player → renderer 路径。两次相同配置的运行逐字节一致，并且每个缺失、格式错误、越界
    或不一致的声明都在传输或动画前具名失败关闭。
14. 播放和呈现配置绝不改变磁带 `at`、`sent`、`arrive` 或 `next_due` 事实。视频比对不是
    验收门槛。
15. 崩溃控件可见，按下后暂停并锁定当前帧，在等待期间禁用冲突操作，并且只在成功交换后
    恢复先前的播放/暂停状态。拒绝时保留旧磁带。
16. 对于相同 seed 和崩溃切点，选出的受害者是确定性的，并且始终是配置顺序中两个非主节点
    之一。选择抽取发生在 fork 边界，绝不改变之前的磁带。新身份单独按 UUIDv7 风格生成，
    非零且绝不重用；独立运行之间其密码学随机值可以不同。
17. 候选磁带逐个字节保留崩溃前的每个 slab 和事件。fork 计划保留每个 `x < x_c` 的
    `Scene(x)`，包括活动消息片段；仅属于候选计划的片段不能在 `x_c` 之前出现。
18. 崩溃副本消失，重启事件在 `max(1, ceil(restartLatencyMs))` 逻辑毫秒后入队，新身份以
    备用节点身份出现在相同宿主席位。真实核心通过保主的 §14.2/§8.7.8 边界自动进入 era 2，
    然后按上述位置相关顺序和权重提交 era 3。旧身份此后不存在且不投票，客户端提交继续。
    其中没有用户选择或崩溃手动的视图变化驱动。
19. 宿主持有的最大已提交 slot 来自轮询 `uvr_replica_progress`，在崩溃后仍保留在内存中，
    并在日志窗格可见。它不被称为核心 upcall，也不会注入新核心宣布。只有磁带上记录的真实
    `GetState`/`NewState` 交换才显示传输球；不接受伪造 no-data 传输或改标普通流量，没有
    真实交换就没有传输球。
20. 状态指出等待、崩溃、备用、成员 era 和拒绝状态，同时不替换 phase/视频/磁带前缀。没有
    任何生命周期状态只靠颜色或只靠控制台传达。
21. 过期 run、重复请求、无效候选、转换失败、前缀不匹配或提交拒绝都不能部分替换磁带、计划、
    玩家或场景。交换后的 refill 使用新 run id 并保留新的已接受前缀；Apply seed 清除崩溃
    历史并恢复安静的暂停加载。

## 后续集成要求

崩溃集成保持 open、refill 和 fault 代际屏障关闭：过期 open、refill 或 fault 回复被拒绝，
只有在完整磁带和 fork 计划验证后才提交替换，后续所有 refill 都属于新 run id。可见的等待、
拒绝和耗尽状态仍是公开页面契约的一部分，`unittests.html` 中的页面错误捕获和 `#status` 中的
具名 boot refusal 也是如此。
