for(const historical of [true,false])test('extended history '+historical,async()=>{
 const env=await creditFixture(),db=env.DB.raw;
 const send=async(id,type,status)=>{assert.equal((await handleStripeWebhook(await signed(disputeEvent(id,'charge.dispute.'+type,status)),webhookEnv(env),env.ctx)).status,200);await Promise.all(env.tasks.splice(0))};
 await send('evt_a','created','needs_response');await send('evt_b','closed','won');
 if(historical)db.exec("DELETE FROM dispute_closures; UPDATE revenue SET source_id=CASE WHEN amount_cents<0 THEN 'evt_a' ELSE 'evt_b' END;");
 await send('evt_c','created','needs_response');
 console.log('after late open',db.prepare('select status,dispute_open from leads').get(),db.prepare('select count(*) n,sum(amount_cents) total from revenue').get());
 await send('evt_d','closed','won');
 assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,40000);
 assert.equal(db.prepare('select sum(amount_cents) n from revenue').get().n,0);
 assert.equal(db.prepare('select count(*) n from revenue').get().n,2);
});
