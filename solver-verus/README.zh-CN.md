# UVR solver 与 planner 的 Verus 镜像

`solver/` 下 Java 源码的 Rust/Verus 兄弟实现：`UvrSolver.java` 的 reducer 原子——
操作字母表、合法性规则、`apply_one`、数组辅助函数、`suffix` 与三种 fold 变体——
以及 `UvrPlanner.java` 的有界 planner，其契约逐条对应镜像。成员关系是并行数组：
`nodes[i]` 以 `weights[i]` 投票。

## 工具链

- 常规构建与测试使用仓库的 Rust `1.96.0` 固定版本。
- 验证使用 Verus `0.2026.12.20.7c69201` 与 rustup 工具链
  `1.100.1-aarch64-apple-darwin`，通过 `RUSTUP_TOOLCHAIN` 隔离在验证通道内。
  仓库的固定版本不动。
- `vstd` 是 `verus` feature 之后的可选证明工具，不是默认依赖。
  `verus/bootstrap.sh` 将固定版本解包到被 gitignore 的
  `.tmp/verus-toolchain/` 目录，并运行其附带的 macOS Gatekeeper 辅助脚本。

## 命令

```sh
# 一次性或干净检出的准备。
sh verus/bootstrap.sh

# 验证镜像中的每一条契约。
sh verus/check.sh

# 用仓库工具链编译并运行可执行示范。
cargo test --locked
```

验证通道运行 `cargo verus verify --features verus -- --expand-errors`。
绿色运行报告 `verification results:: 153 verified, 0 errors`。同样的结果必须
在无假设闸门下成立——该闸门拒绝 `assume`、`admit` 与 `external_body`，
而不是仅仅没有发现它们：

```sh
.tmp/verus-toolchain/verus-arm64-macos/verus --no-cheating --crate-type lib src/lib.rs
```

`--no-cheating` 无法经由 `cargo verus` 传递，因为 cargo 会以 `--is-vstd`
自行编译 `vstd`；上面的独立运行验证的是同一份 crate 源码。

测试通道报告二十个通过的场景：reducer 的替换、精确缩放往返、独立提名与拒绝测试；
planner 的添加、移除、替换、移动 leader、无解与坏候选测试；以及七个 overlap 场景，
覆盖 Java 示例、每个具名拒绝、原子 cast/abort、own-log 选择、活动卫兵与封闭域穷尽检查。

## Reducer 表面

合法性规则：

- Void：      总是合法，不改变任何东西。
- Join：      节点尚不是成员，以权重零加入。
- Increment： 节点是成员且权重低于上限 2。
- Decrement： 节点是成员且权重高于 0。
- Leave：     节点是权重为 0 的成员。
- Double：    全局精确放大两倍；当所有权重 <= 1 时合法。
- Halve：     全局精确缩小一半；当所有权重为偶数时合法。
- Nominate：不改变成员关系，也不推进 era。紧跟在建立操作之后的 rider 与该操作的
  slot 共置；独立 Nominate 则独占下一个 slot。两者都以严格为正的偏移移动视图，
  且不得回绕 u32 视图域。

计数器彼此独立：每消耗一个非 Nominate 操作，era 与 slot 各推进一；Nominate rider
两者均不推进，独立 Nominate 只推进 slot。每个 Nominate 都按其偏移推进视图。
`consumed` 计入每个操作，包括 rider。主节点选择属于 reducer 模型：`primary_node`
在某个视图上指明在任主节点——按配置顺序排列的正权重投票者，以视图对其个数取模来
索引——MoveLeader 与 Replace 在最终视图上认证的正是该选择。

## Planner

planner 构造有界重构计划；只有当 reducer 完整消耗候选、且目标谓词在起始
状态与归约后状态之间成立时，才返回证书。每个结果都指明起始配置与视图、目标、
操作序列和 reducer 报告，并携带 `goal_satisfied` 标志。拒绝结果的操作序列为空，
该标志为 false。目标包括添加节点、移除节点、
移动 leader，以及在指明所需 leader 的同时将一个离开的身份替换为加入的
身份。替换是先加后移除，其提名 rider 在最后。对移除与替换，搜索穷尽三种
可能的起始权重（零、一、二）；移动 leader 的候选穷尽正视图偏移直至一个完整
的投票者周期，并截断在 u32 视图边界。返回的计划不超过七个操作。空操作序列
意味着在该有限空间中没有被接受的计划；归约结果仍暴露最后一次尝试，包括
剩余后缀与独立的 era、slot、视图增量。reducer 是唯一的合法性 oracle：
不存在第二套合法性实现。

## Runtime-overlap 内核

`overlap` 是经检查的 `solver/UvrOverlap.java` 内核的 Rust/Verus 直接移植。普通
Rust 构建擦除 Verus 契约后执行完全相同的函数体。标量数组、固定 witness、具名不变
结果、`Runtime` 字段和转换卫兵保持 Java 语义；仅增加 Rust 全函数下标与显式数值界。

几何 witness 是 `valid_paper_pivot`：`active_q` 在**旧 era** 权重下构成严格多数（旧 era 的
phase two），`prospective_q_prime` 在**新 era** 权重下构成严格多数（crossing ballot 的
era 的 phase one），其交集恰为 leader，era 前进一次，且新权重选择目标主节点。
`valid_surface` 还将畸形形状作为普通的 false 结果。

`admit_promise` 与 `admit_acceptance` 用分离的布尔数组保存 phase-one 与 phase-two
证据。具名结果覆盖 state、kind、未知发送者、stale target、重复、leader、非成员、无效
report 与错误 slot。每次拒绝都保持不变；接受的身份只设置一次。不变式
`seen_promise[i] ==> prospective_q_prime[i] && i != leader` 与单例几何共同证明
`noninterference`。

`ready_cast` 要求完整的非 leader prospective 证据、有效 pivot、尚未推进的自身 promise、
已提交 successor、有效后缀报告、pipeline frontier 位于后缀边界且没有 superseding fence。
随后 `Runtime::cast` 执行唯一一次 cast：推进当前 ballot 与暂缓的自身 promise、关闭旧
提案并进入 `CAST`，否则保持每个 runtime 字段不变。`abort` 清除易失证据而不完成 phase one。

`valid_suffix_reports`、`greatest_report_for_slot` 与 `report_permits_value` 直接实现
P4/P5。`may_propose_at_new_ballot` 仅在 cast 之后、且 own-log 值等于该 slot 的最大报告值时
才允许该值；free report 允许所提供的值。不存在未经证明的 own-log 捷径。
`may_choose_at_slot`、`may_choose_tail` 与 `response_set_preserved` 保留独立的逐 slot P7
和固定响应集义务。不增加传输、C ABI、host wiring 或 liveness 机制。

## JML 到 Verus 的映射

- `requires` 变为 `requires`，`ensures` 变为 `ensures`，循环的
  `maintaining` 变为 `invariant`，`decreasing` 变为 `decreases`。
- 在规范中被调用的 JML 纯方法（`indexOf`、`weightOf`、`legal`、
  `primaryNode`、`goalMet`）变为双模对：携带数学值的规范定义，加上一个
  以桥接子句（`r == <规范函数>(...)`）指向它的可执行函数。
- Java 的记录按引用别名数组；镜像的签名按借用接收，因此包装点通过
  `copy_long` 与 `copy_ops` 复制，其契约恰是这次复制（`result@ == xs@`）。
  同理，planner 被接受的证书按值相等携带候选的操作序列。
- 空值性子句没有对应物：Rust 没有 null。封闭目标形状的析取对 Rust 枚举
  是空真的，已略去。
- `i32::MAX` 范围卫兵是 Rust 镜像事实：可执行下标扫描返回 `isize` 哨兵，
  计数器是 `i64`，因此 Java `int` 模型的数组界被显式陈述。
- `view_advance` 陈述针对配置的合法性，而 Java 辅助函数只接收操作，
  于是 fold 的 `i64` 视图计数器能够按构造器证明其 u32 视图界。

## 证明形状

数学函数 `first_index`、`weight_value`、`is_legal`、`view_value`、
`establishes_era`、`slot_value`、`positive_count`、`kth_positive_from` 与
`primary_value` 是规范定义；可执行函数携带相匹配的契约。`index_of_from` 与 `kth_positive`
是递归可执行扫描，其契约直接就是递归规范，从而避开带提前返回的循环证明。
需要显式触发器的量词带有显式槽位触发器。此外，工具链以自己的方式决定了
四条事实：

- 循环不变式重新陈述其循环体所依赖的每一个界：循环体的证明义务只看得到
  不变式，因此仅在 `requires` 中陈述的界进不了循环内的算术检查。
- 规范里的 `%` 是 `spec_euclidean_mod`，其类型由操作数决定，因此主节点
  周期槽位在桥接两侧都以 `i64` 归约。
- `matches` 的模式绑定作用域覆盖不加括号的 `matches ... ==> ...` 的后件；
  给模式加括号会切断绑定。
- 在 `verus!` 块外声明的数据载体与常量必须携带 `verus_verify` 才能为验证器
  所见。

源码中没有任何 `assume`、`admit`、`external_body`、`assume_specification`、
`unimplemented!` 或 `todo!` 逃生舱口，上面的 `--no-cheating` 运行强制这一点。
quorum 不变式位于独立的证明文件中，因此奇偶校验镜像保持不变。

## Quorum 不变式证明竞速

六个自包含的技术证明同一条完整算术契约：总权重与选中响应集权重分别是各自
坐标的精确和，严格多数是 `2 * quorum_weight > total_weight`，裕度是
`2 * response_weight - total_weight`。`majority_at_both_ends` 证明存在一个
响应集在前后两种加权下都具有正裕度。没有任何技术把它替换为非严格比较、
除法，或与选中坐标脱节的聚合界。

| 文件 | 证明形状 | 通过 / 错误 | 墙钟时间 | 记录 |
| --- | --- | ---: | ---: | --- |
| `quorum/direct.rs` | 对 `Seq::take` 前缀的直接序列求和 | 9 / 0 | 0.49 s | `verus/runs/quorum-direct.log` |
| `quorum/prefix.rs` | 物化的前缀和向量 | 12 / 0 | 0.54 s | `verus/runs/quorum-prefix.log` |
| `quorum/recursive.rs` | 递归规范与可执行后缀区间 | 10 / 0 | 0.51 s | `verus/runs/quorum-recursive.log` |
| `quorum/induction.rs` | 显式终止的求和界归纳引理 | 12 / 0 | 0.50 s | `verus/runs/quorum-induction.log` |
| `quorum/ghost.rs` | ghost 数学累加器影子可执行求和 | 10 / 0 | 0.48 s | `verus/runs/quorum-ghost.log` |
| `quorum/model.rs` | 带循环累加器的下标递归前缀模型 | 10 / 0 | 0.49 s | `verus/runs/quorum-model.log` |

六个并发运行，3600 秒上限，每个文件一个 Verus worker：

```sh
sh verus/race-quorum.sh
```

运行器直接使用固定版本，清空 Homebrew 环境，并传入 `--no-cheating`，
于是假设、admission 与外部函数体是被拒绝的，而不只是按惯例缺席。
等价的单文件命令是：

```sh
/usr/bin/time -p timeout 3600 \
  env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH \
  RUSTUP_TOOLCHAIN=1.100.1-aarch64-apple-darwin \
  .tmp/verus-toolchain/verus-arm64-macos/verus \
  --no-cheating --num-threads 1 --expand-errors quorum/model.rs
```

每种技术都有各自的完整输出记录，包括 `real` 墙钟时间与退出状态。
`verus/runs/quorum-race.log` 是并行运行的状态与墙钟时间汇总。六个全部
以零退出。在亚秒级分辨率下，这次竞速展示的是六份完整证明，而非有意义的
性能排序。
