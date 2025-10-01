/* app.js - frontend logic for Stake&Steak demo */
const Pi = window.Pi;

let auth = null;           // { accessToken, user:{ uid, username? } }
let currentEvent = null;   // event details after load

function $(sel){ return document.querySelector(sel); }
function setText(id, txt){ const el = typeof id==='string'?$(id):id; if(el) el.textContent = txt; }

async function postJSON(url, data){
  const r = await fetch(url, { method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify(data||{}) });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

function logJSON(el, obj){
  el.textContent = JSON.stringify(obj, null, 2);
}

// Authenticate
$('#btn-auth').addEventListener('click', async () => {
  try {
    const scopes = ['payments','username'];
    function onIncompletePaymentFound(payment){
      console.log('incomplete payment found', payment);
      // In a real app, you may want to complete/cancel it properly.
    }
    auth = await Pi.authenticate(scopes, onIncompletePaymentFound);
    logJSON($('#auth-result'), auth);
    setText('#user-info', `Signed in as @${auth.user?.username || auth.user?.uid}`);

    // Verify on server
    const me = await postJSON('/api/auth/me', { accessToken: auth.accessToken });
    console.log('server /me', me);
  } catch (e) {
    alert('Auth failed: ' + e.message);
    console.error(e);
  }
});

// Create event
$('#btn-create').addEventListener('click', async () => {
  if (!auth) return alert('Please Authenticate first');
  const name = $('#event-name').value.trim();
  const pledge = Number($('#event-pledge').value);
  if (!name || !Number.isFinite(pledge) || pledge <= 0) return alert('Fill event name & positive pledge');
  const ev = await postJSON('/api/events', { name, pledge, organizerUid: auth.user.uid });
  $('#create-output').textContent = `Created: ${ev.name} (ID: ${ev.id}), pledge = ${ev.pledge} Pi`;
  $('#join-event-id').value = ev.id;
  $('#checkin-event-id').value = ev.id;
  $('#settle-event-id').value = ev.id;
  $('#topup-event-id').value = ev.id;
});

// Load event
$('#btn-load-event').addEventListener('click', async () => {
  const id = $('#join-event-id').value.trim();
  if (!id) return alert('Input Event ID');
  const r = await fetch('/api/events/' + id);
  if (!r.ok) return alert('Event not found');
  currentEvent = await r.json();
  $('#event-info').textContent = `Event: ${currentEvent.name}, pledge: ${currentEvent.pledge} Pi, participants=${currentEvent.counts.totalParticipants}, checked-in=${currentEvent.counts.checkedIn}`;
  $('#btn-pay-pledge').disabled = false;
});

// Pay pledge using Pi.createPayment
$('#btn-pay-pledge').addEventListener('click', async () => {
  if (!auth) return alert('Please Authenticate first');
  if (!currentEvent) return alert('Load event first');
  const pledge = currentEvent.pledge;
  const memo = `Stake&Steak pledge for ${currentEvent.name}`;
  const metadata = { eventId: currentEvent.id, type: 'pledge' };

  const onReadyForServerApproval = async (paymentId) => {
    $('#pledge-log').textContent += `\n[approve] paymentId=${paymentId}`;
    await postJSON('/payments/approve', { paymentId });
  };

  const onReadyForServerCompletion = async (paymentId, txid) => {
    $('#pledge-log').textContent += `\n[complete] paymentId=${paymentId}, txid=${txid}`;
    await postJSON('/payments/complete', { paymentId, txid });
    // Mark join
    await postJSON(`/api/events/${currentEvent.id}/join`, { uid: auth.user.uid, username: auth.user.username, pledgePaymentId: paymentId, pledgeTxid: txid });
    $('#pledge-log').textContent += `\n[joined] @${auth.user.username} joined event ${currentEvent.id}`;
  };

  const onCancel = (paymentId) => {
    $('#pledge-log').textContent += `\n[cancelled] paymentId=${paymentId}`;
  };
  const onError = (error, payment) => {
    $('#pledge-log').textContent += `\n[error] ${error?.message || error}`;
  };

  try {
    await Pi.createPayment({ amount: pledge, memo, metadata }, { onReadyForServerApproval, onReadyForServerCompletion, onCancel, onError });
  } catch (e) {
    $('#pledge-log').textContent += `\n[createPayment error] ${e?.message || e}`;
  }
});

// Check-in
$('#btn-checkin').addEventListener('click', async () => {
  if (!auth) return alert('Please Authenticate first');
  const id = $('#checkin-event-id').value.trim();
  const r = await postJSON(`/api/events/${id}/checkin`, { uid: auth.user.uid, username: auth.user.username });
  $('#checkin-output').textContent = JSON.stringify(r, null, 2);
});

// Settle
$('#btn-settle').addEventListener('click', async () => {
  const id = $('#settle-event-id').value.trim();
  const bill = Number($('#settle-bill').value);
  if (!id || !Number.isFinite(bill) || bill < 0) return alert('Fill Event ID and non-negative bill');
  const r = await postJSON(`/api/events/${id}/settle`, { bill });
  $('#settle-output').textContent = JSON.stringify(r, null, 2);
});

// Top-up payment (after settlement)
$('#btn-topup').addEventListener('click', async () => {
  if (!auth) return alert('Please Authenticate first');
  const id = $('#topup-event-id').value.trim();
  const amount = Number($('#topup-amount').value);
  if (!id || !Number.isFinite(amount) || amount <= 0) return alert('Fill Event ID & positive amount');

  const memo = `Stake&Steak top-up for event ${id}`;
  const metadata = { eventId: id, type: 'topup' };

  const onReadyForServerApproval = async (paymentId) => {
    $('#topup-log').textContent += `\n[approve] ${paymentId}`;
    await postJSON('/payments/approve', { paymentId });
  };
  const onReadyForServerCompletion = async (paymentId, txid) => {
    $('#topup-log').textContent += `\n[complete] ${paymentId} txid=${txid}`;
    await postJSON('/payments/complete', { paymentId, txid });
    await postJSON(`/api/events/${id}/topup`, { uid: auth.user.uid, paymentId, txid, amount });
    $('#topup-log').textContent += `\n[topup recorded] ${amount} Pi`;
  };
  const onCancel = (paymentId) => { $('#topup-log').textContent += `\n[cancelled] ${paymentId}`; };
  const onError = (error, payment) => { $('#topup-log').textContent += `\n[error] ${error?.message || error}`; };

  try {
    await Pi.createPayment({ amount, memo, metadata }, { onReadyForServerApproval, onReadyForServerCompletion, onCancel, onError });
  } catch (e) {
    $('#topup-log').textContent += `\n[createPayment error] ${e?.message || e}`;
  }
});
