# 独立 Rattle 重配置求解器

`uvr-solve` 是 Rust `src/bin/uvr-solve/main.rs` 的独立 Rattle 对应实现。
纯库计算合法操作路径，将路径折叠为逐槽证书，并通过重放验证证书。
薄可执行文件只负责参数、文件和标准输出 I/O。

```text
solve(current, target) -> Result<path, Unreachable>
fold(path, current, (era, view, slot)) -> Result<steps, Refusal>
validate(current, target, steps) -> Result<Certificate, CertificateRefusal>
```

库是无 I/O（sans-I/O）的：它返回数据和具名拒绝，不执行传输、持久化、
时钟或控制台操作。操作员提供服务配置和 ballot；宿主随后通过普通配置
折叠提议每个返回的步骤。计划本身不选举领导者，不确认，也不提交。

## 搜索域

配置包含 `u32` era 和有序成员列表。成员包含 `u64` 节点标识和 `u32` 权重。
合法搜索域为：

- 一至 16 个成员，节点标识互异；
- 每个权重属于 `{0,1,2}`，且总权重严格为正；
- 被搜索状态只能包含当前或目标配置命名的标识。

最后一条使搜索空间有限，尽管 `u64` 标识类型本身无限：候选生成器只能
加入目标标识。已访问集合比较有序 `(node, weight)` 对，忽略 era。搜索是
确定性的深度优先搜索，先尝试面向目标的加入和增权，再尝试减权、离开和
缩放。`SearchExhausted` 表示已覆盖该域内所有可达形状；它不是超时，也不是
启发式失败。

任一端点不合法时，`solve` 返回 `OutsideSearchDomain`。它不保证调度最优、
不优化数据中心容灾，也不调度可选的 phantom witness。

## 操作与折叠

操作字母表为 `Increment`、`Decrement`、`Double`、`Halve`、`Join`、
`Leave` 和 `Nominate`。`apply` 是唯一合法性权威。每个建立操作使 era 前进一。
折叠使 slot 前进一；对于非缩放操作，它追加最小的正 `Nominate` 偏移，以在
下一配置中重新选出服务领导者。搜索上界为 `2 * member_count + 2`，因此
16 个成员时将每次保持领导者的搜索限制为 34。

`Double` 和 `Halve` 单独出现：它们保持正权重序列，因此宿主在该边界推动
保持领导者的视图变更。驱逐服务领导者的步骤不带 rider。rider 从不单独
出现，且始终位于最后。创世和嵌套批次不在求解器字母表内；步骤的操作列表
就是证书的批次表示。

`fold` 为第一个非法操作、空或零总权重结果、权重或成员数违规、不均匀减半、
溢出，或缩放/提名形状违规返回具名 `Refusal`。era、slot 和视图算术均受检查；
`EraExhausted`、`SlotExhausted` 和 `ViewExhausted` 是不同结果。

## 证书与重放

证书恰好包含：

```text
Certificate {
    initial: Configuration,   // 精确的初始顺序和权重
    target: Configuration,    // 精确声明的顺序和权重
    steps: Vec<Step>,
}

Step {
    slot: u64,
    era: u32,
    view: u32,                -- 本步骤 rider 之后的运行视图
    ops: Vec<Operation>,      -- 仅载体，或载体后接 Nominate
}
```

第一个输出步骤在 `start_slot + 1` 建立 `start_era + 1`。后续每个步骤均使
两者恰好前进一。起始视图取自第一个 rider 的 `from`；没有 rider 时取自
第一个步骤的最终视图。

`validate` 是原子的。它拒绝非法端点、零起始 era 或 slot、空步骤、畸形批次、
带步骤索引的首个折叠拒绝、slot 或 era 继承错误、与折叠所得精确
slot/era/view/operations 的任何差异，以及声明目标的有序成员和权重与重放
结果不符。求解器产生的计划能够验证；过期的初始配置或改变的目标不能。
只有当前和目标形状已经相同时，空路径才验证通过。

目标的 era 不是路径约束。验证在返回证书中保留声明目标，但只比较成员顺序和
权重。

## 文本边界

```sh
uvr_solve CURRENT TARGET FIRST_SLOT
```

每个配置包含 `era E view V` 和有序的 `node NODE SYSTEM WEIGHT` 记录。
每个步骤输出一行：

```text
slot S era E view V ops OP,...
```

`unreachable` 表示搜索耗尽并以失败状态退出；
`unreachable: outside-search-domain` 表示端点非法。畸形输入在 stderr 诊断。

Rattle 边界刻意将 `SYSTEM` 视为不透明的非空标记。Rust CLI 将其解析为非零
`u128` 宿主标识。这是经过测试的边界差异，不是成员或 ballot 规则差异：
独立证书 modelling 节点标识、有序成员和权重，不 modelling Rust 的宿主标识表示。

可执行文件文本解析器和渲染器不属于纯证明声明。`specs/Lib.antt` 定义表示、
搜索域和证书不变量；`specs/Model.antt` 定义操作转换关系和路径健全性谓词。
这些定义先于实现对应性证明，并对其构成约束。

## 调用与证据

```sh
cargo run --bin uvr-solve -- current.txt target.txt 3
bazel test //examples/uvr-solve:uvr_solve_core_test //examples/uvr-solve:uvr_solve_test
python3 rattle/examples/uvr-solve/differential.py \
  --binary <rust-binary> --work .tmp/rust-solver --output .tmp/rust.jsonl
python3 rattle/examples/uvr-solve/differential.py \
  --binary <rattle-binary> --work .tmp/rattle-solver --output .tmp/rattle.jsonl
```

差分驱动覆盖全部 64 个有序三成员权重对和全部 1,024 个有序五成员权重对。
可执行测试还覆盖验证往返、过期目标、畸形证书、具名搜索和溢出结果，以及
不透明的 `SYSTEM` 边界。

既有语义依据：

- `src/solve.rs`：`solve`、`fold`、`Step`。
- `src/bin/uvr-solve/main.rs`：CLI 和文本格式。
- `src/plan-model.rs`：重放验证。
- `tests/solve_spec.rs` 和 `tests/solver_cli.rs`：穷举和 CLI 证据。
- `paper/paper.tex §7`：重复构造、证书和提名。
- `docs/uvr-protocols.md`：加权求解器和 NOMINATE 章节。
