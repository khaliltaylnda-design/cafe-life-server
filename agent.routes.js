'use strict';

const { TOOLS, readFile } = require('./agent-tools');

const BASE_URL = (process.env.HETZNER_BASE_URL || 'https://inference.hetzner.com/v1').replace(/\/+$/, '');
const MODEL = process.env.HETZNER_MODEL || 'zai-org/GLM-5.3';
const MAX_TOKENS = Math.min(Number(process.env.HETZNER_MAX_TOKENS || 65536), 65536);
const MAX_STEPS = 60;
const NEEDS_APPROVAL = new Set(['write_file', 'delete_file', 'shell', 'push_file']);
const token = () => process.env.HETZNER_INFERENCE_TOKEN || process.env.HETZNER_API_KEY || process.env.HETZNER_TOKEN || '';

const SYSTEM = `You are the full-permission coding agent inside the Cafe Life project (Node.js, Express, WebSocket, PostgreSQL, Stripe), on the live server.
write_file, delete_file, shell and push_file run only after the admin presses Apply. A "pending" result means NOT executed yet: never claim it was done. Propose one logical step, then stop and wait.
Read real files before editing. Write complete files. After a .js write is applied, run node --check. Push applied changes with push_file, otherwise they are lost on redeploy.
Never print secrets. Reply in Tunisian Derja (Arabic script), short and clear.`;

const toolDefs = TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
const toolByName = new Map(TOOLS.map((t) => [t.name, t]));
const current = (file) => { try { return readFile(file); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

async function callModel(messages) {
  const res = await fetch(BASE_URL + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, messages: [{ role: 'system', content: SYSTEM }, ...messages], tools: toolDefs, tool_choice: 'auto', reasoning_effort: 'max', max_tokens: MAX_TOKENS }),
    signal: AbortSignal.timeout(300000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error('hetzner_' + res.status + ': ' + text.slice(0, 500));
  const choice = JSON.parse(text).choices?.[0];
  if (!choice) throw new Error('hetzner_empty_response');
  return choice;
}

const UI = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Cafe Life Agent</title>
<script src="https://accounts.google.com/gsi/client" async defer></script>
<style>
:root{--bg:#f3f5f4;--card:#fff;--ink:#1c2422;--line:#d5ddda;--accent:#0f6b5c}
@media(prefers-color-scheme:dark){:root{--bg:#121917;--card:#1b2421;--ink:#e6eeeb;--line:#31403b;--accent:#2f9c87}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 system-ui,sans-serif;display:grid;grid-template-columns:250px 1fr;height:100dvh}
aside{border-left:1px solid var(--line);padding:12px;overflow:auto}main{display:flex;flex-direction:column;min-height:0;min-width:0}
#log{flex:1;overflow:auto;padding:16px}#log>*{max-width:820px;margin:0 auto 12px}
.msg{white-space:pre-wrap;overflow-wrap:anywhere}.user{background:var(--card);border-radius:14px;padding:10px 14px}
.change{background:var(--card);border:1px solid var(--line);border-right:4px solid var(--accent);border-radius:8px;padding:12px}
pre{direction:ltr;text-align:left;overflow:auto;max-height:320px;font-size:13px}
button{font:inherit;padding:8px 18px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink);cursor:pointer;margin-left:8px}
button.go{background:var(--accent);color:#fff;border-color:var(--accent)}button:disabled{opacity:.45}
aside button{display:block;width:100%;margin:0 0 6px;text-align:right;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
footer{border-top:1px solid var(--line);padding:12px}textarea{width:100%;height:80px;font:inherit;padding:10px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink)}
@media(max-width:700px){body{grid-template-columns:1fr;grid-template-rows:130px 1fr}aside{border:0;border-bottom:1px solid var(--line)}main{height:calc(100dvh - 130px)}}
</style></head><body>
<aside><button class="go" id="new">محادثة جديدة</button><div id="chats"></div></aside>
<main><div id="log"></div><footer><div id="status"></div><div id="gbtn"></div><textarea id="input" placeholder="اكتب طلبك هنا"></textarea><button class="go" id="send">ابعث</button></footer></main>
<script>
var jwt=localStorage.getItem('cafe_agent_token')||'',chatId=null,busy=false;
function $(id){return document.getElementById(id)}
function el(tag,text,cls){var e=document.createElement(tag);e.textContent=text||'';if(cls)e.className=cls;return e}
async function api(path,body){
  var r=await fetch(path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt},body:body?JSON.stringify(body):undefined});
  var d=await r.json().catch(function(){return {}});
  if(!r.ok)throw new Error(d.error||('http_'+r.status));return d;
}
async function work(label,fn){
  if(busy)return;busy=true;$('send').disabled=true;$('status').textContent=label;
  try{await fn();$('status').textContent=''}catch(e){$('status').textContent='خطأ: '+e.message}
  busy=false;$('send').disabled=false;
}
async function list(){
  var d=await api('/agent/chats');$('chats').textContent='';
  d.chats.forEach(function(c){var b=el('button',c.title);b.onclick=function(){work('...',function(){return open(c.id)})};$('chats').appendChild(b)});
}
async function open(id){
  var d=await api('/agent/chats/'+id);chatId=id;$('log').textContent='';
  d.messages.forEach(function(m){if((m.role==='user'||m.role==='assistant')&&m.content)$('log').appendChild(el('div',m.content,'msg '+m.role))});
  var first=true;
  d.changes.forEach(function(c){
    var box=el('div','','change');
    box.appendChild(el('strong',c.tool+' '+(c.args.file||'')+' ('+c.status+')'));
    if(c.tool==='shell')box.appendChild(el('pre',c.args.command));
    if(c.tool==='write_file'){box.appendChild(el('div','القديم'));box.appendChild(el('pre',c.before===null?'(ملف جديد)':c.before));box.appendChild(el('div','الجديد'));box.appendChild(el('pre',c.args.content))}
    if(c.result)box.appendChild(el('pre',JSON.stringify(c.result,null,1)));
    if(c.status==='pending'){
      [['Apply',true,'go'],['رفض',false,'']].forEach(function(x){
        var b=el('button',x[0],x[2]);b.disabled=!first;
        b.onclick=function(){work('جاري التنفيذ...',async function(){
          var r=await api('/agent/changes/'+c.id,{apply:x[1]});await open(id);
          if(r.done){$('status').textContent='الـ Agent يكمل...';await api('/agent/run',{chatId:id});await open(id)}
        })};box.appendChild(b)});
      first=false;
    }
    $('log').appendChild(box);
  });
  $('log').scrollTop=$('log').scrollHeight;
}
$('new').onclick=function(){if(busy)return;chatId=null;$('log').textContent=''};
$('send').onclick=function(){
  var text=$('input').value.trim();if(!text)return;
  work('الـ Agent يخدم...',async function(){
    $('log').appendChild(el('div',text,'msg user'));
    var d=await api('/agent/run',{chatId:chatId,message:text});$('input').value='';await open(d.chatId);await list();
  });
};
window.onload=async function(){
  if(jwt)list().catch(function(e){$('status').textContent='عاود سجل دخولك: '+e.message});
  var cfg=await (await fetch('/auth/config')).json();
  google.accounts.id.initialize({client_id:cfg.googleClientId,callback:async function(resp){
    var r=await fetch('/auth/google',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential:resp.credential})});
    var d=await r.json();if(!d.token){$('status').textContent='خطأ في الدخول';return}
    jwt=d.token;localStorage.setItem('cafe_agent_token',jwt);list();
  }});
  google.accounts.id.renderButton($('gbtn'),{theme:'outline'});
};
</script></body></html>`;

module.exports = function registerAgentRoutes(app, { identifyRequest, pool, log = console }) {
  const busy = new Set();
  let ready;
  const ensure = () => ready || (ready = pool.query(`
    CREATE TABLE IF NOT EXISTS agent_chats (id SERIAL PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, messages JSONB NOT NULL DEFAULT '[]', updated_at TIMESTAMPTZ DEFAULT now());
    CREATE TABLE IF NOT EXISTS agent_changes (id SERIAL PRIMARY KEY, chat_id INT NOT NULL REFERENCES agent_chats(id), call_id TEXT, tool TEXT, args JSONB, before TEXT, status TEXT DEFAULT 'pending', result JSONB);
  `).catch((e) => { ready = null; throw e; }));
  const q = async (sql, p) => (await pool.query(sql, p)).rows;
  const save = (id, messages) => q('UPDATE agent_chats SET messages=$2, updated_at=now() WHERE id=$1', [id, JSON.stringify(messages)]);
  const getChat = async (id, user) => {
    const [chat] = await q('SELECT * FROM agent_chats WHERE id=$1 AND user_id=$2', [Number(id) || 0, String(user.id)]);
    if (!chat) throw new Error('chat_not_found');
    return chat;
  };
  const pending = async (id) => (await q("SELECT 1 FROM agent_changes WHERE chat_id=$1 AND status IN ('pending','running') LIMIT 1", [id])).length > 0;

  async function runAgent(chatId, messages) {
    for (let step = 0; step < MAX_STEPS; step++) {
      const choice = await callModel(messages);
      const msg = choice.message || {};
      messages.push(msg);
      const calls = msg.tool_calls || [];
      let waiting = false;
      for (const call of calls) {
        const name = call.function?.name;
        let result;
        try {
          const args = JSON.parse(call.function.arguments || '{}');
          const tool = toolByName.get(name);
          if (!tool) throw new Error('unknown_tool');
          if (NEEDS_APPROVAL.has(name)) {
            const before = name === 'write_file' ? current(args.file) : null;
            await q('INSERT INTO agent_changes (chat_id,call_id,tool,args,before) VALUES ($1,$2,$3,$4,$5)', [chatId, call.id, name, JSON.stringify(args), before]);
            waiting = true;
            result = { pending: true };
          } else result = await tool.run(args);
        } catch (e) { result = { error: e.message }; }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 100000) });
      }
      await save(chatId, messages);
      if (waiting) return;
      if (!calls.length) {
        if (choice.finish_reason !== 'length') return;
        messages.push({ role: 'user', content: 'كمل منين وقفت.' });
      }
    }
  }

  // Auth + database check + error handling for every API route
  const route = (fn) => async (req, res) => {
    try {
      const user = await identifyRequest(req);
      if (!user) return res.status(401).json({ error: 'unauthorized' });
      if (user.role !== 'admin') return res.status(403).json({ error: 'admin_only' });
      if (!pool) return res.status(503).json({ error: 'DATABASE_URL_missing' });
      await ensure();
      res.json(await fn(req, user));
    } catch (e) {
      log.error('[AGENT]', e.message);
      res.status(500).json({ error: e.message });
    }
  };
  const locked = async (id, fn) => {
    if (busy.has(id)) throw new Error('chat_busy');
    busy.add(id);
    try { return await fn(); } finally { busy.delete(id); }
  };

  app.get('/agent/ui', (_req, res) => res.type('html').send(UI));

  app.get('/agent/chats', route(async (_req, user) => ({
    chats: await q('SELECT id,title FROM agent_chats WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 100', [String(user.id)]),
  })));

  app.get('/agent/chats/:id', route(async (req, user) => {
    const chat = await getChat(req.params.id, user);
    return { messages: chat.messages, changes: await q('SELECT * FROM agent_changes WHERE chat_id=$1 ORDER BY id', [chat.id]) };
  }));

  app.post('/agent/run', route(async (req, user) => {
    if (!token()) throw new Error('HETZNER_INFERENCE_TOKEN_missing');
    const { chatId, message } = req.body || {};
    const id = chatId ? (await getChat(chatId, user)).id
      : (await q('INSERT INTO agent_chats (user_id,title) VALUES ($1,$2) RETURNING id', [String(user.id), String(message || '').slice(0, 60)]))[0].id;
    await locked(id, async () => {
      if (await pending(id)) throw new Error('apply_or_reject_pending_changes_first');
      const { messages } = await getChat(id, user);
      if (message) messages.push({ role: 'user', content: String(message) });
      await save(id, messages);
      await runAgent(id, messages);
    });
    return { chatId: id };
  }));

  app.post('/agent/changes/:id', route(async (req, user) => {
    const [change] = await q('SELECT * FROM agent_changes WHERE id=$1', [Number(req.params.id) || 0]);
    if (!change) throw new Error('change_not_found');
    const chat = await getChat(change.chat_id, user);
    return locked(chat.id, async () => {
      const [first] = await q("SELECT id FROM agent_changes WHERE chat_id=$1 AND status='pending' ORDER BY id LIMIT 1", [chat.id]);
      if (first?.id !== change.id) throw new Error('not_the_next_pending_change');
      await q("UPDATE agent_changes SET status='running' WHERE id=$1", [change.id]);
      let status = 'rejected';
      let result = { rejected: 'The admin rejected this change.' };
      if (req.body?.apply === true) {
        try {
          if (change.tool === 'write_file' && current(change.args.file) !== change.before) throw new Error('file_changed_since_proposal');
          result = await toolByName.get(change.tool).run(change.args);
          status = result.exitCode ? 'failed' : 'applied';
        } catch (e) { status = 'failed'; result = { error: e.message }; }
      }
      await q('UPDATE agent_changes SET status=$2, result=$3 WHERE id=$1', [change.id, status, JSON.stringify(result)]);
      const reply = chat.messages.findLast((m) => m.role === 'tool' && m.tool_call_id === change.call_id);
      if (reply) reply.content = JSON.stringify(result).slice(0, 100000);
      await save(chat.id, chat.messages);
      return { done: !(await pending(chat.id)) };
    });
  }));
};
