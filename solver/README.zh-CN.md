# Hello, OpenJML

英文版：[README.md](README.md)

面向 macOS arm64 上 OpenJML 21.0.30 的带 JML 契约的 hello world，采用家族
风格：record、带穷尽匹配的密封消息和类型，全程 Java 21 源级别（未使用的
模式绑定命名为 `ignored`，绝不命名为 `_`）。

## 布局

- `Hello.java` — 交付物：`Entry` record、带穷尽模式匹配 `switch` 的 `Msg`
  密封接口、纯方法 `voteTerm` 与 `monotone`，以及带纯计数内核
  `countAtMost` 的可变 `Tally`。
- `Makefile` — 构建驱动：把下面四条命令做成目标（target），每个目标刷新
  `runs/` 下属于自己的记录。
- `runs/` — 命令记录，含下述每条命令的精确命令行、输出与墙钟时间。

## 工具链

- 安装根目录：`/Users/Shared/openjml`，来自发布资产
  `openjml-macos-arm64-21.0.30.zip`（内含 `jdk/`、`jmlruntime.jar`、
  `specs/`，求解器位于 `Solvers-macos-arm64/`：默认 z3，cvc5-1.3.2）。
  `openjml --version` 与版本钉住信息见 `runs/install.log`。
- 下面每条命令都在裸环境下运行，以免 homebrew 前缀泄漏进求解器发现：

```sh
env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH /Users/Shared/openjml/openjml ...
```

## 命令

| 命令 | 记录 | 结果 |
| --- | --- | --- |
| `openjml --check Hello.java` | `runs/check.log` | 干净 |
| `openjml --esc Hello.java` | `runs/esc-green.log` | 全部证明义务均已证毕（z3） |
| `openjml --rac Hello.java`，然后 `openjml-java -cp . Hello` | `runs/rac.log` | 插桩后的程序带着契约检查运行，无违规 |
| `openjml Hello.java` | `runs/compile.log` | 编译出 class 文件 |

红路径：`runs/esc-red.log` 是 `openjml --esc --counterexample Hello.java`
针对这样一个 `Hello.java` 的运行：其 `monotone` 携带故意为假的
`//@ assert xs[i].term() > xs[i + 1].term();`。ESC 反驳该断言并打印反例
（退出码 6）。交付的 `Hello.java` 不携带该断言。

求解器交叉核对：`runs/esc-green-cvc5.log` 是同一批证明义务在 cvc5-1.3.2
上的记录。

## 构建驱动

`Makefile` 把上面四条命令包装为目标并刷新 `runs/` 下的记录。特意选用纯
make：OpenJML 以自有 JDK 构建的形式发布，而不是一个库 jar，因此不存在
维护良好的构建插件 —— OpenJML 自己的集成说明规定的就是对发布脚本做薄薄
一层 Exec 式包装 —— 而 make 是每个 macOS 开发者工具链里本来就有的、最薄
的那层包装。

环境变量，均有合理默认值：

- `OPENJML_HOME` —— 解压后的发布根目录（OpenJML 自己的构建说明所用的
  名字）。回退到 `JML_HOME`，再回退到 `/Users/Shared/openjml`。
- 求解器从该根目录下的 `Solvers-*` 发现，绝不从 `PATH` 发现；每个配方都
  在 `env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH` 下运行，以免 Homebrew
  泄漏进求解器发现。
- `SRCS` 钉死为 `Hello.java`，即已证明的源集合：记录只随已证明集合移动。

目标 —— 每个各给一行示例，每个目标写出自己的记录：

| 目标 | 示例 | 记录 |
| --- | --- | --- |
| `check` | `make check` | `runs/check.log` |
| `esc`（z3） | `make esc` | `runs/esc-green.log` |
| `esc-cvc5` 交叉核对 | `make esc-cvc5` | `runs/esc-green-cvc5.log` |
| `rac` 并运行 | `make rac` | `runs/rac.log` |
| `compile` | `make compile` | `runs/compile.log` |
| 默认：先 `check` 后 `esc` | `make` | —— |

上面四条命令仍可手工使用；Makefile 只是包装它们。`runs/install.log` 与
`runs/esc-red.log` 不是驱动记录：一个是工具版本记录，一个是红路径运行。

## 风格

JML 契约写成连续的 `//@` 子句行，绝不写成 `/*@ ... @*/` 块。偏好行式，
因为它读起来像 Java 25 的 `///` Markdown 文档注释（JEP 467）：一行行注释
一个子句，于是给人看的 Markdown 文档与给求解器看的 JML 规格可以干净地
叠加。多子句表达式在后续 `//@` 行续写。`pure` 修饰符在规格子句之后独占
一行 `//@`。

## Hello.java 中的工作集

- `requires` / `ensures` —— 每个带契约的方法；`voteTerm` 用条件式刻画
  `\result`。
- `\old` —— `Tally.increment`、`Tally.tallyAtMost`。
- `\result` —— `voteTerm`、`monotone`、`countAtMost`、`Tally.count`。
- 类 `invariant` —— `Tally`：`spec_public` 字段上的 `count >= 0`。
- 量词 —— `monotone` 的契约与循环不变式、`countAtMost` 的契约与循环不变式
  中的 `\forall`。
- `assignable \nothing` 与 `pure` —— `voteTerm`、`monotone`、`countAtMost`、
  `Tally.count`。
- 循环 `maintaining` / `decreasing` —— 在 `monotone` 与 `countAtMost` 中。

`main` 是 I/O 外壳，保持无注解。先放下 tally，再放下 log：log 的量化事实
在最后建立，并在其新鲜时被消费。

## OpenJML 21.0.30 工具笔记

本 hello world 所证明的工具版本之事实：

- 对模式匹配 `switch`，`--esc` 警告 "not yet sound for pattern-matching
  switch statements and expressions"。密封和类型上的穷尽 `switch` 保留；
  该警告是工具可靠性告诫，不是未证明的证明义务。
- `--rac` 要计算的量化规格需要 RAC 插桩器能够确定的界限：
  `0 <= k && k < i` 可以插桩，`0 <= k && k + 1 <= i` 被拒绝为未实现的
  构造。在 `int` 上两个范围相等，因此前一种形状同时服务两个证明器。
- 对代码中的 record 模式，`--rac` 提示 "record pattern in RAC" 且不再插桩；
  代码照常编译运行。
- 构造器的 `assignable` 子句不能显式或隐式引用 `this`；只能命名静态字段。
  无注解的构造器把帧定为 `\everything`，从而在调用点丢弃量化堆事实。
- JML 修饰符 `pure` 在轻量规格情形中跟在规格子句之后，不是前缀。
- 在本机上，z3 下的 `\num_of` 量化循环证明超出默认 300 秒 `--timeout`，
  而等价的 `\forall` 形状在数秒内证毕。
- cvc5-1.3.2 无法在默认 300 秒每查询 `--timeout` 内证毕 `countAtMost` 的
  证明义务（aborted proof: timeout），而 z3 在数秒内证毕同一批证明义务；
  其余方法在 cvc5 下可以证毕。交叉核对记录是
  `runs/esc-green-cvc5.log`。
