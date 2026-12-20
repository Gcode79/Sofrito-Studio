from playwright.sync_api import sync_playwright
import sqlite3,glob
d=sqlite3.connect(glob.glob('pivot-site/localdb/v3/d1/*/a*.sqlite')[0])
print('local migrations',d.execute('select count(*) from d1_migrations').fetchone())
base='http://127.0.0.1:8799'
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium')
 print(b.version)
 pg=b.new_page(viewport={'width':375,'height':800})
 pg.set_default_timeout(4000)
 calls=[]
 def route(r):
  u=r.request.url
  if u.startswith('https://challenges.cloudflare.com/'):return r.fulfill(content_type='application/javascript',body='window.turnstile={render:(s,o)=>{o.callback("fixture");return 1},reset:()=>{}}')
  if not u.startswith(base+'/'):return r.abort()
  if u.endswith('/api/contact'):
   resp=r.fetch()
   calls.append(resp.status)
   print('API status',resp.status)
   if len(calls)==1:return r.abort()
   return r.fulfill(response=resp)
  return r.continue_()
 pg.route('**/*',route)
 print('quiz',pg.goto(base+'/quiz?test=1').status)
 pg.click('#btn-start')
 for i in range(5):
  pg.locator('.answer').first.click()
  pg.click('#btn-next')
 pg.fill('#f-name','QA')
 pg.fill('#f-email','qa@example.invalid')
 pg.press('#f-email','Enter')
 pg.wait_for_function('document.querySelector("#send-status").textContent.includes("confirm")')
 assert pg.input_value('#f-name')=='QA'
 print('first persisted',d.execute('select count(*) from leads').fetchone())
 pg.click('#btn-send')
 pg.wait_for_function('document.querySelector("#send-status").textContent.includes("recorded")')
 print('receipt',pg.inner_text('#send-status'))
 print('events',pg.evaluate("window.__sofritoEvents?.map(x=>x.name||x.event)"))
 print('D1',d.execute("select count(*),status,source,length(message)>80,(select count(*) from email_outbox) from leads").fetchone())
 assert calls==[201,200]
