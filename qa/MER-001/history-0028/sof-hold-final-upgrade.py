import sqlite3,pathlib
db=sqlite3.connect(':memory:')
files=sorted(pathlib.Path('migrations').glob('*.sql'))
assert files[-1].name.startswith('0028')
for f in files[:-1]: db.executescript(f.read_text())
for i,p,flag in [('mix','pi_m',1),('status','pi_s',0),('missing',None,0)]:
 db.execute("insert into leads(id,created_at,name,email,status,stripe_payment_intent_id,dispute_open) values (?,'2020','QA',?,'disputed',?,?)",(i,i+'@example.test',p,flag))
db.execute("insert into payment_disputes(payment_intent_id,dispute_id,status) values ('pi_m','dp_b','open')")
for _ in range(2): db.executescript(files[-1].read_text())
db.execute("insert into dispute_closures values ('pi_m','dp_b','won',10000)")
assert db.execute("select count(*) from leads where dispute_open=1").fetchone()==(3,)
assert db.execute("select count(*) from payment_disputes where dispute_id='local:unresolved' and status='open'").fetchone()==(2,)
print('Integrated migration pass. Three flagged leads, two distinct sentinels after repeat migration and separate win.')
