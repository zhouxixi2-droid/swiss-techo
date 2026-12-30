# 酒店实时查价接入说明

现状：GitHub Pages 继续提供静态页面。五家湖区酒店已经有人工预算区间、独立的公开起价来源、带日期/3成人/房间数的 Booking 搜索链接。**没有供应商生产权限和后端，站内尚无实时报价。** 未配置时不会发请求。没有自动刷新、爬虫、演示价格或自动更新全程均价。

## 供应商选择（2026-12-30核对）

| 接口 | 门槛 | 适用性 |
| --- | --- | --- |
| [Booking Demand](https://developers.booking.com/demand/docs/getting-started/prerequisites) | Managed Affiliate Partner、合同、Partner Centre、API token 与 Affiliate ID | 用户希望在站内显示 Booking 授权报价时采用；不是普通 Booking 登录账号即可调用 |
| [Expedia Rapid](https://developers.expediagroup.com/rapid/setup) | 合作伙伴审批、密钥、站点上线审核 | 可返回 Expedia 供应链报价，不应标成 Booking 价格 |
| [Nuitée LiteAPI rates](https://docs.nuitee.com/reference/post_hotels-rates) | 开通账户并确认生产权限、收费条款和这五家覆盖情况 | 有多房配置与实时 rates；沙箱、缓存公价接口不能冒充实时可售报价 |

ChatGPT 中安装 Booking 应用只用于对话内查询，不赋予此公开网站的 API 使用权。供应商密钥只放后端环境密钥存储，不放本仓库、HTML、localStorage 或 URL；不在聊天中粘贴。

## 已实现的前端接入位置

`src/hotel-rates.js` 提供查询参数、带日期的搜索链接、金额与人数/日期验证、15秒超时和报价过期检查。`src/app.js` 根据 `data/config.json` 中 `hotelRates.endpoint` 是否为空来决定是否显示“查询实时价”。当前为空。

上线时：

1. 在用户选定的 Cloudflare Worker / Vercel Function / 自有服务器中部署**仅查价**后端，配置供应商生产密钥和五家酒店的准确供应商 property ID。酒店名搜索结果需要人工核对地址，不能自动取第一个。
2. 后端只接受站内5个 hotel ID、入住2027-02-04、离店02-07或02-08、CHF、成人分房 `[2,1]` 或 `[3]`。供应商必须明确提供所需全部房间且三成人可住；不能把单房最低价乘2作为可售两房报价。
3. 如供应商需要 guestNationality，由实际住客确认后由受控配置或表单提供；不能根据中文界面推断国籍。传给供应商的入住人数据只用必要字段。
4. 配置生产域名精确 CORS 白名单、服务器端访问速率限制和总日调用预算（CORS 本身不防刷），限制酒店/日期/请求体长度、供应商超时。先明确供应商价格展示/缓存/跳转与税费规则。缓存键包括日期、币种、全部房间人数及供应商要求的客籍等影响价格的字段，测试数据不能进入生产缓存。
5. 将后端供应商响应转换为下面的本站契约。后端实现**尚未部署**，生产密钥和酒店 ID 未取得，不能仅填写供应商 API 地址启用。供应商 SDK/API 的数据结构需按实际批准版本实现并端到端核验。
6. 确认该域名服务由本人控制、无密钥在URL，设置 `hotelRates.endpoint` 为自己的 HTTPS 后端地址，再 `python3 build.py` 发布。

请求为 POST JSON，不带浏览器供应商密钥或 Cookie：

```json
{"hotelId":"htl-spiez-eden","checkin":"2027-02-04","checkout":"2027-02-07","currency":"CHF","occupancies":[2,1]}
```

成功响应结构（下面是契约示例，金额和时间为测试占位，**不能用作实际报价**）：

```json
{
  "hotelId":"htl-spiez-eden", "environment":"production", "status":"live",
  "checkin":"2027-02-04", "checkout":"2027-02-07", "currency":"CHF", "occupancies":[2,1],
  "totalChf":1800, "source":"实际授权供应商名",
  "roomDescription":"实际两间可售房型与2＋1成人床位",
  "mealPlan":"实际早餐条款", "cancellation":"实际取消截止时区、日期和费用",
  "taxStatus":"excluded", "taxes":"实际含税和到店另付明细",
  "queriedAt":"2026-12-30T12:00:00Z", "expiresAt":"2026-12-30T12:03:00Z"
}
```

`totalChf` 是**所选全部房间、完整住宿日期**的总额，含税口径由 `taxStatus` 和 `taxes` 明示。`taxStatus` 为 included/excluded/unknown。live 最多5分钟、cached 最多30分钟且未到 expiresAt；过期/测试数据/错人数/错日期/错币种/缺条款均不显示为有效报价。供应商缓存以 cached 标注，不能由后端改时间伪装新查询。报价不保证最终预订成功，进入平台时再核实。没有库存返回明确错误或HTTP422，限流429，供应商失败502，不能回退假价格。

## 人工预算口径

Eden CHF280–450、Belvédère400–600、Aare260–380、Deltapark300–550/间/晚为规划预留，**不是平台观测区间**。公开价格基准分别是瑞士旅游局279、官网冬季套餐800/2晚、瑞士旅游局259、官网3住2付704/3晚。套餐和基础房不完全可比，卡片保留餐食/SPA/起价限制。两房3/4晚只是预算区间×2×晚数；不把其作为可售库存。三成人一房不套用双人价。

## 检查

```bash
python3 build.py
node tests/regression.cjs
node tests/hotel-rates.cjs
```

生产后端、供应商库存和CORS在取得授权后还需实测；当前通过的mock验证只证明前端契约与错误处理。

Spedition新增CHF180–320/间/晚人工预留，官网无固定起价；Community Deal已核入口，不承诺折扣比例和本次日期库存。
