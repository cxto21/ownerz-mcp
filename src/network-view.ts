// Network-view purity (owner criterion 2026-12-22): when MAINNET is
// selected, nothing Sepolia/testnet-related is visible anywhere; when
// Sepolia is selected, nothing mainnet-related is visible. The one
// exception is the network selector itself (the control that switches)
// and object-bound pages (sign/channel/claim) that must name the
// network of the object being signed for safety; those do not render
// the navbar selector surfaces this script filters.
//
// Server pages are static HTML containing both networks' copy, so this
// client filter runs on every navbar route: combined labels collapse
// to the selected network, opposite-network blocks hide, long prose
// drops only the opposite-network sentence, opposite explorer links
// and select options hide, and network-specific pages (trade room and
// Season 1, Sepolia-only) gate behind a generic switch notice.
export const NETWORK_VIEW_CSS = `
html[data-network-view="mainnet"] [data-net-only="sepolia"],
html[data-network-view="sepolia"] [data-net-only="mainnet"]{display:none!important}
.net-gate{max-width:640px;margin:48px auto;padding:28px;border:1px solid rgba(112,145,255,.45);border-radius:2px;background:rgba(5,8,18,.72);color:#eef3ff;text-align:center}
.net-gate h1{font-size:24px;margin:0 0 10px}
.net-gate p{color:#a9b6d9;line-height:1.6}
.net-gate button{min-height:44px;padding:11px 22px;border-radius:2px;border:1px solid rgba(112,145,255,.65);background:rgba(112,145,255,.18);color:#fff;font-weight:800;cursor:pointer}
`;

export const NETWORK_VIEW_SCRIPT = `<script>(function(){
"use strict";
var GATE_PAGES={"/trade":"sepolia","/season-1":"sepolia"};
var originals=new WeakMap(),hidden=new Map(),attrOriginals=new WeakMap(),applying=false,timer=null;
function view(){try{return localStorage.getItem("ownerz_network_view")==="mainnet"?"mainnet":"sepolia"}catch(e){return "sepolia"}}
function opposite(v){return v==="mainnet"?/\\b(sepolia|testnet)\\b/i:/\\bmainnet\\b/i}
function selectedLabel(v){return v==="mainnet"?"Mainnet":"Sepolia testnet"}
function exempt(el){return !el||!!el.closest(".net-selector,[data-net-exempt],script,style,textarea")}
function hide(el){if(!el||hidden.has(el))return;hidden.set(el,el.style.display);el.style.display="none";el.setAttribute("data-net-filtered","1")}
function restore(){
  hidden.forEach(function(display,el){el.style.display=display;el.removeAttribute("data-net-filtered")});
  hidden.clear();
  document.querySelectorAll(".net-gate").forEach(function(g){g.remove()});
  document.querySelectorAll("[data-net-gated]").forEach(function(el){el.style.display="";el.removeAttribute("data-net-gated")});
}
function scrubSentences(text,opp){
  var parts=text.match(/[^.;\\n]+[.;]?\\s*/g)||[text];
  var kept=parts.filter(function(s){return !opp.test(s)});
  return kept.join("").replace(/\\s{2,}/g," ").trim();
}
function blockFor(el){
  var block=el.closest("p,li,td,th,small,a,button,label,option,summary,h1,h2,h3,h4,.badge,.tag,.eyebrow,.side-row,.wallet-sub,.net-tab,.tab,.chips span,dt,dd");
  return block||el;
}
function apply(){
  if(applying||!document.body)return;
  applying=true;
  try{
    restore();
    var v=view(),opp=opposite(v),label=selectedLabel(v);
    document.documentElement.setAttribute("data-network-view",v);
    document.body.setAttribute("data-network-view",v);
    var sideNet=document.getElementById("sideNet");
    if(sideNet)sideNet.textContent=v==="mainnet"?"MAINNET":"TESTNET";
    var sideCredits=document.getElementById("sideCredits"),pillBal=document.getElementById("creditsBal");
    if(sideCredits&&pillBal)sideCredits.textContent=pillBal.textContent;
    // Explorer deep link naming a network syncs the selector to it;
    // without a param, /agents defaults to the selected network.
    var params=new URLSearchParams(location.search);
    var path=location.pathname;if(path.length>1&&path.charAt(path.length-1)==="/")path=path.slice(0,-1);
    if(path==="/agents"){
      var wanted=params.get("network");
      if(wanted==="mainnet"||wanted==="sepolia"){
        if(wanted!==v){try{localStorage.setItem("ownerz_network_view",wanted)}catch(e){}
          if(window.__ownerzSetNetworkView)window.__ownerzSetNetworkView(wanted);
          v=wanted;opp=opposite(v);label=selectedLabel(v);
          document.documentElement.setAttribute("data-network-view",v);
          document.body.setAttribute("data-network-view",v);}
      }else if(v==="mainnet"){location.replace("/agents?network=mainnet");return}
    }
    // Network-specific pages gate entirely on the wrong view.
    var gate=GATE_PAGES[path];
    if(gate&&gate!==v){
      var main=document.querySelector("main")||document.body;
      Array.prototype.forEach.call(main.children,function(child){
        if(child.tagName==="HEADER"||child.tagName==="ASIDE"||child.tagName==="NAV"||child.tagName==="SCRIPT")return;
        child.style.display="none";child.setAttribute("data-net-gated","1");
      });
      var box=document.createElement("section");box.className="net-gate";
      box.innerHTML="<h1>Not available on this network</h1><p>This feature runs on the other network. Switch network to open it; your balances stay separate.</p>";
      var btn=document.createElement("button");btn.type="button";btn.textContent="Switch network";
      btn.addEventListener("click",function(){
        if(window.__ownerzSetNetworkView)window.__ownerzSetNetworkView(gate);
        else{try{localStorage.setItem("ownerz_network_view",gate)}catch(e){}location.reload()}
      });
      box.appendChild(btn);main.appendChild(box);
    }
    // Combined labels collapse to the selected network.
    var combined=/\\b(mainnet|sepolia)(\\s*\\+\\s*|\\s+and\\s+|\\s*\\/\\s*)(mainnet|sepolia)(\\s+testnet)?\\b/gi;
    var walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT,{
      acceptNode:function(node){
        var parent=node.parentElement;
        if(!parent||exempt(parent))return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }});
    var nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);
    nodes.forEach(function(node){
      if(!originals.has(node))originals.set(node,node.nodeValue);
      var text=originals.get(node);
      var replaced=text.replace(combined,label);
      if(replaced!==text){node.nodeValue=replaced;text=replaced}
      else if(node.nodeValue!==text)node.nodeValue=text;
      if(!opp.test(text))return;
      var parent=node.parentElement;if(!parent)return;
      var block=blockFor(parent);
      if(exempt(block))return;
      if(text.trim().length<=200&&(block.textContent||"").trim().length<=340){hide(block);return}
      var scrubbed=scrubSentences(text,opp);
      if(scrubbed&&scrubbed!==text.trim())node.nodeValue=scrubbed;
      else hide(block);
    });
    // Opposite explorer links and network-param links hide.
    document.querySelectorAll("a[href]").forEach(function(a){
      if(exempt(a))return;
      var href=a.getAttribute("href")||"";
      var bad=v==="mainnet"
        ?/sepolia\\.voyager|sepolia\\.starkscan|[?&]network=sepolia\\b/i.test(href)
        :/(^|\\/\\/)(voyager\\.online|starkscan\\.co)\\b|[?&]network=mainnet\\b/i.test(href);
      if(bad)hide(a);
    });
    // Opposite select options hide; a selected opposite option moves
    // to the first visible option so forms stay submittable.
    document.querySelectorAll("option").forEach(function(option){
      if(exempt(option))return;
      if(opp.test(option.textContent||"")||opp.test(option.value||""))hide(option);
    });
    document.querySelectorAll("select").forEach(function(select){
      var current=select.options[select.selectedIndex];
      if(current&&hidden.has(current)){
        for(var i=0;i<select.options.length;i++){
          if(!hidden.has(select.options[i])){select.selectedIndex=i;
            select.dispatchEvent(new Event("change",{bubbles:true}));break}
        }
      }
    });
    // Pricing filter follows the selector.
    var priceFilter=document.getElementById("price-filter");
    if(priceFilter&&priceFilter.value!==v){priceFilter.value=v;
      priceFilter.dispatchEvent(new Event("change",{bubbles:true}))}
    // Opposite names in placeholders/titles/aria labels clear.
    document.querySelectorAll("[placeholder],[title],[aria-label]").forEach(function(el){
      if(exempt(el))return;
      ["placeholder","title","aria-label"].forEach(function(attr){
        var value=el.getAttribute(attr);if(!value)return;
        var key=el;var store=attrOriginals.get(key);
        if(!store){store={};attrOriginals.set(key,store)}
        if(!(attr in store))store[attr]=value;
        var original=store[attr];
        el.setAttribute(attr,opp.test(original)?"":original);
      });
    });
  }finally{applying=false}
}
function schedule(){if(timer)clearTimeout(timer);timer=setTimeout(apply,40)}
window.__ownerzApplyNetworkView=apply;
window.addEventListener("ownerz:network",schedule);
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",apply);
else apply();
new MutationObserver(function(mutations){
  if(applying)return;
  for(var i=0;i<mutations.length;i++){
    if(mutations[i].target&&mutations[i].target.closest&&mutations[i].target.closest(".net-gate"))continue;
    schedule();return;
  }
}).observe(document.documentElement,{childList:true,subtree:true,characterData:true});
})();</script>`;
