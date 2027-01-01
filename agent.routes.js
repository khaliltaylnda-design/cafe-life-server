'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { TOOLS, readFile } = require('./agent-tools');

const BASE_URL = (process.env.HETZNER_BASE_URL || 'https://inference.hetzner.com/v1').replace(/\/+$/, '');
const MODEL = process.env.HETZNER_MODEL || 'zai-org/GLM-5.3';
const MAX_TOKENS = Math.min(Number(process.env.HETZNER_MAX_TOKENS || 65536), 65536);
const MAX_STEPS = 60;
const NEEDS_APPROVAL = new Set(['write_file', 'delete_file', 'shell', 'push_file']);
const token = () => process.env.HETZNER_INFERENCE_TOKEN || process.env.HETZNER_API_KEY || process.env.HETZNER_TOKEN || '';

const SYSTEM = `You are the full-permission coding agent inside the Cafe Life project (Node.js, Express, WebSocket, PostgreSQL, Stripe), on the live server.
write_file, delete_file, shell and push_file are only queued; the admin applies them all at once, in order, after you finish. Do the WHOLE task in one run: read everything needed, queue every change, then summarize and stop. Never claim queued changes were applied.
read_file shows your queued content. Syntax of .js writes is checked automatically. Use shell only for what must run at apply time, never for reading. Write complete files. Queue push_file for every file you write or delete.
Never print secrets. Reply in Tunisian Derja (Arabic script), short and clear.`;

const toolDefs = TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
const toolByName = new Map(TOOLS.map((t) => [t.name, t]));
function syntaxError(file, code) {
  if (!/\.c?js$/.test(file)) return null;
  const tmp = path.join(os.tmpdir(), crypto.randomUUID() + '.js');
  fs.writeFileSync(tmp, code);
  const r = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8', timeout: 20000 });
  fs.unlinkSync(tmp);
  return r.status === 0 ? null : r.stderr.slice(0, 1500);
}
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
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600&display=swap" rel="stylesheet">
<style>
:root{--bg:#f6f7f7;--card:#fff;--ink:#1d2321;--mute:#6d7874;--line:#e0e5e3;--accent:#0f6b5c;--mine:#e2f0ec;--side:#211b18;color-scheme:light}
@media(prefers-color-scheme:dark){:root{--bg:#141817;--card:#1d2321;--ink:#e8edeb;--mute:#93a09b;--line:#2d3633;--accent:#259a83;--mine:#1c3b34;--side:#17120f;color-scheme:dark}}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;height:100dvh;display:grid;grid-template-columns:280px minmax(0,1fr);grid-template-rows:minmax(0,1fr);background:var(--bg);color:var(--ink);font:15px/1.7 'IBM Plex Sans Arabic',system-ui,sans-serif}
button{font:inherit;cursor:pointer;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:10px;padding:8px 16px}
button.go{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}button:disabled{opacity:.5}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
aside{background:var(--side);color:#eee7e2;padding:16px 12px;overflow:auto}aside h1{font-size:18px;margin:0 8px 14px}
#new{width:100%;margin-bottom:14px}
#chats button{display:block;width:100%;text-align:right;background:none;border:0;color:inherit;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:2px}
#chats button:hover,#chats button.on{background:#ffffff1a}
main{display:flex;flex-direction:column;min-height:0}
header{display:flex;align-items:center;gap:10px;padding:10px 16px;border-bottom:1px solid var(--line);background:var(--card)}#menu{display:none}
#log{flex:1;overflow:auto;display:flex;flex-direction:column;gap:12px;padding:24px max(14px,calc(50% - 410px))}
#log>*{flex:none}#log:empty::before{content:'شنو تحب نخدمو اليوم في Cafe Life؟';margin:auto;font-size:20px;color:var(--mute);text-align:center}
.msg{white-space:pre-wrap;overflow-wrap:anywhere;max-width:85%;padding:10px 16px;border-radius:16px}
.user{align-self:flex-start;background:var(--mine);border-bottom-right-radius:4px}
.assistant{align-self:flex-end;background:var(--card);border:1px solid var(--line);border-bottom-left-radius:4px}
.change{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 14px}
summary{cursor:pointer;font-weight:600;overflow-wrap:anywhere}
pre{direction:ltr;text-align:left;overflow:auto;max-height:300px;background:var(--bg);padding:10px;border-radius:8px;font-size:12.5px}
.bar{position:sticky;bottom:0;display:flex;gap:8px;padding:10px;background:var(--card);border:1px solid var(--accent);border-radius:12px}.bar .go{flex:1}
footer{padding:8px max(14px,calc(50% - 410px)) calc(14px + env(safe-area-inset-bottom,0px))}
#status{color:var(--mute);min-height:24px;font-size:13px}#login{display:flex;gap:8px;margin-bottom:8px}
.box{display:flex;align-items:flex-end;gap:8px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:8px}
input,textarea{font:inherit;color:inherit;font-size:16px;min-width:0;flex:1}
input{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 12px}
textarea{background:none;border:0;outline:0;resize:none;height:56px;padding:4px 8px}.box:focus-within{border-color:var(--accent)}
@media(max-width:760px){body{grid-template-columns:minmax(0,1fr)}#menu{display:block}
aside{position:fixed;top:0;bottom:0;right:0;width:82%;max-width:300px;z-index:2;display:none}aside.open{display:block;box-shadow:0 0 0 100vmax #0007}}
</style></head><body>
<aside id="side"><h1>Cafe Life Agent</h1><button class="go" id="new">محادثة جديدة</button><div id="chats"></div></aside>
<main><header><button id="menu">المحادثات</button><strong id="title">محادثة جديدة</strong></header><div id="log"></div>
<footer><div id="status" role="status"></div><div id="login"><input id="tok" type="password" placeholder="AGENT_TOKEN" dir="ltr"><button class="go" id="enter">دخول</button></div>
<div class="box"><textarea id="input" placeholder="اكتب طلبك هنا" aria-label="طلبك"></textarea><button class="go" id="send">ابعث</button></div></footer></main>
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
  $('chats').ids=d.chats.map(function(c){return c.id});
  var now=d.chats.find(function(c){return c.id===chatId});if(now)$('title').textContent=now.title;
  d.chats.forEach(function(c){var b=el('button',c.title,c.id===chatId?'on':'');b.onclick=function(){$('side').classList.remove('open');work('...',function(){return open(c.id)})};$('chats').appendChild(b)});
}
async function open(id){
  var d=await api('/agent/chats/'+id);chatId=id;$('log').textContent='';
  if($('chats').ids)Array.from($('chats').children).forEach(function(b,i){b.className=$('chats').ids[i]===id?'on':''});
  var k=$('chats').ids?$('chats').ids.indexOf(id):-1;if(k>-1)$('title').textContent=$('chats').children[k].textContent;
  d.messages.forEach(function(m){if((m.role==='user'||m.role==='assistant')&&m.content)$('log').appendChild(el('div',m.content,'msg '+m.role))});
  var waiting=d.changes.filter(function(c){return c.status==='pending'});
  d.changes.forEach(function(c){
    var box=el('details','','change');
    box.appendChild(el('summary',c.tool+' '+(c.args.file||'')+' ('+c.status+')'));
    if(c.tool==='shell'){box.open=c.status==='pending';box.appendChild(el('pre',c.args.command))}
    if(c.tool==='write_file'){box.appendChild(el('div','القديم'));box.appendChild(el('pre',c.before===null?'(ملف جديد)':c.before));box.appendChild(el('div','الجديد'));box.appendChild(el('pre',c.args.content))}
    if(c.result)box.appendChild(el('pre',JSON.stringify(c.result,null,1)));
    $('log').appendChild(box);
  });
  if(waiting.length){
    var bar=el('div','','bar');
    [['Apply الكل ('+waiting.length+')',true,'go'],['رفض الكل',false,'']].forEach(function(x){
      var b=el('button',x[0],x[2]);
      b.onclick=function(){work('جاري التنفيذ...',async function(){
        var r=await api('/agent/chats/'+id+'/decide',{apply:x[1],lastId:waiting[waiting.length-1].id});await open(id);
        if(r.resume){$('status').textContent='الـ Agent يكمل...';await api('/agent/run',{chatId:id});await open(id)}
      })};bar.appendChild(b);
    });
    $('log').appendChild(bar);
  }
  $('log').scrollTop=$('log').scrollHeight;
}
$('new').onclick=function(){if(busy)return;chatId=null;$('log').textContent='';$('title').textContent='محادثة جديدة';$('side').classList.remove('open');Array.from($('chats').children).forEach(function(b){b.className=''})};
$('menu').onclick=function(){$('side').classList.toggle('open')};
$('log').onclick=function(){$('side').classList.remove('open')};
$('input').onkeydown=function(e){if(e.key==='Enter'&&!e.shiftKey&&matchMedia('(pointer:fine)').matches){e.preventDefault();$('send').click()}};
$('send').onclick=function(){
  var text=$('input').value.trim();if(!text||busy)return;
  work('الـ Agent يخدم...',async function(){
    $('log').appendChild(el('div',text,'msg user'));$('log').scrollTop=$('log').scrollHeight;
    var d=await api('/agent/run',{chatId:chatId,message:text});$('input').value='';await open(d.chatId);await list();
  });
};
function login(){
  list().then(function(){localStorage.setItem('cafe_agent_token',jwt);$('login').hidden=true;$('status').textContent=''})
  .catch(function(e){$('status').textContent='ما دخلتش: '+e.message});
}
$('enter').onclick=function(){jwt=$('tok').value.trim();login()};
if(jwt)login();
</script></body></html>`;

module.exports = function registerAgentRoutes(app, { pool, log = console }) {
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
  const pending = async (id) => (await q("SELECT 1 FROM agent_changes WHERE chat_id=$1 AND status='pending' LIMIT 1", [id])).length > 0;

  // Content of a file as it will be once the queued changes are applied (null = missing)
  async function staged(chatId, file) {
    const rows = await q("SELECT tool,args FROM agent_changes WHERE chat_id=$1 AND status='pending' AND tool IN ('write_file','delete_file') ORDER BY id DESC", [chatId]);
    const last = rows.find((c) => path.normalize(c.args.file) === path.normalize(file));
    if (!last) return current(file);
    return last.tool === 'write_file' ? String(last.args.content ?? '') : null;
  }

  async function runAgent(chatId, messages) {
    for (let step = 0; step < MAX_STEPS; step++) {
      const choice = await callModel(messages);
      const msg = choice.message || {};
      messages.push(msg);
      const calls = msg.tool_calls || [];
      for (const call of calls) {
        const name = call.function?.name;
        let result;
        try {
          const args = JSON.parse(call.function.arguments || '{}');
          const tool = toolByName.get(name);
          if (!tool) throw new Error('unknown_tool');
          if (NEEDS_APPROVAL.has(name)) {
            const bad = name === 'write_file' ? syntaxError(args.file, String(args.content ?? '')) : null;
            if (bad) throw new Error('syntax_error, not queued: ' + bad);
            const before = name === 'write_file' ? await staged(chatId, args.file) : null;
            await q('INSERT INTO agent_changes (chat_id,call_id,tool,args,before) VALUES ($1,$2,$3,$4,$5)', [chatId, call.id, name, JSON.stringify(args), before]);
            result = { queued: true };
          } else if (name === 'read_file') {
            const content = await staged(chatId, args.file);
            if (content === null) throw new Error('file_not_found');
            result = { file: args.file, content };
          } else result = await tool.run(args);
        } catch (e) { result = { error: e.message }; }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result).slice(0, 100000) });
      }
      await save(chatId, messages);
      if (!calls.length) {
        if (choice.finish_reason !== 'length') return;
        messages.push({ role: 'user', content: 'كمل منين وقفت.' });
      }
    }
  }

  // Auth + database check + error handling for every API route
  const route = (fn) => async (req, res) => {
    try {
      const secret = process.env.AGENT_TOKEN || '';
      if (secret.length < 24) return res.status(503).json({ error: 'AGENT_TOKEN_missing_or_too_short' });
      const hash = (v) => crypto.createHash('sha256').update(v).digest();
      const given = String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (!crypto.timingSafeEqual(hash(given), hash(secret))) return res.status(401).json({ error: 'wrong_token' });
      const user = { id: 'admin' };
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

  app.post('/agent/chats/:id/decide', route(async (req, user) => {
    const id = (await getChat(req.params.id, user)).id;
    return locked(id, async () => {
      const { messages } = await getChat(id, user);
      const changes = await q("SELECT * FROM agent_changes WHERE chat_id=$1 AND status='pending' ORDER BY id", [id]);
      if (!changes.length) throw new Error('nothing_pending');
      const apply = req.body?.apply === true;
      // The admin approves exactly what was on screen
      if (apply && req.body.lastId !== changes[changes.length - 1].id) throw new Error('changes_updated_reload_chat');
      let failed = null;
      for (const change of changes) {
        let status = apply ? 'applied' : 'rejected';
        let result = { status: 'rejected by admin' };
        if (apply && failed) { status = 'skipped'; result = { status: 'skipped after earlier failure' }; }
        else if (apply) {
          try {
            if (change.tool === 'write_file' && current(change.args.file) !== change.before) throw new Error('file_changed_since_proposal');
            result = await toolByName.get(change.tool).run(change.args);
            if (result.exitCode) status = 'failed';
          } catch (e) { status = 'failed'; result = { error: e.message }; }
          if (status === 'failed') failed = change.tool;
        }
        await q('UPDATE agent_changes SET status=$2, result=$3 WHERE id=$1', [change.id, status, JSON.stringify(result)]);
        const reply = messages.findLast((m) => m.role === 'tool' && m.tool_call_id === change.call_id);
        if (reply) reply.content = JSON.stringify(result).slice(0, 100000);
      }
      messages.push({ role: 'user', content: !apply ? 'رفضت التغييرات الكل.' : failed ? 'فشل تنفيذ ' + failed + '، صلّح المشكلة.' : 'تنفذت التغييرات الكل.' });
      await save(id, messages);
      return { resume: apply && (Boolean(failed) || changes.some((c) => c.tool === 'shell')) };
    });
  }));
};
