# Stake&Steak · Pi 最小可运行样例（前后端）

本项目演示如何把一个**押金式聚餐**应用接入 **Pi App Platform**（在 Pi Browser 中运行），覆盖：用户授权、创建支付、服务端批准/完成支付、活动创建/签到/结算（“**罚没池优先**”规则）等最小闭环。

> 适合用来**测试发布到 Pi** 的基本流程：在开发者门户设置 Development URL → Pi Browser 沙盒授权 → 前后端联调 → （可选）开启 A2U 自动退款 → 准备上线。

---

## 1. 本地运行

```bash
# 1) 解压后，进入目录
cd stake-and-steak-pi-minapp

# 2) 安装依赖
npm install

# 3) 复制环境变量并填写
cp .env.example .env
# 编辑 .env：
# - PI_API_KEY= 从 Pi Developer Portal App Dashboard 复制的 API Key
# - PORT=3000 可保持默认
# - （可选）PI_WALLET_PRIVATE_SEED= 你的 App 钱包私钥（以 S 开头），用于 A2U 自动退款

# 4) 启动
npm start
# 看到：🚀 Stake&Steak backend running at http://localhost:3000
```

> Windows 如果没有 `cp` 命令，用资源管理器复制 `.env.example` 改名为 `.env`。

---

## 2. 在 Pi Browser 沙盒里打开（关键）

1. **开发者门户**（请在 *Pi Browser* 中打开）：进入 `pi://develop.pinet.com` → 打开你的应用 → 在页面底部找到 **Development URL**，把它复制到电脑浏览器打开，会显示一个“需要登录”的随机码页面。
2. 打开手机 **Pi App** → 侧边栏 **Pi Utilities** → **Authorize Sandbox** → 输入上一步看到的随机码，确认。
3. 回到电脑浏览器，页面会跳转到你的本地应用：`http://<你的电脑IP>:3000/`。  
   - 电脑与手机需在**同一局域网**（同一 Wi‑Fi）。  
   - Windows 查看本机 IPv4：`ipconfig`。把浏览器地址栏里的 `localhost` 换成 `你的IPv4:3000`。  
   - 若手机显示 **this page could not be loaded**：检查 Windows 防火墙是否允许 3000 端口、是否使用了 HTTPS（必须 **HTTP**）、是否已完成 *Authorize Sandbox*。

> SDK 沙盒开关：本项目前端 `index.html` 里已设置 `Pi.init({ version: "2.0", sandbox: true })`。

参考官方文档：Quick Start（集成 SDK、Authorize Sandbox、支付 4 步）【见源码注释中的链接】。

---

## 3. 如何在页面上测试

1. 点击 **Authenticate**（请求 `payments` 和 `username` 范围），前端会拿到 `accessToken` 与 `uid`，随后**调用后端** `/api/auth/me` 校验令牌（`GET /v2/me`）。  
2. **Create Event**：输入活动名与押金金额（Pi），点 Create。记下返回的 **Event ID**。
3. **Join & Pay Pledge**：填入 **Event ID** → Load Event → 点击 **Pay Pledge with Pi**：  
   - 前端 `Pi.createPayment` 创建支付；在回调里：  
     - `onReadyForServerApproval(paymentId)` → 调用后端 `/payments/approve`（`POST /v2/payments/{id}/approve`）  
     - `onReadyForServerCompletion(paymentId, txid)` → 调用后端 `/payments/complete`（`POST /v2/payments/{id}/complete`）  
     - 完成后调用 `/api/events/:id/join` 记录参会者
4. **Check-in**：填 Event ID 点击 **Check in**（演示用途，实际可做成商家端扫码/核验）。
5. **Merchant Settle**：填 Event ID 与 **Final bill**（总账单 Pi），点击 **Settle**：后端按“**罚没池优先**”计算：  
   - 罚没池 = 所有**已付押金但未到场**的人数 × 押金  
   - 先用罚没池冲抵账单；若仍有剩余，则**均分**给到场者（`perPersonShare`）  
   - 对每位到场者，计算：  
     - `topUp = max(0, perPersonShare - pledge)`（需补差额）  
     - `refund = max(0, pledge - perPersonShare)`（可退款）
6. **Top-up**：需要补差额的到场者可在第 6 区域输入 Event ID 与金额，完成二次支付并回传到后端 `/api/events/:id/topup`。  
7. **退款（可选 A2U 自动化）**：如果 `.env` 中设置了 `PI_WALLET_PRIVATE_SEED`，后端会用 `pi-backend` 自动发起 **App→User** 退款并完成支付；否则仅在结算结果里标注应退金额（你可后续手动处理）。

---

## 4. 关键代码位置

- 前端加载 SDK 与沙盒：`/public/index.html`  
  ```html
  <script src="https://sdk.minepi.com/pi-sdk.js"></script>
  <script> Pi.init({ version: "2.0", sandbox: true }) </script>
  ```
- 调用 `Pi.authenticate` 与 `Pi.createPayment`：`/public/app.js`
- 服务端批准与完成支付：`/payments/approve` 与 `/payments/complete`  
  使用 **Server API Key** 调用：
  - `POST https://api.minepi.com/v2/payments/{payment_id}/approve`
  - `POST https://api.minepi.com/v2/payments/{payment_id}/complete`
- 校验 `accessToken`：`/api/auth/me` → `GET https://api.minepi.com/v2/me`

---

## 5. 准备上线（从沙盒到实际发布）

1. 在前端把 `Pi.init({ sandbox: true })` 改为 `false`，并在开发者门户确认 **App Network** 与 **App URL**。  
2. 完成 **Developer Portal Checklist**、**Mainnet Listing Requirements**，并确保后端部署在公网（HTTPS 推荐）。  
3. 安全：服务端仅在拿到 **200 状态的 PaymentDTO**（/complete）后**才**发货/记账，勿信任前端回传。

---

## 参考文档

- Quick Start（集成 SDK / 支付 4 步）  
- SDK：`Pi.init`、`Pi.authenticate`、`Pi.createPayment`  
- Platform APIs：`/v2/me`、`/v2/payments/{id}/approve|complete`  
- 支付完整流程与安全注意事项

> 以上链接均可在源码注释或 Pi Developer Guide 中找到。
