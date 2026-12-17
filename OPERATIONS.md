# 接入、核验与恢复

## 启动和隔离

使用 Node.js 24。`npm start` 启动只监听 `127.0.0.1` 的桌面服务，默认端口 7416，可通过 `PORT` 改写。URL 里的 `?desk=1` 选择共享账本。无查询参数时始终使用独立浏览器沙盒。GitHub Pages 只支持后者。

SQLite 默认位于 `LOCALAPPDATA`、`XDG_STATE_HOME` 或用户本地状态目录下的 `scopebrake/console.sqlite`，按上述顺序选择。建议给每次演练指定独立数据库的绝对路径。两个进程使用同一个文件才能互相看到变更。

```sh
# macOS / Linux 操作台
SCOPEBRAKE_DB=/tmp/scopebrake-lab.sqlite node service.js --example
# 另一个进程由 MCP 客户端启动
SCOPEBRAKE_DB=/tmp/scopebrake-lab.sqlite SCOPEBRAKE_AGENT=iris node bridge.js
```

```powershell
# Windows。为两个进程配置相同的 SCOPEBRAKE_DB。
$env:SCOPEBRAKE_DB = Join-Path $env:TEMP 'scopebrake-lab.sqlite'
node service.js --example
```

在支持 stdio 的 MCP 客户端中将命令设为 `node`，参数是 `bridge.js` 的绝对路径。通过服务进程环境变量 `SCOPEBRAKE_AGENT` 选择 `iris`、`kestrel`、`moss`、`dune`，默认 iris。服务向标准输出写入逐行 JSON-RPC，诊断由标准错误输出。支持 2025-11-25 版工具子集、初始化、初始化完成通知和 ping。没有远程传输、资源发现、采样或模型请求。没有做全协议一致性认证。

| 工具 | 参数 | 语义 |
| --- | --- | --- |
| `quota` | 空对象 | 汇总额度、停权和时钟 |
| `propose` | key、job | 新申请或取回相同编号的已有状态 |
| `inspect` | key | 查询进程绑定智能体的记录 |
| `commit_simulation` | key、job | 原样提交参数，至多记账一次 |
| `withdraw` | key | 取消该智能体的在途申请 |

试用 `propose` 或 `commit_simulation` 的参数如下。先提交，再在共享台点击「更多 → 刷新账本」，另一位业务负责人签字后尝试执行。再次提交执行应收到 `DUP_USE`。改变卡数后提交会收到 `DRIFT`。

```json
{
  "key": "lab-006",
  "job": {"task":"vector","pool":"shared","data":"team","cards":4,"minutes":60}
}
```

`task` 接受 eval、vector、tune。`pool` 接受 vault、shared、burst。`data` 接受 open、team、sealed。卡数 1–16，时长 1–720 分钟，均为整数。key 为 2–40 个 ASCII 字母、数字、下划线或短横线，首位须为字母或数字。编号在账本内全局唯一。客户端应检查返回的 `status`、`code` 和 `isError`。RETRY 表示取回历史状态，只有 ready 允许首次模拟执行。按下列命令运行真实子进程握手测试。

```sh
node --test --test-name-pattern="stdio|MCP" runtime.test.js
```

## 事务与故障语义

`GET /api/ledger` 返回 head 和 archive。`POST /api/commands` 接收含当前 head 和 command 的 JSON，要求 `X-ScopeBrake: desk`。仅接受匹配环回 Host 的请求，存在 Origin 时必须同源。它是本机演练接口，不提供身份验证。**不要代理到公共网络，也不要让不可信客户端访问本机服务。** MCP 工具的可见范围不构成操作系统级权限边界。

1. SQLite 在写入前获取 `BEGIN IMMEDIATE` 锁，重验已提交的事件和摘要，随后比对页面带来的 head。版本陈旧返回 409，请刷新后重新判断。MCP 写入在锁内直接取最新状态。
2. 结构非法的请求整体回滚。参数合法但业务被拒时，仍写入含拒绝理由的回执。观察 HTTP 200 只能证明请求得到处理，不能据此推断获得执行权限。
3. 新命令的结果、事件序号、逻辑分钟、策略版本及操作后配额一起写入。事务提交前不执行外部副作用。简化版每次均验证完整前缀，最多 2,500 条事件。它面向演练，长账本重放会变慢。
4. 区间采用左闭右开。许可持续到截止分钟之前。仅显式推进时钟产生超时，关掉电脑不会改变演练时间。发布新策略让全部在途许可失效，选择「载入上一版」只是恢复草案。

## 证据和恢复

```sh
node inspect.js
node inspect.js --export > review.json
node inspect.js --verify review.json
node inspect.js --pin REPLACE_WITH_AN_EARLIER_HEAD
```

重定向文件使用 UTF-8。每个数据库行的摘要覆盖上一摘要与按键排序的事件 JSON。保存在独立可信位置的历史 head 可以检测部分替换与历史截短。没有外部 head 时，整库被重写或删除末尾可能不被发现。摘要无私钥，无法证明作者身份。JSON 导出包含完整参数及意见，重演只验证内在一致性。导入只会替换当前标签页的演练，不能覆盖共享数据库。请勿提交私人档案。

若完整性检查失败，先停止所有写入者。保留原数据库、WAL 与伴随文件，使用已知一致的备份另起路径，按外部保存的 head 核验后再恢复。没有可信备份时，新建空白演练并保留原件供排查，不要把自动重建的日志当成可信历史。

## 外部资料和本项目的选择

- 智能体代表用户执行操作及其可控性是本项目选题背景。[NIST AI Agent Standards Initiative](https://www.nist.gov/news-events/news/2026/02/announcing-ai-agent-standards-initiative-interoperable-and-secure)
- 接口按固定版协议的[生命周期](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)、[传输](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)和[工具定义](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)实现。
- 配额数值、双签规则、时钟、回放负载和产品交互均为本项目的独立设计。上述资料没有给出这些阈值或项目背书。
