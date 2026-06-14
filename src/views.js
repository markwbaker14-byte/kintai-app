export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function layout(title, body) {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<title>${esc(title)}</title>
<style>
:root{--green1:#16a86e;--green2:#0e8f5b;--slate1:#46536f;--slate2:#313b51;--ink:#1f2937;--muted:#6b7280;--line:#e6e9ef}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Yu Gothic UI','Hiragino Kaku Gothic ProN',sans-serif;background:#eef3f8;color:var(--ink);max-width:480px;margin:0 auto;padding:18px}
.app{font-size:13px;color:var(--muted);font-weight:600}
.hello{font-size:22px;font-weight:800;margin:4px 0 14px}
.card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:16px;margin-bottom:14px}
.pill{display:inline-block;padding:6px 14px;border-radius:999px;background:#eef1f6;color:#5b6473;font-weight:700;font-size:14px}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;border:0;border-radius:18px;color:#fff;font-size:26px;font-weight:800;padding:22px;margin-bottom:12px;cursor:pointer}
.btn small{display:block;font-size:12px;font-weight:600;opacity:.85;letter-spacing:2px}
.in{background:linear-gradient(180deg,var(--green1),var(--green2))}
.out{background:linear-gradient(180deg,var(--slate1),var(--slate2))}
.brk{background:linear-gradient(180deg,#d98324,#b86a12)}
.cancel{background:#6b7280;font-size:18px;padding:14px}
.btn:disabled{opacity:.5}
.toast{text-align:center;font-weight:700;color:var(--green2);min-height:22px;margin-bottom:8px}
.row{display:flex;justify-content:space-between;padding:10px 12px;border:1px solid var(--line);border-radius:12px;margin-bottom:8px;font-size:14px}
.foot{text-align:center;color:#9aa3b2;font-size:12px;margin-top:10px}
.err{background:#fff;border:1px solid var(--line);border-radius:16px;padding:24px;text-align:center;font-weight:700}
.emp{border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:12px}
.emp:last-child{margin-bottom:0}
.emp-h{font-size:15px;margin-bottom:8px}
.badge{color:var(--muted);font-weight:600;font-size:13px;margin-left:6px}
.emp .link{display:flex;gap:6px;margin-bottom:8px}
.emp .link input{flex:1;min-width:0}
.emp .edit p{margin-bottom:6px}
.emp .ctls{display:flex;gap:8px;margin-top:8px}
.emp .ctl{display:inline}
</style></head><body>${body}</body></html>`;
}

export function stateText(state) {
  if (!state || state.kind === "none") return "本日：まだ打刻がありません";
  return state.kind === "in" ? `本日：出勤中（${esc(state.since)}〜）` : `本日：退勤済み（最終 ${esc(state.at)}）`;
}

export function breakText(state) {
  return state && state.breakMin ? `本日の休憩：${state.breakMin}分（${state.breakCount}回）` : "本日の休憩：なし";
}

export function punchPage({ employee, state, recent = [] }) {
  const recentHtml = recent.length
    ? recent.map((r) => `<div class="row"><span>${esc(r.date)}</span><span>出 ${esc(r.inTime || "—")} / 退 ${esc(r.outTime || "—")}${r.status !== "OK" ? `（${esc(r.status)}）` : ""}</span></div>`).join("")
    : `<div class="row"><span>まだ記録がありません</span></div>`;

  const body = `
<div class="app">勤怠記録</div>
<div class="hello">${esc(employee.name)} さん</div>
<div class="card" style="text-align:center"><span class="pill" id="state">${stateText(state)}</span></div>
<div class="toast" id="toast"></div>
<button class="btn in" data-action="in">出勤<small>CLOCK IN</small></button>
<button class="btn out" data-action="out">退勤<small>CLOCK OUT</small></button>
<div class="card" style="text-align:center"><span class="pill" id="break">${breakText(state)}</span></div>
<button class="btn brk" data-action="break">休憩30分<small>BREAK +30m</small></button>
<button class="btn cancel" data-action="break_cancel">休憩を取り消す</button>
<div class="card"><div class="app" style="margin-bottom:8px">最近の記録</div>${recentHtml}</div>
<div class="foot">このページのリンクはあなた専用です</div>
<script>
const TOKEN=${JSON.stringify(employee.token).replace(/</g, "\\u003c")};
for(const b of document.querySelectorAll('[data-action]')){
  b.addEventListener('click', async ()=>{
    const btns=document.querySelectorAll('[data-action]'); btns.forEach(x=>x.disabled=true);
    const toast=document.getElementById('toast'); toast.textContent='記録中…';
    try{
      const res=await fetch('/api/punch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:TOKEN,action:b.dataset.action})});
      const data=await res.json();
      if(!res.ok||!data.ok){toast.textContent=data.error||'記録できませんでした。もう一度お試しください';}
      else{toast.textContent=data.label;document.getElementById('state').textContent=data.stateText;if(data.breakText){document.getElementById('break').textContent=data.breakText;}}
    }catch(e){toast.textContent='通信エラー。もう一度お試しください';}
    finally{setTimeout(()=>btns.forEach(x=>x.disabled=false),800);}
  });
}
</script>`;
  return layout("勤怠記録", body);
}

export function errorPage(message) {
  return layout("エラー", `<div class="err">${esc(message)}</div>`);
}

function commuteOptions(current) {
  const opts = [["", "なし"], ["daily", "日額"], ["monthly", "月額"]];
  return opts.map(([v, label]) =>
    `<option value="${esc(v)}"${(current ?? "") === v ? " selected" : ""}>${esc(label)}</option>`
  ).join("");
}

export function adminPage({ employees, origin, month, adminKey = "", rotated = false }) {
  const keyInput = `<input type="hidden" name="key" value="${esc(adminKey)}">`;
  const adminUrl = `${origin}/admin?key=${encodeURIComponent(adminKey)}`;

  // .emp .link flex styles are scoped to employee cards, hence inline styles here
  const banner = rotated
    ? `<div class="card">
  <div class="app" style="margin-bottom:8px">新しい管理者URLが発行されました。ブックマークを更新してください。</div>
  <div style="display:flex;gap:6px"><input readonly style="flex:1;min-width:0" value="${esc(adminUrl)}"><button class="copy" data-link="${esc(adminUrl)}">コピー</button></div>
</div>`
    : "";

  const cards = employees.map((e) => {
    const link = `${origin}/p/${e.token}`;
    const toggle = e.active
      ? `<form class="ctl" method="POST" action="/admin/employees/${e.id}/deactivate" onsubmit="return confirm('このスタッフを無効化します。よろしいですか？')">${keyInput}<button>無効化</button></form>`
      : `<form class="ctl" method="POST" action="/admin/employees/${e.id}/activate">${keyInput}<button>有効化</button></form>`;
    return `<div class="emp">
  <div class="emp-h"><strong>${esc(e.name)}</strong>${e.active ? "" : '<span class="badge">（無効）</span>'}</div>
  <div class="link"><input readonly value="${esc(link)}"><button class="copy" data-link="${esc(link)}">コピー</button></div>
  <form class="edit" method="POST" action="/admin/employees/${e.id}">
    ${keyInput}
    <p>氏名 <input name="name" value="${esc(e.name)}" required></p>
    <p>時給 <input name="hourly_wage" type="number" min="0" value="${e.hourly_wage ?? ""}"></p>
    <p>交通費 <select name="commute_type">${commuteOptions(e.commute_type)}</select>
       <input name="commute_fee" type="number" min="0" value="${e.commute_fee ?? ""}" placeholder="円"></p>
    <button>保存</button>
  </form>
  <div class="ctls">
    <form class="ctl" method="POST" action="/admin/employees/${e.id}/reissue" onsubmit="return confirm('個人リンクを再発行します。古いリンクは無効になります。よろしいですか？')">${keyInput}<button>リンク再発行</button></form>
    ${toggle}
  </div>
</div>`;
  }).join("");

  const body = `
<div class="hello">管理画面</div>
${banner}
<div class="card">
  <form method="POST" action="/admin/employees">
    ${keyInput}
    <p>氏名 <input name="name" required></p>
    <p>時給 <input name="hourly_wage" type="number" min="0"></p>
    <p>交通費 <select name="commute_type">${commuteOptions("")}</select>
       <input name="commute_fee" type="number" min="0" placeholder="円"></p>
    <button>スタッフ追加</button>
  </form>
</div>
<div class="card">${cards || "<p>スタッフがいません</p>"}</div>
<div class="card">月次CSV: <a href="/export?key=${encodeURIComponent(adminKey)}&month=${esc(month)}">${esc(month)} をダウンロード</a></div>
<div class="card">
  <form method="POST" action="/admin/reissue-admin-key" onsubmit="return confirm('管理者URLを再発行します。現在の管理者URLは使えなくなります。よろしいですか？')">
    ${keyInput}
    <button>管理者URLを再発行</button>
  </form>
</div>
<script>
for(const b of document.querySelectorAll('.copy')){b.addEventListener('click',()=>navigator.clipboard.writeText(b.dataset.link));}
</script>`;
  return layout("管理画面", body);
}
