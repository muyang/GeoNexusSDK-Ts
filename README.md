<!--
Baseline: **GeoNexus-SDK v1.2.0** (Python), `main` @ `22e2a20` (2026-12-11).
v1.2.0 merges the GeoCard 1.1 / ISO 19115-profile work (until then developed on
a branch named `v1.2.0`) into `main`; the previous release was `v1.1.4`
(`0be5604`, 2026-11-22). The vendored `contracts/VERSION` reads `1.2.0`, which
now matches the package version.
This repository is now maintained as the TypeScript SDK itself; the vendored
contract files (`schemas/`, `contracts/`) are byte-identical to that commit and
are checked by tests. Refresh them with
`./scripts/sync-contracts.sh /path/to/GeoNexus-SDK`.
-->

# GeoNexus SDK for TypeScript

TypeScript 客户端，与 **GeoNexus-SDK v1.2.0（Python）内核对齐**。
包名 `@geonexus/core`，与 Python `geonexus_core`、Rust `geonexus_core` 同名同构。
零运行时依赖（Node ≥ 20 自带 `fetch`），可直接嵌入 Node 服务或边缘函数。

## 这层 SDK 覆盖什么

严格对应 Python SDK 的**内核**——只认识"卡片 + 协议"的那几层：

| 模块 | 职责 | 对应 Python |
|---|---|---|
| `geocard` | 卡片类型、契约校验、构建器 | `geonexus.geocard` |
| `geomcp` | JSON-RPC 信封、方法表、错误码、客户端 | `geonexus.geomcp.client` |
| `registry` | 注册、检索、审核、节点发现 | `geonexus.registry.client` |
| `planning` | 规划契约：能力角色、`TaskSpec` | `geonexus.planning` |
| `agent` | 委派契约：profile / task / result | `geonexus.agent_contracts` |
| `oge` | OGE 适配（数据/算子/算力/预览） | `geonexus.adapters.oge_*` |

**不包含**的部分是刻意留白的，而不是忘了做：任务图状态机、配方执行引擎、
GAAG、联邦下推，以及 v1.1.2–v1.2.0 引入的服务端能力（`admission` 准入、
`node_factory` 资源工厂、`operations` 租户配额、`remediation` 修复工具）。
这些要么是 Python 运行时专属（线程池、SQLite、本地进程执行），要么在
TypeScript 里没有对等物。硬凑一份"看起来全"的 API 只会让两边行为不一致。

规划与委派**契约**（类型与校验）是例外——它们是跨语言共享的"约定"，
不含执行，因此在这里完整实现。

> 顺带纠正一处说法：本 SDK 的 GeoCard 1.1 是 **ISO 19115-1 剖面（profile）**，
> 不是"全部 ISO 19115-1 元素对齐"。schema 里没有的 ISO 元素，上游也没有造。

> `contracts/VERSION` 目前写着 `1.2.0`：这是上游分支名的遗留，与 SDK 包版本
> `1.1.4` 不一致。本仓库按字节保留上游文件，只在测试里断言其内容一致。

## 安装

```bash
npm install @geonexus/core
```

本仓库内开发：

```bash
npm install --cache ./.npm-cache   # 缓存放工作区内，避免污染全局
npm test                            # 编译 + 跑 89 项测试
```

## 快速开始

```ts
import { GeoMcpClient, RegistryClient, validateGeoCard } from "@geonexus/core";

// 1. 问节点能做什么
const node = new GeoMcpClient({ baseUrl: "http://127.0.0.1:8787" });
const caps = await node.capabilities();

// 2. 执行一个技能
const result = await node.execute({
  skill: "oge-ndvi",
  params: { coverage: "Platform:Coverage:<影像>:<产品>", output: "ndvi_1" },
});

// 3. 让卡片可被发现
const registry = new RegistryClient({ baseUrl: "http://127.0.0.1:8790" });
await registry.register(validateGeoCard(card), "http://127.0.0.1:8787");
const hits = await registry.search({ capability: "ndvi" });
```

## GeoCard 校验：严格与宽松是分开的两层

```ts
import { geocardErrors, parseGeoCard, validateGeoCard } from "@geonexus/core";

geocardErrors(card);      // string[]：列出**全部**违规，不是只报第一条
validateGeoCard(card);    // 违规就抛 GeoCardValidationError
parseGeoCard(card);       // 只做结构解析，不查契约——用来检视别人给的坏卡
```

这一点和 Python 侧一致（`load_geocard(validate=False)` 也允许读入畸形卡片）。
把两者合成一个函数会导致"想看一眼坏卡"都做不到。

### 契约来源：同一份 schema

`sdk-ts/src/geocard.schema.json` 是仓库根 `schemas/geocard.schema.json` 的
**逐字节副本**，并由测试断言两者相同：

```ts
test("bundled schema is identical to the repository schema", ...)
```

三个 SDK 加 Java 侧都对着这一份文件校验，所以"TS 认为合法、Python 认为非法"
这种事在 CI 就会暴露，而不是等到联调。

校验器本身是**手写的 JSON Schema 子集实现**（`src/jsonschema.ts`），只支持
schema 实际用到的关键字。若有人给 schema 加了本实现不认识的关键字，
模块加载时就会抛错——**宁可启动失败，也不静默放行**，因为忽略约束的校验器
比没有校验器更危险（它会回报 valid）。

## OGE 客户端：按实测行为实现

```ts
import { OgeClient } from "@geonexus/core";

const oge = new OgeClient({ endpoint: "http://47.107.61.86/api" });
const page = await oge.listDataProducts({ dataType: 0, pageSize: 10 });
const png = await oge.getImagePreview(3538826); // 8 位展示预览，非原始像元
```

几条**实测确认**、且与直觉相反的行为，已在测试中锁定：

| 行为 | 说明 |
|---|---|
| 成功码是 `20000` | `200` 和 `0` 在本服务是**失败**码，当成成功会掩盖真实错误 |
| 鉴权失败是 `40003` | 也可能表现为 HTTP 401/403，统一映射为 `OgeAuthError` |
| 目录分页用 `pageNum` | 但结果检索用 `pageNumber`——两套历史命名，统一即 400 |
| `process/info` 非匿名 | 无 `tk` 时本地直接报错，不发注定失败的请求 |
| 影像范围是四角经纬度 | `upperLeftLat/Long` 等，不是 `bbox` |
| 矢量范围是独立标量 | `minLon`/`minLat`/`maxLon`/`maxLat` |

两个站点**不是同一套数据**（生产站 48 个产品 / 测试站 34 个），所以卡片要
记录实际用的地址：

```ts
import { OGE_API_BASE, OGE_TEST_API_BASE } from "@geonexus/core";
```

### 注入防护

Coverage 引用会被拼进 OGE 后端查询，所以每段走字符白名单（字母、数字、
下划线、点、括号、连字符、中日韩汉字）。空格、引号、斜杠、分号一律拒绝。
`getCogUrl()` 同样拒绝含 `../`、`?`、`#` 的 `processId`。

真实目录名都能通过：

```ts
OgeClient.coverageRef("n029e118", "蒙古SDG15.3.1");
// → "Platform:Coverage:n029e118:蒙古SDG15.3.1"
```

## OGE 资产 → GeoCard

```ts
import { rasterProductCard, operatorCard, computeResourceCard, checkedCard } from "@geonexus/core";

const { card, warnings } = rasterProductCard(product, {
  endpoint: OGE_TEST_API_BASE,
  image,                       // 传了就用首景标识与四角范围
  licenseName: "OGE-Terms",   // 许可只能人工给
});
checkedCard({ card, warnings }); // 校验通过才返回
```

每个构建函数都返回 `{ card, warnings }`。`warnings` 说明**哪些事实没拿到**：

- 没有空间范围 → 卡片不带 `spatial`，并且**不会**编一个 bbox
- 没给 `licenseName` → 只告警，不替你决定数据能不能这么用
- 算力没给规格 → `runtime` 整个字段都不写

最后一条尤其重要：空字段让调度器知道"未知"，而猜一个 `cpu: 4` 会让它以为
"四核可用"，然后把任务调度到跑不动的机器上。**空比错安全。**

## v1.2.0 新增

对齐 Python SDK v1.2.0 的内核变更，均为**加法**，旧代码不受影响：

| 变更 | 用法 |
|---|---|
| **GeoCard 1.1** | `geocard_version: "1.1"`；新增 19 个顶层模块（`spatial.vertical`、`bands[].semantics`、`citation`、`topic_categories`、`extensions` 等）。**全部可选**：`required` 仍只有 5 个核心字段，1.0 卡片在 1.1 schema 下依然合法 |
| **ISO 19115-1 是剖面不是全集** | 上游 `iso19115.py` 的 CROSSWALK 有 45 条字段映射，覆盖 `MD_Metadata`、`MD_Identification`、`CI_Citation`、`EX_Extent`、`MD_Distribution` 等；文档明确写着"profile, not the full standard"，没有对应字段的 ISO 元素不臆造 |
| 4 个应用错误码 | `QuotaExceeded(2010)` / `AuthorizationRequired(2011)` / `IdempotencyConflict(2012)` / `InvocationPending(2013)` |
| 清单摘要固定 | `new GeoMcpClient({ expectedManifestDigest: "sha256:…" })` → 请求头 `X-GeoNexus-Manifest-Digest` |
| `geo.invoke` 类型化 | `node.invoke({ model, request_id, inputs })`；同一 `request_id` 重放即幂等 |
| 节点观测 | `getNodes()` 返回 `NodesResult`，每个节点带 `observation.status`（`available` / `degraded` / `unavailable` / `unverified`） |
| 规划契约 | `parsePlanningProfile` / `parseTaskSpec` / `profileOf` / `checkRole` |
| 委派契约 | `parseAgentProfile` / `parseAgentTask` / `parseAgentResult` |

校验器为此补了三个 JSON Schema 关键字：`$defs`、`$ref`（本地 `#/$defs/...`）
与 `propertyNames`。加它们不是"顺手支持"，而是因为契约真的用了——不支持就必须
在导入时报错，而不是放过未校验的字段。

`observation.status` 取代了布尔 `healthy`：把"没探测过"与"探测过且挂了"
分开。旧字段仍然返回（未探测时为 `null`），但新代码应当读 `status`。

```ts
import { checkRole, parsePlanningProfile, profileOf } from "@geonexus/core";

const upstream = parsePlanningProfile({ operation: "catalogue", result_role: "footprint" });
const downstream = profileOf(card, binding)!;
checkRole(upstream, downstream, "raster"); // 抛错：footprint 不是 analytic_raster
```

角色不匹配是最容易被忽略的编排错误——一张"范围图"喂进"分区统计"，
结果看起来合理，但完全没有意义。`checkRole` 把这件事变成显式失败。

## 错误处理

```ts
import { GeoMcpError, GeoMcpErrorCode, OgeAuthError } from "@geonexus/core";

try {
  await node.execute({ skill: "oge-ndvi" });
} catch (error) {
  if (error instanceof GeoMcpError) {
    if (error.code === GeoMcpErrorCode.SkillNotFound) { /* 技能不存在 */ }
    if (error.isProtocolLevel) { /* 负数 = JSON-RPC 协议层 */ }
    console.log(error.category); // "skill-not-found" / "protocol" / ...
  }
}
```

错误码分两段且不相交，测试会断言这一点：

- **负数**：JSON-RPC 2.0 保留码（`-32700` / `-32600` / `-32601` / `-32602` / `-32603`），不可自造
- **2xxx**：GeoNexus 应用码（`2000` 合约不满足 … `2009` 联邦不可解析，v1.1.4 起追加 `2010`–`2013`）

混淆两者会让客户端无法区分"协议层失败"与"业务拒绝"，重试策略就会出错。

## 测试

```bash
npm test
```

89 项，分五组：

- `test/geocard.test.ts` — 契约、schema 一致性、严格/宽松分层、GeoCard 1.1 的
  ISO 19115 剖面模块（`$ref` 解析、`propertyNames` 约束、扩展键前缀、嵌套 required）
- `test/geomcp.test.ts` — 信封语义、清单摘要头、`invoke` 幂等参数、错误码分段，
  **直接复用 `contracts/mocks/` 的共享样本**
- `test/planning.test.ts` — 规划档案校验、默认值、角色匹配
- `test/agent.test.ts` — 委派契约的 32 位摘要、预算与状态枚举
- `test/oge.test.ts` — 实测行为、注入防护、转卡不编造

`geomcp` 那组读取仓库根 `contracts/mocks/*.json`（含 `errors/`）。那是 Java 侧
也在用的标准响应，所以"TS 解析不了 Java 的响应"这类问题会在这里失败。

## 与 Python 示例的对应

Python 仓库的 `examples/` 里其实有**两批**东西，别混为一谈：

| 批次 | 位置 | 性质 |
|---|---|---|
| 递进案例 | `examples/case_studies/`（`c01`–`c16` + `data/`） | 16 个可运行案例，同一条线索：东非 El Niño → 雨季展望。多数要起节点、跑服务端 |
| 场景示例 | `examples/agent`、`amazon_ndvi`、`stac*`、`ogc_*`、`federated` 等 15 个目录 | 各自独立的能力演示，偏向"某个适配器怎么用" |

本 SDK 覆盖的是**协议与卡片**，所以递进案例里能完整复现的只有开头几个：

| 案例 | TypeScript |
|---|---|
| `c01_first_geocard` | **完整可做**：`GeoCardBuilder` + `validateGeoCard` |
| `c02_folder_to_node`、`c03_function_operator`、`c06`–`c08` | 不做：起节点、注册算子、跑模型是服务端运行时 |
| `c04_raster_zonal`、`c05_vector_join` | 部分：节点已存在时，用 `execute` 调用；算法本身在服务端 |
| `c13_review_announce` | 部分：注册中心的 `approve` / `reject` 可做；准入与公告是服务端 |
| `c15_workflow` | 部分：`plan` 取任务图可做；执行要节点 |
| `c09`–`c11`、`c12`、`c14`、`c16` | 不做：数据分析、修复工具、MCP 托管、GeoHarness 对等接入 |

场景示例的对应关系更直接：`stac*` → 构建卡片并注册；`ogc_*` → 卡片 + `plan`；
`plugin_demo_ndvi` / `amazon_ndvi` → `execute`；`federated*` → 只能解析协议，
跨节点执行属服务端；`operations` → 服务端配额与证据服务。

这些案例没有逐行翻译过来——逐行翻译会让人以为 TS 也能跑服务端流程。

## 与 Python 的已知差异

| 项 | Python | TypeScript | 原因 |
|---|---|---|---|
| `type` 枚举 | 模型宽松、校验器强制 | 同样分层 | 有意保留"检视坏卡"能力 |
| 哈希后缀 | `sha256[:8]` | FNV-1a（8 hex） | 避免为一次哈希引入依赖；**跨语言 id 不保证相同** |
| 服务端 | 完整实现 | 不提供 | 见文首"这层 SDK 覆盖什么" |

如果确实需要跨语言一致的卡片 id，应当显式传入 `id`，而不是依赖自动生成。
