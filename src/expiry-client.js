// Expiry Center client. Served from KV as /assets/expiry.js so the
// Worker bundle stays under the deploy payload limit.
(function(){
var list=document.getElementById('expiryList'),status=document.getElementById('expiryStatus');
var banner=document.getElementById('expiryBanner'),bulkStatus=document.getElementById('bulkStatus');
var offset=0,limit=50,total=0,items=[];
var params=new URLSearchParams(location.search);
var preselect=params.get('item')||'',preselectDays=params.get('days')||'';
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function fmtSize(n){if(!n)return'';if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KiB';return (n/1048576).toFixed(2)+' MiB'}
function rel(sec){var a=Math.abs(sec);var v=a<3600?Math.max(1,Math.round(a/60))+' min':a<86400?Math.round(a/3600)+' h':Math.round(a/86400)+' d';return sec<0?v+' ago':'in '+v}
function localTime(ts){return new Date(ts*1000).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}
async function api(path,opts){
  var res=await fetch(path,Object.assign({credentials:'same-origin',cache:'no-store',
    headers:{'content-type':'application/json','x-ownerz-csrf':'1'}},opts||{}));
  var data=await res.json().catch(function(){return{}});
  if(!res.ok)throw new Error(data.detail||data.code||('Request failed '+res.status));
  return data;
}
function filters(){
  var q=new URLSearchParams();
  q.set('window',document.getElementById('fWindow').value);
  var type=document.getElementById('fType').value;if(type)q.set('type',type);
  var st=document.getElementById('fStatus').value;
  if(st==='extendable'){q.set('extendable_only','true')}
  else if(st)q.set('status',st);
  if(document.getElementById('fExtendable').checked)q.set('extendable_only','true');
  var search=document.getElementById('fSearch').value.trim();if(search)q.set('search',search);
  q.set('sort',document.getElementById('fSort').value);
  q.set('limit',String(limit));q.set('offset',String(offset));
  return q;
}
function selected(){
  return Array.prototype.map.call(document.querySelectorAll('.expiry-select:checked'),function(box){
    var card=box.closest('.expiry-item');
    var days=Number(card.querySelector('.extend-days').value);
    return {item_type:box.dataset.type,item_id:box.dataset.id,days:days};
  });
}
function syncBulk(){
  var n=selected().length;
  document.getElementById('bulkQuote').disabled=!n;
  document.getElementById('bulkExtend').disabled=!n;
  bulkStatus.textContent=n?n+' selected':'';
}
function render(data){
  items=data.items||[];total=data.total_filtered||0;
  var c=data.counts||{};
  var soon=(c.within_7d||0)+(c.grace||0)+(c.expired||0);
  banner.hidden=!soon;
  banner.textContent=soon?soon+' item(s) expired, in grace, or expiring within 7 days.':'';
  status.textContent=total+' item(s) match. '+c.extendable+' extendable, '+c.action_required+' action required.';
  var typeSel=document.getElementById('fType');
  if(typeSel.options.length===1){
    var seen={};
    items.forEach(function(it){seen[it.type]=1});
    Object.keys(seen).sort().forEach(function(t){
      var o=document.createElement('option');o.value=t;o.textContent=t.replaceAll('_',' ');typeSel.appendChild(o);
    });
  }
  if(!items.length){list.innerHTML='<p class="small">Nothing matches these filters.</p>'}
  else list.innerHTML=items.map(function(it){
    var cls=it.urgency==='expired'?'bad':(it.urgency==='grace'||it.urgency==='critical_24h')?'urgent':'';
    var quotes=(it.quote_options||[]).map(function(q){
      return '+'+q.days+'d: '+q.credits+' credits (~$'+q.usd_reference.toFixed(2)+') to '+localTime(q.new_expires_at);
    }).join(' · ');
    var checked=preselect===it.item_key?' checked':'';
    var extend='';
    if(it.extendable){
      var opts=it.extend_options_days.map(function(d){
        return '<option value="'+d+'"'+(String(d)===preselectDays?' selected':'')+'>+'+d+' days</option>';
      }).join('');
      extend='<label class="check"><input type="checkbox" class="expiry-select" data-type="'+esc(it.type)+'" data-id="'+esc(it.id)+'"'+checked+'> Select</label>'
        +'<label>Extend by<select class="extend-days">'+opts+'</select></label>'
        +'<button type="button" class="extend-one" data-type="'+esc(it.type)+'" data-id="'+esc(it.id)+'">Quote & extend</button>';
    }
    return '<article class="expiry-item"><div class="expiry-meta">'
      +'<span class="'+cls+'">'+esc(it.urgency.replaceAll('_',' '))+'</span>'
      +'<span>'+esc(it.type.replaceAll('_',' '))+'</span><span>'+esc(it.status)+'</span>'
      +'<span>'+esc(it.classification.replaceAll('_',' '))+'</span>'
      +(it.size_bytes?'<span>'+esc(fmtSize(it.size_bytes))+'</span>':'')
      +'</div><h3>'+esc(it.title)+'</h3>'
      +'<p><strong>'+esc(rel(it.seconds_remaining))+'</strong> · '+esc(localTime(it.expires_at))+' local time</p>'
      +'<p class="small">'+esc(it.consequence)+'</p>'
      +(quotes?'<p class="small">'+esc(quotes)+'</p>':'')
      +'<div class="expiry-actions">'+extend
      +'<a class="button secondary" href="'+esc(it.action_path)+'">'+esc(it.action_label)+'</a>'
      +'<span class="small item-status" role="status"></span></div></article>';
  }).join('');
  document.getElementById('pageInfo').textContent=total?('Showing '+(offset+1)+'–'+Math.min(offset+items.length,total)+' of '+total):'';
  document.getElementById('prevPage').disabled=offset<=0;
  document.getElementById('nextPage').disabled=!data.has_more;
  list.querySelectorAll('.expiry-select').forEach(function(box){box.addEventListener('change',syncBulk)});
  list.querySelectorAll('.extend-one').forEach(function(btn){
    btn.addEventListener('click',async function(){
      var card=btn.closest('.expiry-item'),out=card.querySelector('.item-status');
      var days=Number(card.querySelector('.extend-days').value);
      btn.disabled=true;out.textContent='Quoting...';
      try{
        var quote=await api('/api/expiring/quote',{method:'POST',body:JSON.stringify({
          item_type:btn.dataset.type,item_id:btn.dataset.id,days:days})});
        if(!quote.extendable){out.textContent=quote.note;return}
        var msg='Extend +'+days+' days for exactly '+quote.credits+' credits (~$'+quote.usd_reference.toFixed(2)+') to '+localTime(quote.new_expires_at)+'?';
        if(!confirm(msg)){out.textContent='Cancelled. No charge.';return}
        var result=await api('/api/expiring/extend',{method:'POST',body:JSON.stringify({
          item_type:btn.dataset.type,item_id:btn.dataset.id,days:days,
          idempotency_key:'web-'+Date.now()+'-'+Math.random().toString(36).slice(2)})});
        out.textContent=result.extended?('Extended to '+localTime(result.new_expires_at)+'. Charged '+result.credits_charged+' credits.'):(result.note||result.status);
        if(result.extended)setTimeout(load,600);
      }catch(e){out.textContent=e.message}
      finally{btn.disabled=false}
    });
  });
  syncBulk();
}
async function load(){
  status.textContent='Loading deadlines...';
  try{render(await api('/api/expiring?'+filters().toString()))}
  catch(e){
    status.textContent=e.message+' Connect your wallet, then reload.';
    list.innerHTML='';
  }
}
document.getElementById('fApply').addEventListener('click',function(){offset=0;load()});
document.getElementById('prevPage').addEventListener('click',function(){offset=Math.max(0,offset-limit);load()});
document.getElementById('nextPage').addEventListener('click',function(){offset+=limit;load()});
document.getElementById('bulkQuote').addEventListener('click',async function(){
  try{
    var q=await api('/api/expiring/bulk-quote',{method:'POST',body:JSON.stringify({items:selected()})});
    bulkStatus.textContent='Total '+q.total_credits+' credits (~$'+q.usd_reference.toFixed(2)+'). '+q.note;
  }catch(e){bulkStatus.textContent=e.message}
});
document.getElementById('bulkExtend').addEventListener('click',async function(){
  var chosen=selected();if(!chosen.length)return;
  try{
    var q=await api('/api/expiring/bulk-quote',{method:'POST',body:JSON.stringify({items:chosen})});
    if(!confirm('Extend '+chosen.length+' item(s) sequentially for quoted total '+q.total_credits+' credits (~$'+q.usd_reference.toFixed(2)+')? Each item is requoted before its charge; partial results are reported.'))return;
    var result=await api('/api/expiring/bulk-extend',{method:'POST',body:JSON.stringify({
      items:chosen,confirm:true,
      idempotency_key:'web-bulk-'+Date.now()+'-'+Math.random().toString(36).slice(2)})});
    bulkStatus.textContent=result.succeeded+' extended, '+result.failed+' failed. Charged '+result.total_credits_charged+' credits.';
    setTimeout(load,600);
  }catch(e){bulkStatus.textContent=e.message}
});
window.addEventListener('ownerz:network',function(){offset=0;load()});
if(preselect){document.getElementById('fWindow').value='all'}
load();
})();
