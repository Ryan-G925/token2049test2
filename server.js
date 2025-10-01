
// server.js - Stake&Steak minimal Pi app backend
// 中文注释帮助学习。此后端用于：
// 1) 校验前端传来的 accessToken（/api/auth/me -> GET /v2/me）
// 2) 在支付回调里“开发者批准 / 完成”支付（/payments/approve 与 /payments/complete）
// 3) 提供极简的活动创建、加入、签到与结算接口（内存数据库，重启会丢失，便于演示）
// 4) （可选）如果配置了 PI_WALLET_PRIVATE_SEED，则自动给需要退款的到场者发起 A2U 退款。

require('dotenv').config();
const express = require('express');
const path = require('path');
const axios = require('axios');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.PI_API_KEY;
const DEBUG = String(process.env.DEBUG || 'false').toLowerCase() === 'true';

// （可选）加载 pi-backend 以支持 App->User 退款
let PiBackend = null;
let piInstance = null;
if (process.env.PI_WALLET_PRIVATE_SEED) {
  try {
    PiBackend = require('pi-backend').default || require('pi-backend');
    piInstance = new PiBackend(API_KEY, process.env.PI_WALLET_PRIVATE_SEED);
    console.log('✅ A2U refund support enabled (pi-backend initialized)');
  } catch (e) {
    console.warn('⚠️ Failed to init pi-backend; A2U refunds disabled. Error:', e.message);
    piInstance = null;
  }
}

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---- In-memory "database" for demo ----
/**
 * events: {
 *   [eventId]: {
 *     id, name, pledge (number, in Pi), organizerUid,
 *     participants: {
 *        [uid]: { username, paidPledge: bool, pledgePaymentId, pledgeTxid, checkedIn: bool,
 *                 topUpPaid: number, topUpPayments: [{paymentId, txid}] }
 *     },
 *     settled: bool,
 *     bill: number,
 *     settlement: {
 *        attendees: string[], noShows: string[],
 *        noShowPool: number, remainderToPay: number,
 *        perPersonShare: number,
 *        allocations: [{ uid, username, share, topUp, refund }]
 *     }
 *   }
 * }
 */
const db = { events: {} };

// Utility: log helper
function log(...args) { if (DEBUG) console.log('[DEBUG]', ...args); }

// ---- Auth: verify access token ----
app.post('/api/auth/me', async (req, res) => {
  try {
    const { accessToken } = req.body;
    if (!accessToken) return res.status(400).json({ error: 'missing accessToken' });
    const r = await axios.get('https://api.minepi.com/v2/me', {
      headers: { authorization: `Bearer ${accessToken}` }
    });
    return res.json(r.data);
  } catch (e) {
    const status = e.response?.status || 500;
    return res.status(status).json({ error: e.message, from: 'pi /v2/me' });
  }
});

// ---- Payments: approve & complete (server-side) ----
app.post('/payments/approve', async (req, res) => {
  try {
    const { paymentId } = req.body;
    if (!paymentId) return res.status(400).json({ error: 'missing paymentId' });
    const url = `https://api.minepi.com/v2/payments/${paymentId}/approve`;
    const r = await axios.post(url, null, {
      headers: { authorization: `Key ${API_KEY}` }
    });
    log('approve dto:', r.data);
    res.json(r.data);
  } catch (e) {
    const status = e.response?.status || 500;
    res.status(status).json({ error: e.message, details: e.response?.data });
  }
});

app.post('/payments/complete', async (req, res) => {
  try {
    const { paymentId, txid } = req.body;
    if (!paymentId || !txid) return res.status(400).json({ error: 'missing paymentId or txid' });
    const url = `https://api.minepi.com/v2/payments/${paymentId}/complete`;
    const r = await axios.post(url, { txid }, {
      headers: { authorization: `Key ${API_KEY}` }
    });
    log('complete dto:', r.data);
    res.json(r.data);
  } catch (e) {
    const status = e.response?.status || 500;
    res.status(status).json({ error: e.message, details: e.response?.data });
  }
});

// ---- Event APIs ----

// Create event
app.post('/api/events', (req, res) => {
  const { name, pledge, organizerUid } = req.body;
  if (!name || typeof pledge !== 'number' || pledge <= 0) {
    return res.status(400).json({ error: 'name and positive numeric pledge required' });
  }
  const id = uuidv4().slice(0, 8);
  db.events[id] = {
    id, name, pledge: Number(pledge),
    organizerUid: organizerUid || null,
    participants: {},
    settled: false,
    bill: 0,
    settlement: null
  };
  res.json({ id, name, pledge: Number(pledge) });
});

// Get event details
app.get('/api/events/:id', (req, res) => {
  const ev = db.events[req.params.id];
  if (!ev) return res.status(404).json({ error: 'event not found' });
  const counts = {
    totalParticipants: Object.keys(ev.participants).length,
    checkedIn: Object.values(ev.participants).filter(p => p.checkedIn).length,
    paidPledge: Object.values(ev.participants).filter(p => p.paidPledge).length
  };
  res.json({ id: ev.id, name: ev.name, pledge: ev.pledge, counts, settled: ev.settled, bill: ev.bill, settlement: ev.settlement });
});

// Join (after pledge payment completed)
app.post('/api/events/:id/join', (req, res) => {
  const ev = db.events[req.params.id];
  if (!ev) return res.status(404).json({ error: 'event not found' });
  const { uid, username, pledgePaymentId, pledgeTxid } = req.body;
  if (!uid || !pledgePaymentId || !pledgeTxid) return res.status(400).json({ error: 'uid, pledgePaymentId, pledgeTxid required' });
  const existing = ev.participants[uid] || { username };
  ev.participants[uid] = {
    username: username || existing.username || 'unknown',
    paidPledge: true,
    pledgePaymentId,
    pledgeTxid,
    checkedIn: existing.checkedIn || false,
    topUpPaid: existing.topUpPaid || 0,
    topUpPayments: existing.topUpPayments || []
  };
  res.json({ ok: true });
});

// Check-in
app.post('/api/events/:id/checkin', (req, res) => {
  const ev = db.events[req.params.id];
  if (!ev) return res.status(404).json({ error: 'event not found' });
  const { uid, username } = req.body;
  if (!uid) return res.status(400).json({ error: 'uid required' });
  if (!ev.participants[uid]) {
    return res.status(400).json({ error: 'join first (pay pledge) before check-in' });
  }
  ev.participants[uid].checkedIn = true;
  if (username) ev.participants[uid].username = username;
  res.json({ ok: true, checkedIn: true });
});

// Settle bill (merchant)
app.post('/api/events/:id/settle', async (req, res) => {
  const ev = db.events[req.params.id];
  if (!ev) return res.status(404).json({ error: 'event not found' });
  const { bill } = req.body;
  const total = Number(bill);
  if (!Number.isFinite(total) || total < 0) return res.status(400).json({ error: 'bill must be a non-negative number' });

  // Compute pools
  const uids = Object.keys(ev.participants);
  const attendees = uids.filter(uid => ev.participants[uid].checkedIn);
  const noShows = uids.filter(uid => ev.participants[uid].paidPledge && !ev.participants[uid].checkedIn);

  const noShowPool = noShows.length * ev.pledge;
  const remainderToPay = Math.max(total - noShowPool, 0);
  const perPersonShare = attendees.length > 0 ? remainderToPay / attendees.length : 0;

  // Calculate allocations against each attendee's pledge P
  const allocations = attendees.map(uid => {
    const P = ev.pledge;
    const S = perPersonShare;
    const topUp = Math.max(0, S - P);
    const refund = Math.max(0, P - S);
    return { uid, username: ev.participants[uid].username, share: Number(S.toFixed(6)), topUp: Number(topUp.toFixed(6)), refund: Number(refund.toFixed(6)) };
  });

  ev.settled = true;
  ev.bill = total;
  ev.settlement = {
    attendees, noShows,
    noShowPool: Number(noShowPool.toFixed(6)),
    remainderToPay: Number(remainderToPay.toFixed(6)),
    perPersonShare: Number(perPersonShare.toFixed(6)),
    allocations
  };

  // (Optional) auto-refund with pi-backend if configured
  const refunds = [];
  if (piInstance) {
    for (const alloc of allocations) {
      if (alloc.refund > 0) {
        try {
          const paymentId = await piInstance.createPayment({
            amount: alloc.refund,
            memo: `Stake&Steak refund for ${ev.name}`,
            metadata: { eventId: ev.id, type: 'refund' },
            uid: alloc.uid
          });
          const txid = await piInstance.submitPayment(paymentId);
          const completed = await piInstance.completePayment(paymentId, txid);
          refunds.push({ uid: alloc.uid, username: alloc.username, paymentId, txid });
        } catch (e) {
          console.warn('Refund failed for', alloc.uid, e.message);
        }
      }
    }
  }

  res.json({ ok: true, settlement: ev.settlement, refunds });
});

// Record a top-up payment (after client pays via Pi.createPayment)
app.post('/api/events/:id/topup', (req, res) => {
  const ev = db.events[req.params.id];
  if (!ev) return res.status(404).json({ error: 'event not found' });
  const { uid, paymentId, txid, amount } = req.body;
  if (!uid || !paymentId || !txid || typeof amount !== 'number') return res.status(400).json({ error: 'uid, paymentId, txid, amount required' });
  if (!ev.participants[uid]) return res.status(400).json({ error: 'participant not found' });
  ev.participants[uid].topUpPaid += Number(amount);
  ev.participants[uid].topUpPayments.push({ paymentId, txid, amount: Number(amount) });
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`🚀 Stake&Steak backend running at http://localhost:${PORT}`);
  if (!API_KEY) console.warn('⚠️ Missing PI_API_KEY in .env; payments approve/complete will fail.');
});
