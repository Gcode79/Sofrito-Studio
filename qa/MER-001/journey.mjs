
test('MER-008 local inquiry, session, final invoice, replay and refund reconcile', async t => {
  mockSiteverify(t);
  const env = environment();
  const db = env.DB.raw;
  const flush = async () => { while (env.tasks.length) await Promise.all(env.tasks.splice(0)); };
  const created = Math.floor(Date.now()/1000);
  const send = async event => {
    const res = await handleStripeWebhook(await signed(event), webhookEnv(env), env.ctx);
    assert.equal(res.status, 200);
    await flush();
  };
  assert.equal((await postContact(env, quizRequest)).status, 201);
  await flush();
  const buyer = db.prepare('SELECT id FROM leads').get().id;
  // Simulate the approved operator linkage. No provider or real money.
  db.prepare("UPDATE leads SET stripe_session_id='cs_journey' WHERE id=?").run(buyer);
  const session = { id:'evt_session', created, type:'checkout.session.completed', livemode:true,
    data:{object:{id:'cs_journey',payment_intent:'pi_credit',payment_status:'paid',
      amount_total:40000,currency:'usd',metadata:{lead_id:buyer}}}};
  await send(session);
  await send(session);
  assert.equal((await resolveSessionCreditCents(env,buyer,true)).cents,40000);
  db.prepare("INSERT INTO projects(id,name,package_name,price_cents,status,lead_id) VALUES('proj','Proj','sprint',99700,'active',?)").run(buyer);
  assert.equal((await triggerFinal(env)).status,201);
  assert.equal(finalInvoiceCents(env),59700);
  const invoice = db.prepare('SELECT id FROM invoices').get();
  const paid = {id:'evt_final',created,type:'invoice.paid',livemode:true,
    data:{object:{id:'in_journey',amount_paid:59700,currency:'usd',metadata:{invoice_id:invoice.id}}}};
  await send(paid);
  await send(paid);
  assert.equal(db.prepare('SELECT status FROM invoices').get().status,'paid');
  const totals = () => ({...db.prepare('SELECT SUM(transaction_count) n, SUM(dollars) net, SUM(gross_dollars) gross, SUM(contra_dollars) contra FROM v_monthly_revenue').get()});
  assert.deepEqual(totals(),{n:2,net:997,gross:997,contra:0});
  const refund = refundEvent('evt_return',10000,'re_return',10000);
  await send(refund);
  await send(refund);
  assert.deepEqual(totals(),{n:3,net:897,gross:997,contra:-100});
  assert.equal((await resolveSessionCreditCents(env,buyer,true)).cents,30000);
});
