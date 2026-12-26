"""Embeddable Shadow DOM widget (/widget.js), hover showcase drawer, TTL-cached feed API, beacon impressions, and HMAC redirects."""

from __future__ import annotations

import hashlib
import random
from typing import Any

from flask import Blueprint, Response, current_app, jsonify, redirect, request

from sounder.analytics import extract_country_code, record_click, record_impression
from sounder.cache import WIDGET_CATALOG_KEY, app_cache
from sounder.models import Startup, StartupOffering, WIDGET_STYLES, WIDGET_THEMES, WidgetKey, db, utcnow
from sounder.ranking import select_widget_startups
from sounder.security import (
    append_utm_params,
    csrf,
    external_base_url,
    is_domain_allowed,
    limiter,
    normalize_domain,
    parse_csv_tokens,
    sign_click_token,
    validate_http_url,
    verify_click_token,
)

widget_bp = Blueprint("widget_api", __name__)

# Pure vanilla JS Shadow DOM embeddable widget with hover/tap Showcase Drawer,
# 24h cookie-free localStorage dismissal, hide-path patterns, delay/scroll triggers,
# brand accent colors, prev/next controls, host announcement interleaving, and compact mobile mode.
# Strictly uses createElement / createElementNS / textContent (never innerHTML with untrusted strings).
_WIDGET_JS_SOURCE = r"""(function(){
"use strict";
if(window.__sounderLoaded){return;}
window.__sounderLoaded=true;

function findScript(){
  if(document.currentScript){return document.currentScript;}
  var list=document.querySelectorAll('script[src*="/widget.js"]');
  return list.length?list[list.length-1]:null;
}

var scriptEl=findScript();
if(!scriptEl){return;}
var scriptUrl;
try{scriptUrl=new URL(scriptEl.src,window.location.href);}catch(e){return;}
var apiOrigin=scriptUrl.origin;
var publicKey=scriptEl.getAttribute("data-key")||scriptUrl.searchParams.get("key")||"";
if(!publicKey){return;}

var overrideStyle=scriptEl.getAttribute("data-style")||"";
var overrideTheme=scriptEl.getAttribute("data-theme")||"";
var dismissKey="sounder:dismissed_until:"+publicKey;

try{
  if(window.localStorage){
    var until=parseInt(window.localStorage.getItem(dismissKey)||"0",10);
    if(until&&until>Date.now()){return;}
  }
}catch(e){}

function matchPathPattern(pathname,pattern){
  var p=(pattern||"").trim();
  if(!p){return false;}
  var escaped=p.replace(/[.+?^${}()|[\]\\]/g,"\\$&").replace(/\*/g,".*");
  try{return new RegExp("^"+escaped+"$","i").test(pathname);}catch(e){return pathname===p;}
}

function isHiddenPath(patterns){
  if(!patterns||!patterns.length){return false;}
  var pathname=window.location.pathname||"/";
  for(var i=0;i<patterns.length;i++){
    if(matchPathPattern(pathname,patterns[i])){return true;}
  }
  return false;
}

function parseRgb(str){
  if(!str||str==="transparent"){return null;}
  var m=str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
  if(!m){return null;}
  if(m[4]!==undefined&&parseFloat(m[4])<0.15){return null;}
  return [parseInt(m[1],10),parseInt(m[2],10),parseInt(m[3],10)];
}

function detectTheme(requested){
  if(requested==="light"||requested==="dark"){return requested;}
  var rgb=null;
  try{
    if(document.body){rgb=parseRgb(window.getComputedStyle(document.body).backgroundColor);}
    if(!rgb&&document.documentElement){rgb=parseRgb(window.getComputedStyle(document.documentElement).backgroundColor);}
  }catch(e){}
  if(rgb){
    var lum=(0.299*rgb[0]+0.587*rgb[1]+0.114*rgb[2])/255;
    return lum<0.5?"dark":"light";
  }
  try{
    if(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches){return "dark";}
  }catch(e){}
  return "light";
}

function makeBoarSvg(){
  var ns="http://www.w3.org/2000/svg";
  var svg=document.createElementNS(ns,"svg");
  svg.setAttribute("viewBox","0 0 32 32");
  svg.setAttribute("width","18");
  svg.setAttribute("height","18");
  svg.setAttribute("aria-hidden","true");
  function el(tag,attrs){
    var n=document.createElementNS(ns,tag);
    for(var k in attrs){n.setAttribute(k,attrs[k]);}
    svg.appendChild(n);
  }
  el("ellipse",{cx:"8",cy:"9",rx:"4.2",ry:"4.8",fill:"#6E472B",stroke:"#231F1D","stroke-width":"1.6"});
  el("ellipse",{cx:"24",cy:"9",rx:"4.2",ry:"4.8",fill:"#6E472B",stroke:"#231F1D","stroke-width":"1.6"});
  el("circle",{cx:"16",cy:"17",r:"11",fill:"#7C4F2E",stroke:"#231F1D","stroke-width":"1.8"});
  el("path",{d:"M8.5 22.5 C6 20.5 6.4 17 8.8 18.2 C9.6 19.6 9.8 21.2 10.6 22.2 Z",fill:"#FAF3E3",stroke:"#231F1D","stroke-width":"1.4"});
  el("path",{d:"M23.5 22.5 C26 20.5 25.6 17 23.2 18.2 C22.4 19.6 22.2 21.2 21.4 22.2 Z",fill:"#FAF3E3",stroke:"#231F1D","stroke-width":"1.4"});
  el("ellipse",{cx:"16",cy:"20.2",rx:"6.2",ry:"4.4",fill:"#C89268",stroke:"#231F1D","stroke-width":"1.5"});
  el("circle",{cx:"13.8",cy:"20.2",r:"1.1",fill:"#231F1D"});
  el("circle",{cx:"18.2",cy:"20.2",r:"1.1",fill:"#231F1D"});
  el("circle",{cx:"12",cy:"14",r:"1.4",fill:"#231F1D"});
  el("circle",{cx:"20",cy:"14",r:"1.4",fill:"#231F1D"});
  return svg;
}

var trackedDest={};
function sendImpression(item){
  if(!item||item.is_announcement||!item.id||trackedDest[item.id]){return;}
  if(document.visibilityState&&document.visibilityState!=="visible"){return;}
  trackedDest[item.id]=true;
  var payload=JSON.stringify({
    key:publicKey,
    dest_id:item.id,
    variant:item.variant||"A",
    host:window.location.hostname||"",
    path:(window.location.pathname||"/").slice(0,160),
    ref:(document.referrer||"").slice(0,200)
  });
  var url=apiOrigin+"/api/track/impression";
  try{
    if(navigator.sendBeacon){
      navigator.sendBeacon(url,payload);
      return;
    }
  }catch(e){}
  try{
    fetch(url,{method:"POST",body:payload,keepalive:true,mode:"cors",headers:{"Content-Type":"text/plain;charset=UTF-8"}}).catch(function(){});
  }catch(e){}
}

function buildStyles(theme,styleMode,accentColor){
  var isDark=theme==="dark";
  var bg=isDark?"#1E1A17":"#FAF6F0";
  var fg=isDark?"#F5EFE6":"#231F1D";
  var muted=isDark?"#C2B5A7":"#65574C";
  var border=isDark?"#3B322B":"#E7DDD0";
  var cardBg=isDark?"#26201C":"#FFFFFF";
  var softBg=isDark?"#2F2722":"#F6EFE4";
  var badgeBg=isDark?"rgba(217,119,6,0.22)":"#FEF3C7";
  var badgeFg=isDark?"#FBBF24":"#B45309";
  var perkBg=isDark?"rgba(46,111,64,0.28)":"#E6F4EA";
  var perkFg=isDark?"#86EFAC":"#1E5631";
  var ctaBg=(accentColor&&/^#[0-9A-Fa-f]{6}$/.test(accentColor))?accentColor:(isDark?"#D97706":"#5C3A21");
  var hoverBg=isDark?"#322A24":"#F3E7D3";
  var isBottom=styleMode==="bottom-bar";
  return [
    ":host{all:initial;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:"+fg+";}",
    "*{box-sizing:border-box;}",
    ".snd-shell{position:fixed;left:0;right:0;"+(isBottom?"bottom:0;":"top:0;")+"z-index:2147483000;}",
    ".snd-bar{height:38px;background:"+bg+";color:"+fg+";"+(isBottom?"border-top:1px solid "+border+";":"border-bottom:1px solid "+border+";")+"display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 12px;box-shadow:0 2px 12px rgba(35,31,29,0.09);font-size:13px;line-height:1.2;}",
    ".snd-left,.snd-center,.snd-right{display:flex;align-items:center;gap:7px;min-width:0;}",
    ".snd-center{flex:1;justify-content:center;overflow:hidden;}",
    ".snd-brand{display:inline-flex;align-items:center;gap:5px;text-decoration:none;color:"+muted+";font-weight:700;font-size:12px;white-space:nowrap;}",
    ".snd-brand:hover{color:"+fg+";}",
    ".snd-mono{width:22px;height:22px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;color:#FFF;font-size:10px;font-weight:700;flex-shrink:0;overflow:hidden;}",
    ".snd-mono-lg{width:38px;height:38px;border-radius:10px;font-size:14px;}",
    ".snd-link{display:inline-flex;align-items:center;gap:7px;text-decoration:none;color:"+fg+";min-width:0;max-width:100%;}",
    ".snd-name{font-weight:700;white-space:nowrap;}",
    ".snd-tag{color:"+muted+";white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:340px;}",
    ".snd-badge{background:"+badgeBg+";color:"+badgeFg+";border:1px solid rgba(217,119,6,0.35);font-size:10px;font-weight:700;padding:2px 6px;border-radius:999px;text-transform:uppercase;letter-spacing:0.03em;white-space:nowrap;}",
    ".snd-perk{background:"+perkBg+";color:"+perkFg+";border:1px solid rgba(46,111,64,0.28);font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;white-space:nowrap;}",
    ".snd-ann{background:"+softBg+";color:"+fg+";border:1px solid "+border+";font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;text-transform:uppercase;white-space:nowrap;}",
    ".snd-cta{background:"+ctaBg+";color:#FFFFFF;text-decoration:none;font-size:11px;font-weight:700;padding:4px 10px;border-radius:999px;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;}",
    ".snd-cta:hover{opacity:0.92;}",
    ".snd-explore{background:"+softBg+";color:"+fg+";border:1px solid "+border+";font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;}",
    ".snd-explore:hover{background:"+hoverBg+";}",
    ".snd-host-ad{font-size:11px;font-weight:600;color:"+muted+";text-decoration:none;padding:2px 7px;border-radius:999px;border:1px dashed "+border+";white-space:nowrap;}",
    ".snd-host-ad:hover{color:"+fg+";background:"+hoverBg+";}",
    ".snd-btn{background:transparent;border:none;color:"+muted+";cursor:pointer;width:24px;height:24px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;font-size:14px;padding:0;flex-shrink:0;}",
    ".snd-btn:hover{background:"+hoverBg+";color:"+fg+";}",
    ".snd-drawer{position:fixed;left:50%;transform:translateX(-50%);"+(isBottom?"bottom:44px;":"top:44px;")+"width:640px;max-width:calc(100vw - 20px);max-height:calc(100vh - 68px);overflow-y:auto;background:"+cardBg+";color:"+fg+";border:1px solid "+border+";border-radius:16px;box-shadow:0 18px 42px rgba(24,18,14,0.22);display:none;z-index:2147483001;font-size:13px;}",
    ".snd-drawer.is-open{display:block;}",
    ".snd-drawer-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:14px 16px;background:"+bg+";border-bottom:1px solid "+border+";}",
    ".snd-drawer-id{display:flex;align-items:flex-start;gap:10px;min-width:0;}",
    ".snd-drawer-title{font-size:15px;font-weight:800;margin:0;display:flex;align-items:center;gap:6px;flex-wrap:wrap;}",
    ".snd-drawer-sub{color:"+muted+";font-size:12.5px;margin-top:4px;line-height:1.4;}",
    ".snd-drawer-body{padding:14px 16px;display:grid;gap:14px;}",
    ".snd-sec-label{font-size:10.5px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;color:"+muted+";margin-bottom:7px;}",
    ".snd-offers{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}",
    ".snd-offer{display:flex;flex-direction:column;justify-content:space-between;gap:4px;padding:10px 11px;border-radius:11px;background:"+softBg+";border:1px solid "+border+";text-decoration:none;color:"+fg+";transition:border-color 0.14s ease,transform 0.14s ease;}",
    ".snd-offer:hover{border-color:"+ctaBg+";transform:translateY(-1px);}",
    ".snd-offer-top{display:flex;align-items:center;justify-content:space-between;gap:6px;}",
    ".snd-offer-kind{font-size:9.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;color:"+muted+";}",
    ".snd-offer-price{font-size:11px;font-weight:800;color:"+badgeFg+";}",
    ".snd-offer-title{font-weight:700;font-size:13px;}",
    ".snd-offer-desc{font-size:11.5px;color:"+muted+";line-height:1.35;}",
    ".snd-sponsor{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 13px;border-radius:12px;background:"+badgeBg+";border:1px solid rgba(217,119,6,0.42);text-decoration:none;color:"+fg+";}",
    ".snd-sponsor-open{background:"+softBg+";border:1.5px dashed "+border+";}",
    ".snd-sponsor-lbl{font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.05em;color:"+badgeFg+";margin-bottom:2px;}",
    ".snd-sponsor-title{font-weight:800;font-size:13px;}",
    ".snd-sponsor-desc{font-size:12px;color:"+muted+";margin-top:2px;}",
    ".snd-drawer-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 16px;background:"+bg+";border-top:1px solid "+border+";font-size:11.5px;color:"+muted+";}",
    ".snd-drawer-foot a{color:"+muted+";text-decoration:none;font-weight:700;}",
    ".snd-drawer-foot a:hover{color:"+fg+";}",
    ".snd-card{position:fixed;bottom:16px;right:16px;width:330px;max-width:calc(100vw - 24px);background:"+cardBg+";color:"+fg+";border:1px solid "+border+";border-radius:14px;box-shadow:0 12px 30px rgba(35,31,29,0.16);z-index:2147483000;overflow:hidden;font-size:13px;}",
    ".snd-card-head{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;background:"+bg+";border-bottom:1px solid "+border+";}",
    ".snd-card-title{display:inline-flex;align-items:center;gap:6px;font-weight:700;font-size:12px;color:"+fg+";text-decoration:none;}",
    ".snd-card-list{display:flex;flex-direction:column;padding:6px;}",
    ".snd-card-item{display:flex;align-items:flex-start;gap:9px;padding:8px;border-radius:10px;text-decoration:none;color:"+fg+";transition:background 0.15s ease;}",
    ".snd-card-item:hover{background:"+hoverBg+";}",
    ".snd-card-body{min-width:0;flex:1;}",
    ".snd-card-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:2px;}",
    ".snd-card-tag{color:"+muted+";font-size:12px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}",
    ".snd-card-foot{display:flex;align-items:center;justify-content:space-between;padding:7px 12px;border-top:1px solid "+border+";background:"+bg+";font-size:11px;color:"+muted+";}",
    ".snd-card-foot a{color:"+muted+";text-decoration:none;font-weight:600;}",
    ".snd-card-foot a:hover{color:"+fg+";}",
    "@media(max-width:640px){.snd-bar{height:42px;padding:0 8px;gap:5px;}.snd-tag,.snd-brand span,.snd-host-ad,.snd-bar .snd-badge,.snd-bar .snd-perk{display:none;}.snd-center{justify-content:flex-start;}.snd-offers{grid-template-columns:1fr;}.snd-drawer{width:calc(100vw - 16px);}.snd-drawer-head{flex-direction:column;}.snd-sponsor{flex-direction:column;align-items:flex-start;}.snd-btn{width:26px;height:26px;}}"
  ].join("");
}

function mountWidget(feed){
  var items=(feed.items||[]).slice();
  if(feed.host_announcement&&feed.host_announcement.text){
    var ann={
      is_announcement:true,
      name:"Announcement",
      tagline:feed.host_announcement.text,
      cta_label:feed.host_announcement.cta||"Read more",
      click_url:feed.host_announcement.url||window.location.href,
      monogram:"\u2605",
      monogram_bg:feed.accent_color||"#D97706"
    };
    if(items.length>=2){items.splice(2,0,ann);}else{items.push(ann);}
  }
  if(!items.length){return;}

  var styleMode=overrideStyle||feed.style||"top-bar";
  var theme=detectTheme(overrideTheme||feed.theme||"auto");
  var hostEl=document.createElement("div");
  hostEl.id="sounder-widget-root";
  var shadow=hostEl.attachShadow({mode:"open"});

  var styleEl=document.createElement("style");
  styleEl.textContent=buildStyles(theme,styleMode,feed.accent_color||"");
  shadow.appendChild(styleEl);

  var prevMarginTop=null;
  var appliedTopOffset=false;
  var barHeightPx=window.innerWidth<=640?42:38;

  function applyTopOffset(){
    if(styleMode==="top-bar"&&document.documentElement){
      prevMarginTop=document.documentElement.style.marginTop;
      document.documentElement.style.marginTop=barHeightPx+"px";
      appliedTopOffset=true;
    }
  }
  function cleanup(){
    if(appliedTopOffset&&document.documentElement){
      document.documentElement.style.marginTop=prevMarginTop||"";
    }
    if(hostEl.parentNode){hostEl.parentNode.removeChild(hostEl);}
    try{
      if(window.localStorage){
        window.localStorage.setItem(dismissKey,String(Date.now()+86400000));
      }
    }catch(e){}
  }

  if(styleMode==="card"){
    var card=document.createElement("aside");
    card.className="snd-card";
    card.setAttribute("aria-label","Sounder Startup Showcase");

    var head=document.createElement("div");
    head.className="snd-card-head";
    var titleLink=document.createElement("a");
    titleLink.className="snd-card-title";
    titleLink.href=apiOrigin+"/directory";
    titleLink.target="_blank";
    titleLink.rel="noopener noreferrer";
    titleLink.appendChild(makeBoarSvg());
    var titleSpan=document.createElement("span");
    titleSpan.textContent="Discover indie startups";
    titleLink.appendChild(titleSpan);
    head.appendChild(titleLink);

    var closeBtn=document.createElement("button");
    closeBtn.type="button";
    closeBtn.className="snd-btn";
    closeBtn.setAttribute("aria-label","Dismiss Sounder widget");
    closeBtn.textContent="\u00d7";
    closeBtn.addEventListener("click",cleanup);
    head.appendChild(closeBtn);
    card.appendChild(head);

    var list=document.createElement("div");
    list.className="snd-card-list";
    items.slice(0,3).forEach(function(item){
      var rowLink=document.createElement("a");
      rowLink.className="snd-card-item";
      rowLink.href=item.click_url;
      rowLink.target="_blank";
      rowLink.rel="noopener noreferrer";

      var mono=document.createElement("span");
      mono.className="snd-mono";
      mono.style.backgroundColor=item.monogram_bg||"#5C3A21";
      mono.textContent=item.monogram||"SB";
      rowLink.appendChild(mono);

      var body=document.createElement("div");
      body.className="snd-card-body";
      var topRow=document.createElement("div");
      topRow.className="snd-card-row";
      var nameEl=document.createElement("span");
      nameEl.className="snd-name";
      nameEl.textContent=item.name||"";
      topRow.appendChild(nameEl);
      if(item.is_priority){
        var badge=document.createElement("span");
        badge.className="snd-badge";
        badge.textContent="Priority";
        topRow.appendChild(badge);
      }
      if(item.promo_badge){
        var perk=document.createElement("span");
        perk.className="snd-perk";
        perk.textContent=item.promo_badge;
        topRow.appendChild(perk);
      }
      body.appendChild(topRow);
      var tagEl=document.createElement("div");
      tagEl.className="snd-card-tag";
      tagEl.textContent=item.tagline||"";
      body.appendChild(tagEl);
      rowLink.appendChild(body);
      list.appendChild(rowLink);
      sendImpression(item);
    });
    card.appendChild(list);

    var foot=document.createElement("div");
    foot.className="snd-card-foot";
    var pow=document.createElement("a");
    pow.href=apiOrigin+"/";
    pow.target="_blank";
    pow.rel="noopener noreferrer";
    pow.textContent="Powered by Sounder";
    foot.appendChild(pow);
    var join=document.createElement("a");
    join.href=apiOrigin+"/register";
    join.target="_blank";
    join.rel="noopener noreferrer";
    join.textContent="Join free \u2192";
    foot.appendChild(join);
    card.appendChild(foot);

    shadow.appendChild(card);
    document.body.appendChild(hostEl);
    return;
  }

  // top-bar (default) or bottom-bar + Hover/Tap Showcase Drawer
  var idx=0;
  var paused=false;
  var drawerOpen=false;
  var closeTimer=null;

  var shell=document.createElement("div");
  shell.className="snd-shell";

  var bar=document.createElement("div");
  bar.className="snd-bar";
  bar.setAttribute("role","region");
  bar.setAttribute("aria-label","Sounder Startup Cross-Promotion Bar");

  var left=document.createElement("div");
  left.className="snd-left";
  var brand=document.createElement("a");
  brand.className="snd-brand";
  brand.href=apiOrigin+"/";
  brand.target="_blank";
  brand.rel="noopener noreferrer";
  brand.appendChild(makeBoarSvg());
  var brandTxt=document.createElement("span");
  brandTxt.textContent="Sounder";
  brand.appendChild(brandTxt);
  left.appendChild(brand);

  var center=document.createElement("div");
  center.className="snd-center";

  var right=document.createElement("div");
  right.className="snd-right";

  if(feed.host_ad_space&&feed.host_ad_space.enabled&&feed.host_ad_space.url){
    var sponsorBar=document.createElement("a");
    sponsorBar.className="snd-host-ad";
    sponsorBar.href=feed.host_ad_space.url;
    sponsorBar.target="_blank";
    sponsorBar.rel="noopener noreferrer";
    sponsorBar.textContent=feed.host_ad_space.rate?("Sponsor · "+feed.host_ad_space.rate):"Sponsor this bar";
    right.appendChild(sponsorBar);
  }

  var prevBtn=document.createElement("button");
  prevBtn.type="button";
  prevBtn.className="snd-btn";
  prevBtn.setAttribute("aria-label","Previous startup");
  prevBtn.title="Previous";
  prevBtn.textContent="\u2039";

  var nextBtn=document.createElement("button");
  nextBtn.type="button";
  nextBtn.className="snd-btn";
  nextBtn.setAttribute("aria-label","Next startup");
  nextBtn.title="Next";
  nextBtn.textContent="\u203a";

  var closeBarBtn=document.createElement("button");
  closeBarBtn.type="button";
  closeBarBtn.className="snd-btn";
  closeBarBtn.setAttribute("aria-label","Dismiss bar for 24 hours");
  closeBarBtn.title="Dismiss (24h)";
  closeBarBtn.textContent="\u00d7";

  right.appendChild(prevBtn);
  right.appendChild(nextBtn);
  right.appendChild(closeBarBtn);

  bar.appendChild(left);
  bar.appendChild(center);
  bar.appendChild(right);

  var drawer=document.createElement("div");
  drawer.className="snd-drawer";
  drawer.setAttribute("role","dialog");
  drawer.setAttribute("aria-label","Startup products, services, and sponsor showcase");

  shell.appendChild(bar);
  shell.appendChild(drawer);

  function setDrawerOpen(open){
    var item=items[idx%items.length];
    if(open&&(!item||item.is_announcement)){open=false;}
    drawerOpen=open;
    paused=open;
    if(open){
      renderDrawer(item);
      drawer.classList.add("is-open");
    }else{
      drawer.classList.remove("is-open");
    }
  }

  function scheduleClose(){
    if(closeTimer){window.clearTimeout(closeTimer);}
    closeTimer=window.setTimeout(function(){setDrawerOpen(false);},200);
  }
  function cancelClose(){
    if(closeTimer){window.clearTimeout(closeTimer);closeTimer=null;}
  }

  function renderDrawer(item){
    while(drawer.firstChild){drawer.removeChild(drawer.firstChild);}
    if(!item||item.is_announcement){return;}

    var head=document.createElement("div");
    head.className="snd-drawer-head";

    var idWrap=document.createElement("div");
    idWrap.className="snd-drawer-id";
    var mono=document.createElement("span");
    mono.className="snd-mono snd-mono-lg";
    mono.style.backgroundColor=item.monogram_bg||"#5C3A21";
    mono.textContent=item.monogram||"SB";
    idWrap.appendChild(mono);

    var info=document.createElement("div");
    var title=document.createElement("div");
    title.className="snd-drawer-title";
    var nm=document.createElement("span");
    nm.textContent=item.name||"";
    title.appendChild(nm);
    if(item.is_priority){
      var pb=document.createElement("span");
      pb.className="snd-badge";
      pb.textContent="Priority";
      title.appendChild(pb);
    }
    if(item.promo_badge){
      var pk=document.createElement("span");
      pk.className="snd-perk";
      pk.textContent=item.promo_badge;
      title.appendChild(pk);
    }
    info.appendChild(title);
    var sub=document.createElement("div");
    sub.className="snd-drawer-sub";
    sub.textContent=(item.category?item.category+" \u00b7 ":"")+(item.tagline||"");
    info.appendChild(sub);
    idWrap.appendChild(info);
    head.appendChild(idWrap);

    var headActions=document.createElement("div");
    headActions.style.cssText="display:flex;align-items:center;gap:6px;flex-shrink:0;";
    var pCta=document.createElement("a");
    pCta.className="snd-cta";
    pCta.href=item.click_url;
    pCta.target="_blank";
    pCta.rel="noopener noreferrer";
    pCta.textContent=(item.cta_label||"Visit")+" \u2192";
    headActions.appendChild(pCta);

    var dClose=document.createElement("button");
    dClose.type="button";
    dClose.className="snd-btn";
    dClose.setAttribute("aria-label","Close showcase");
    dClose.textContent="\u00d7";
    dClose.addEventListener("click",function(){setDrawerOpen(false);});
    headActions.appendChild(dClose);
    head.appendChild(headActions);
    drawer.appendChild(head);

    var body=document.createElement("div");
    body.className="snd-drawer-body";

    var offerings=item.offerings||[];
    if(offerings.length){
      var offSec=document.createElement("div");
      var offLbl=document.createElement("div");
      offLbl.className="snd-sec-label";
      offLbl.textContent="Products & Services";
      offSec.appendChild(offLbl);

      var grid=document.createElement("div");
      grid.className="snd-offers";
      offerings.slice(0,4).forEach(function(off){
        var cardA=document.createElement("a");
        cardA.className="snd-offer";
        cardA.href=off.click_url;
        cardA.target="_blank";
        cardA.rel="noopener noreferrer";

        var top=document.createElement("div");
        top.className="snd-offer-top";
        var k=document.createElement("span");
        k.className="snd-offer-kind";
        k.textContent=off.kind==="service"?"Service":"Product";
        top.appendChild(k);
        if(off.price_label){
          var pr=document.createElement("span");
          pr.className="snd-offer-price";
          pr.textContent=off.price_label;
          top.appendChild(pr);
        }
        cardA.appendChild(top);

        var t=document.createElement("div");
        t.className="snd-offer-title";
        t.textContent=(off.title||"")+" \u2192";
        cardA.appendChild(t);

        if(off.description){
          var ds=document.createElement("div");
          ds.className="snd-offer-desc";
          ds.textContent=off.description;
          cardA.appendChild(ds);
        }
        grid.appendChild(cardA);
      });
      offSec.appendChild(grid);
      body.appendChild(offSec);
    }

    if(item.ad_slot&&(item.ad_slot.mode==="sponsor"||item.ad_slot.mode==="open")){
      var adSec=document.createElement("div");
      var adLbl=document.createElement("div");
      adLbl.className="snd-sec-label";
      adLbl.textContent=item.ad_slot.mode==="sponsor"?"Featured Sponsor":"Self-Sold Ad Space";
      adSec.appendChild(adLbl);

      var adCard=document.createElement("a");
      adCard.className="snd-sponsor"+(item.ad_slot.mode==="open"?" snd-sponsor-open":"");
      adCard.href=item.ad_slot.click_url;
      adCard.target="_blank";
      adCard.rel="noopener noreferrer";

      var adLeft=document.createElement("div");
      var sl=document.createElement("div");
      sl.className="snd-sponsor-lbl";
      sl.textContent=item.ad_slot.mode==="sponsor"
        ?(item.ad_slot.label||"Sponsored")
        :("Advertise Here"+(item.ad_slot.rate?" \u00b7 "+item.ad_slot.rate:""));
      adLeft.appendChild(sl);

      var st=document.createElement("div");
      st.className="snd-sponsor-title";
      st.textContent=item.ad_slot.mode==="sponsor"
        ?(item.ad_slot.title||"Featured Partner")
        :("Sponsor "+item.name+"'s showcase slot");
      adLeft.appendChild(st);

      var sd=document.createElement("div");
      sd.className="snd-sponsor-desc";
      sd.textContent=item.ad_slot.mode==="sponsor"
        ?(item.ad_slot.description||"")
        :"Reach indie founders & early adopters directly inside this Sounder card.";
      adLeft.appendChild(sd);
      adCard.appendChild(adLeft);

      var adBtn=document.createElement("span");
      adBtn.className="snd-cta";
      adBtn.textContent=(item.ad_slot.cta||(item.ad_slot.mode==="open"?"Sponsor slot":"Learn more"))+" \u2192";
      adCard.appendChild(adBtn);

      adSec.appendChild(adCard);
      body.appendChild(adSec);
    }

    if(!offerings.length&&!(item.ad_slot&&item.ad_slot.mode!=="off")){
      var descBox=document.createElement("div");
      descBox.className="snd-drawer-sub";
      descBox.textContent=item.description||item.tagline||"";
      body.appendChild(descBox);
    }

    drawer.appendChild(body);

    var dFoot=document.createElement("div");
    dFoot.className="snd-drawer-foot";
    var fLeft=document.createElement("a");
    fLeft.href=apiOrigin+"/startups/"+encodeURIComponent(item.slug||"");
    fLeft.target="_blank";
    fLeft.rel="noopener noreferrer";
    fLeft.textContent="View "+item.name+" on Sounder \u2192";
    dFoot.appendChild(fLeft);

    var fRight=document.createElement("a");
    fRight.href=apiOrigin+"/register";
    fRight.target="_blank";
    fRight.rel="noopener noreferrer";
    fRight.textContent="Add your startup free";
    dFoot.appendChild(fRight);
    drawer.appendChild(dFoot);
  }

  function renderCurrent(){
    while(center.firstChild){center.removeChild(center.firstChild);}
    var item=items[idx%items.length];
    var link=document.createElement("a");
    link.className="snd-link";
    link.href=item.click_url;
    link.target="_blank";
    link.rel="noopener noreferrer";

    var mono=document.createElement("span");
    mono.className="snd-mono";
    mono.style.backgroundColor=item.monogram_bg||"#5C3A21";
    mono.textContent=item.monogram||"SB";
    link.appendChild(mono);

    if(item.is_announcement){
      var annBadge=document.createElement("span");
      annBadge.className="snd-ann";
      annBadge.textContent="Update";
      link.appendChild(annBadge);
    }else{
      var nameEl=document.createElement("span");
      nameEl.className="snd-name";
      nameEl.textContent=item.name||"";
      link.appendChild(nameEl);
    }

    if(item.is_priority){
      var badge=document.createElement("span");
      badge.className="snd-badge";
      badge.textContent="Priority";
      link.appendChild(badge);
    }

    if(item.promo_badge){
      var perk=document.createElement("span");
      perk.className="snd-perk";
      perk.textContent=item.promo_badge;
      link.appendChild(perk);
    }

    var tagEl=document.createElement("span");
    tagEl.className="snd-tag";
    tagEl.textContent=(item.is_announcement?"":"\u2014 ")+(item.tagline||"");
    link.appendChild(tagEl);

    center.appendChild(link);

    if(!item.is_announcement){
      var exploreBtn=document.createElement("button");
      exploreBtn.type="button";
      exploreBtn.className="snd-explore";
      exploreBtn.setAttribute("aria-label","Explore "+item.name+" products and offers");
      exploreBtn.textContent="Explore \u25be";
      exploreBtn.addEventListener("click",function(e){
        e.stopPropagation();
        setDrawerOpen(!drawerOpen);
      });
      center.appendChild(exploreBtn);
    }

    var cta=document.createElement("a");
    cta.className="snd-cta";
    cta.href=item.click_url;
    cta.target="_blank";
    cta.rel="noopener noreferrer";
    cta.textContent=(item.cta_label||"Visit")+" \u2192";
    center.appendChild(cta);

    if(drawerOpen){
      if(item.is_announcement){setDrawerOpen(false);}else{renderDrawer(item);}
    }
    sendImpression(item);
  }

  prevBtn.addEventListener("click",function(){
    idx=(idx-1+items.length)%items.length;
    renderCurrent();
  });
  nextBtn.addEventListener("click",function(){
    idx=(idx+1)%items.length;
    renderCurrent();
  });

  bar.addEventListener("mouseenter",function(){
    cancelClose();
    paused=true;
    if(window.innerWidth>640){setDrawerOpen(true);}
  });
  bar.addEventListener("mouseleave",function(){
    paused=false;
    if(window.innerWidth>640){scheduleClose();}
  });
  drawer.addEventListener("mouseenter",function(){
    cancelClose();
    paused=true;
  });
  drawer.addEventListener("mouseleave",function(){
    paused=false;
    if(window.innerWidth>640){scheduleClose();}
  });

  var timer=null;
  if(items.length>1){
    timer=window.setInterval(function(){
      if(!paused&&!drawerOpen&&(!document.visibilityState||document.visibilityState==="visible")){
        idx=(idx+1)%items.length;
        renderCurrent();
      }
    },25000);
  }
  closeBarBtn.addEventListener("click",function(){
    if(timer){window.clearInterval(timer);}
    cleanup();
  });

  renderCurrent();
  shadow.appendChild(shell);
  applyTopOffset();
  document.body.appendChild(hostEl);
}

function scheduleMount(feed){
  if(isHiddenPath(feed.hidden_paths||[])){return;}
  var delayMs=Math.max(0,parseInt(feed.delay_seconds||0,10))*1000;
  var scrollPct=Math.max(0,parseInt(feed.scroll_percent||0,10));
  var mounted=false;
  var delayDone=delayMs===0;
  var scrollDone=scrollPct===0;

  function tryMount(){
    if(mounted||!delayDone||!scrollDone){return;}
    mounted=true;
    mountWidget(feed);
  }

  if(!delayDone){
    window.setTimeout(function(){delayDone=true;tryMount();},delayMs);
  }
  if(!scrollDone){
    function checkScroll(){
      var doc=document.documentElement;
      var maxScroll=Math.max(1,(doc.scrollHeight||0)-window.innerHeight);
      var pct=((window.scrollY||doc.scrollTop||0)/maxScroll)*100;
      if(pct>=scrollPct){
        scrollDone=true;
        window.removeEventListener("scroll",checkScroll);
        tryMount();
      }
    }
    window.addEventListener("scroll",checkScroll,{passive:true});
    checkScroll();
  }
  tryMount();
}

function init(){
  var params="key="+encodeURIComponent(publicKey)
    +"&host="+encodeURIComponent(window.location.hostname||"")
    +"&path="+encodeURIComponent((window.location.pathname||"/").slice(0,160))
    +"&ref="+encodeURIComponent((document.referrer||"").slice(0,200));
  fetch(apiOrigin+"/api/widget/feed?"+params,{method:"GET",mode:"cors",credentials:"omit"})
    .then(function(r){return r.ok?r.json():null;})
    .then(function(data){if(data){scheduleMount(data);}})
    .catch(function(){});
}

if(document.readyState==="loading"){
  document.addEventListener("DOMContentLoaded",init,{once:true});
}else{
  init();
}
})();
"""

_WIDGET_JS_BYTES = _WIDGET_JS_SOURCE.encode("utf-8")
_WIDGET_JS_ETAG = f'"{hashlib.sha256(_WIDGET_JS_BYTES).hexdigest()[:16]}"'


def _get_active_catalog() -> list[dict[str, Any]]:
    cached = app_cache.get(WIDGET_CATALOG_KEY)
    if cached is not None:
        return cached

    rows = (
        db.session.query(Startup, WidgetKey.last_seen_at)
        .outerjoin(WidgetKey, WidgetKey.startup_id == Startup.id)
        .filter(Startup.status == "active")
        .all()
    )
    startup_ids = [s.id for s, _ in rows]
    offerings_map: dict[int, list[dict[str, Any]]] = {sid: [] for sid in startup_ids}
    if startup_ids:
        for off in (
            db.session.query(StartupOffering)
            .filter(StartupOffering.startup_id.in_(startup_ids))
            .order_by(StartupOffering.sort_order.asc(), StartupOffering.id.asc())
            .all()
        ):
            if len(offerings_map[off.startup_id]) < 4:
                offerings_map[off.startup_id].append(
                    {
                        "id": off.id,
                        "kind": off.kind,
                        "title": off.title,
                        "description": off.description,
                        "price_label": off.price_label or "",
                        "url": off.url,
                    }
                )

    catalog: list[dict[str, Any]] = []
    for startup, last_seen_at in rows:
        catalog.append(
            {
                "id": startup.id,
                "owner_id": startup.owner_id,
                "slug": startup.slug,
                "name": startup.name,
                "tagline": startup.tagline,
                "tagline_variants": startup.tagline_variants(),
                "promo_badge": startup.promo_badge or "",
                "cta_label": startup.effective_cta_label,
                "description": startup.description or "",
                "category": startup.category,
                "website_url": startup.website_url,
                "logo_url": startup.logo_url,
                "monogram": startup.monogram,
                "monogram_bg": startup.monogram_bg,
                "status": startup.status,
                "priority_tier": startup.priority_tier,
                "priority_weight": startup.priority_weight,
                "priority_expires_at": startup.priority_expires_at,
                "last_seen_at": last_seen_at,
                "offerings": offerings_map.get(startup.id, []),
                "ad_slot": {
                    "mode": startup.ad_slot_mode or "off",
                    "label": startup.sponsor_label or "Sponsored",
                    "title": startup.sponsor_title or "",
                    "description": startup.sponsor_description or "",
                    "cta": startup.sponsor_cta or ("Sponsor slot" if startup.ad_slot_mode == "open" else "Learn more"),
                    "sponsor_url": startup.sponsor_url or "",
                    "rate": startup.ad_space_rate or "",
                    "ad_space_url": startup.ad_space_url or "",
                },
            }
        )
    ttl = current_app.config.get("WIDGET_FEED_CACHE_TTL", 45)
    return app_cache.set(WIDGET_CATALOG_KEY, catalog, ttl=ttl)


def _cors_headers(extra: dict[str, str] | None = None) -> dict[str, str]:
    headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
    }
    if extra:
        headers.update(extra)
    return headers


@widget_bp.route("/widget.js")
def widget_script():
    headers = _cors_headers(
        {
            "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
            "ETag": _WIDGET_JS_ETAG,
        }
    )
    if request.headers.get("If-None-Match") == _WIDGET_JS_ETAG:
        return Response(status=304, headers=headers)
    return Response(
        _WIDGET_JS_BYTES,
        status=200,
        mimetype="application/javascript; charset=utf-8",
        headers=headers,
    )


@widget_bp.route("/api/widget/feed", methods=["GET", "OPTIONS"])
@limiter.limit("120 per minute")
def widget_feed():
    if request.method == "OPTIONS":
        return Response(status=204, headers=_cors_headers())

    public_key = (request.args.get("key") or "").strip()
    if not public_key:
        return jsonify({"error": "Missing widget key."}), 400, _cors_headers()

    wk = db.session.query(WidgetKey).filter_by(public_key=public_key).first()
    if wk is None:
        return jsonify({"error": "Invalid widget key."}), 404, _cors_headers()

    host_domain = normalize_domain(
        request.args.get("host") or request.headers.get("Origin") or request.referrer
    )
    page_path = (request.args.get("path") or "/")[:160]

    if not is_domain_allowed(wk.allowed_domains, host_domain):
        return jsonify({"error": "Domain not allowed for this widget key."}), 403, _cors_headers()

    now = utcnow()
    if (
        wk.last_seen_at is None
        or (now - wk.last_seen_at).total_seconds() >= 60
        or (host_domain and wk.last_seen_domain != host_domain)
    ):
        wk.last_seen_at = now
        if host_domain:
            wk.last_seen_domain = host_domain
        db.session.commit()

    catalog = _get_active_catalog()
    source_owner_id = wk.startup.owner_id if wk.startup else None
    source_category = wk.startup.category if wk.startup else None
    excl_cats = set(parse_csv_tokens(wk.excluded_categories))
    excl_doms = parse_csv_tokens(wk.excluded_domains)

    selected = select_widget_startups(
        catalog,
        source_startup_id=wk.startup_id,
        source_owner_id=source_owner_id,
        source_category=source_category,
        excluded_categories=excl_cats,
        excluded_domains=excl_doms,
        limit=5,
        now=now,
    )

    base = external_base_url()
    secret_key = current_app.config["SECRET_KEY"]
    items = []
    for s in selected:
        variants = s.get("tagline_variants") or [("A", s["tagline"])]
        variant_code, chosen_tagline = random.choice(variants)

        token = sign_click_token(
            secret_key,
            {
                "src": wk.startup_id,
                "dst": s["id"],
                "var": variant_code,
                "tgt": "startup",
                "host": host_domain,
                "path": page_path,
            },
        )

        signed_offerings = []
        for off in s.get("offerings") or []:
            off_token = sign_click_token(
                secret_key,
                {
                    "src": wk.startup_id,
                    "dst": s["id"],
                    "var": variant_code,
                    "tgt": "offering",
                    "oid": off["id"],
                    "host": host_domain,
                    "path": page_path,
                },
            )
            signed_offerings.append(
                {
                    "id": off["id"],
                    "kind": off["kind"],
                    "title": off["title"],
                    "description": off["description"],
                    "price_label": off["price_label"],
                    "click_url": f"{base}/r/{off_token}",
                }
            )

        ad_slot_payload = {"mode": "off"}
        raw_ad = s.get("ad_slot") or {}
        if raw_ad.get("mode") == "sponsor" and raw_ad.get("sponsor_url") and raw_ad.get("title"):
            ad_token = sign_click_token(
                secret_key,
                {
                    "src": wk.startup_id,
                    "dst": s["id"],
                    "var": variant_code,
                    "tgt": "sponsor_ad",
                    "host": host_domain,
                    "path": page_path,
                },
            )
            ad_slot_payload = {
                "mode": "sponsor",
                "label": raw_ad.get("label") or "Sponsored",
                "title": raw_ad.get("title"),
                "description": raw_ad.get("description") or "",
                "cta": raw_ad.get("cta") or "Learn more",
                "click_url": f"{base}/r/{ad_token}",
            }
        elif raw_ad.get("mode") == "open" and raw_ad.get("ad_space_url"):
            ad_token = sign_click_token(
                secret_key,
                {
                    "src": wk.startup_id,
                    "dst": s["id"],
                    "var": variant_code,
                    "tgt": "ad_space",
                    "host": host_domain,
                    "path": page_path,
                },
            )
            ad_slot_payload = {
                "mode": "open",
                "rate": raw_ad.get("rate") or "",
                "cta": "Sponsor slot",
                "click_url": f"{base}/r/{ad_token}",
            }

        items.append(
            {
                "id": s["id"],
                "slug": s["slug"],
                "name": s["name"],
                "tagline": chosen_tagline,
                "variant": variant_code,
                "promo_badge": s.get("promo_badge") or "",
                "cta_label": s.get("cta_label") or "Visit",
                "description": s.get("description") or "",
                "category": s["category"],
                "monogram": s["monogram"],
                "monogram_bg": s["monogram_bg"],
                "is_priority": bool(s["is_priority"]),
                "click_url": f"{base}/r/{token}",
                "offerings": signed_offerings,
                "ad_slot": ad_slot_payload,
            }
        )

    style = wk.style if wk.style in WIDGET_STYLES else "top-bar"
    theme = wk.theme if wk.theme in WIDGET_THEMES else "auto"

    host_announcement = None
    if wk.host_announcement_text and wk.host_announcement_url:
        host_announcement = {
            "text": wk.host_announcement_text,
            "url": wk.host_announcement_url,
            "cta": wk.host_announcement_cta or "Read more",
        }

    host_ad_space = {
        "enabled": bool(wk.host_ad_space_enabled and wk.host_ad_space_url),
        "rate": wk.host_ad_space_rate or "",
        "url": wk.host_ad_space_url or "",
    }

    resp = jsonify(
        {
            "style": style,
            "theme": theme,
            "accent_color": wk.accent_color or "",
            "hidden_paths": parse_csv_tokens(wk.hidden_paths),
            "delay_seconds": int(wk.delay_seconds or 0),
            "scroll_percent": int(wk.scroll_percent or 0),
            "host_announcement": host_announcement,
            "host_ad_space": host_ad_space,
            "items": items,
        }
    )
    resp.headers.update(_cors_headers({"Cache-Control": "private, max-age=15"}))
    return resp, 200


@widget_bp.route("/api/track/impression", methods=["POST", "OPTIONS"])
@csrf.exempt
@limiter.limit("180 per minute")
def track_impression():
    if request.method == "OPTIONS":
        return Response(status=204, headers=_cors_headers())

    payload = request.get_json(force=True, silent=True) or {}
    public_key = str(payload.get("key") or "").strip()
    dest_id = payload.get("dest_id")
    variant = str(payload.get("variant") or "A").strip().upper()

    if not public_key or not isinstance(dest_id, int):
        return jsonify({"recorded": False}), 400, _cors_headers()

    wk = db.session.query(WidgetKey).filter_by(public_key=public_key).first()
    if wk is None:
        return jsonify({"recorded": False}), 404, _cors_headers()

    dest_exists = (
        db.session.query(Startup.id)
        .filter(Startup.id == dest_id, Startup.status == "active")
        .first()
    )
    if dest_exists is None or dest_id == wk.startup_id:
        return jsonify({"recorded": False}), 200, _cors_headers()

    host_domain = normalize_domain(
        payload.get("host") or request.headers.get("Origin") or request.referrer
    )
    if host_domain and wk.last_seen_domain != host_domain:
        wk.last_seen_domain = host_domain
        wk.last_seen_at = utcnow()
        db.session.commit()

    recorded = record_impression(
        source_startup_id=wk.startup_id,
        dest_startup_id=dest_id,
        ip_addr=request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[0].strip(),
        user_agent=request.headers.get("User-Agent"),
        variant=variant,
        host_domain=host_domain,
        page_path=str(payload.get("path") or "/")[:160],
        referrer=str(payload.get("ref") or request.referrer or "")[:200],
    )
    return jsonify({"recorded": recorded}), 200, _cors_headers()


@widget_bp.route("/r/<token>")
@limiter.limit("120 per minute")
def redirect_click(token: str):
    payload = verify_click_token(current_app.config["SECRET_KEY"], token)
    if payload is None:
        return redirect("/", code=302)

    src_id = payload.get("src")
    dst_id = payload.get("dst")
    if not isinstance(src_id, int) or not isinstance(dst_id, int):
        return redirect("/", code=302)

    dest = db.session.get(Startup, dst_id)
    if dest is None or dest.status == "suspended":
        return redirect("/directory", code=302)

    click_target = str(payload.get("tgt") or "startup")
    offering_id = payload.get("oid") if isinstance(payload.get("oid"), int) else None
    variant = str(payload.get("var") or "A")

    # Resolve authoritative destination URL strictly from DB (zero open-redirect risk)
    raw_dest_url = dest.website_url
    if click_target == "offering" and offering_id is not None:
        offering = (
            db.session.query(StartupOffering)
            .filter_by(id=offering_id, startup_id=dest.id)
            .first()
        )
        if offering is None:
            return redirect("/directory", code=302)
        raw_dest_url = offering.url
    elif click_target == "sponsor_ad":
        if dest.ad_slot_mode != "sponsor" or not dest.sponsor_url:
            return redirect("/directory", code=302)
        raw_dest_url = dest.sponsor_url
    elif click_target == "ad_space":
        if dest.ad_slot_mode != "open" or not dest.ad_space_url:
            return redirect("/directory", code=302)
        raw_dest_url = dest.ad_space_url
    else:
        click_target = "startup"
        offering_id = None

    safe_url, err = validate_http_url(raw_dest_url, required=True)
    if err or not safe_url:
        return redirect("/directory", code=302)

    source_startup = db.session.get(Startup, src_id)
    if source_startup is not None:
        record_click(
            source_startup_id=src_id,
            dest_startup_id=dst_id,
            ip_addr=request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[0].strip(),
            user_agent=request.headers.get("User-Agent"),
            variant=variant,
            click_target=click_target,
            offering_id=offering_id,
            host_domain=str(payload.get("host") or ""),
            page_path=str(payload.get("path") or "/"),
            referrer=request.referrer or "",
            country_code=extract_country_code(request.headers),
        )

    is_dir = bool(payload.get("dir"))
    medium = "directory" if is_dir else "banner"
    campaign = "directory" if is_dir else (source_startup.slug if source_startup else "network")
    target = append_utm_params(safe_url, source="sounder", medium=medium, campaign=campaign)
    return redirect(target, code=302)
