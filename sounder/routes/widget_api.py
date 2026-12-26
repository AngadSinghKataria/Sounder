"""Embeddable Shadow DOM widget (/widget.js), TTL-cached feed API, beacon impressions, and HMAC redirects."""

from __future__ import annotations

import hashlib
from typing import Any

from flask import Blueprint, Response, current_app, jsonify, redirect, request

from sounder.analytics import extract_country_code, record_click, record_impression
from sounder.cache import WIDGET_CATALOG_KEY, app_cache
from sounder.models import Startup, WIDGET_STYLES, WIDGET_THEMES, WidgetKey, db, utcnow
from sounder.ranking import select_widget_startups
from sounder.security import (
    append_utm_params,
    csrf,
    external_base_url,
    is_domain_allowed,
    limiter,
    normalize_domain,
    sign_click_token,
    validate_http_url,
    verify_click_token,
)

widget_bp = Blueprint("widget_api", __name__)

# Pure vanilla JS (~8 KB) Shadow DOM embeddable widget.
# Strictly uses createElement / createElementNS / textContent (never innerHTML with startup strings).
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
var dismissStorageKey="sounder:dismissed:"+publicKey;

try{
  if(window.sessionStorage&&window.sessionStorage.getItem(dismissStorageKey)==="1"){return;}
}catch(e){}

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
function sendImpression(destId){
  if(!destId||trackedDest[destId]){return;}
  if(document.visibilityState&&document.visibilityState!=="visible"){return;}
  trackedDest[destId]=true;
  var payload=JSON.stringify({
    key:publicKey,
    dest_id:destId,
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

function buildStyles(theme,styleMode){
  var isDark=theme==="dark";
  var bg=isDark?"#1E1A17":"#FAF6F0";
  var fg=isDark?"#F5EFE6":"#231F1D";
  var muted=isDark?"#C2B5A7":"#6B5A4D";
  var border=isDark?"#3B322B":"#E7DDD0";
  var cardBg=isDark?"#27211D":"#FFFFFF";
  var badgeBg=isDark?"rgba(217,119,6,0.22)":"#FEF3C7";
  var badgeFg=isDark?"#FBBF24":"#B45309";
  var ctaBg=isDark?"#D97706":"#5C3A21";
  var ctaFg="#FFFFFF";
  var hoverBg=isDark?"#322A24":"#F3E7D3";
  return [
    ":host{all:initial;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:"+fg+";}",
    "*{box-sizing:border-box;}",
    ".snd-bar{position:fixed;left:0;right:0;"+(styleMode==="bottom-bar"?"bottom:0;border-top:1px solid "+border+";":"top:0;border-bottom:1px solid "+border+";")+"height:38px;background:"+bg+";color:"+fg+";display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 14px;z-index:2147483000;box-shadow:0 2px 10px rgba(35,31,29,0.08);font-size:13px;line-height:1.2;}",
    ".snd-left,.snd-center,.snd-right{display:flex;align-items:center;gap:8px;min-width:0;}",
    ".snd-center{flex:1;justify-content:center;overflow:hidden;}",
    ".snd-brand{display:inline-flex;align-items:center;gap:5px;text-decoration:none;color:"+muted+";font-weight:600;font-size:12px;white-space:nowrap;}",
    ".snd-brand:hover{color:"+fg+";}",
    ".snd-mono{width:22px;height:22px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;color:#FFF;font-size:10px;font-weight:700;flex-shrink:0;}",
    ".snd-link{display:inline-flex;align-items:center;gap:7px;text-decoration:none;color:"+fg+";min-width:0;max-width:100%;}",
    ".snd-name{font-weight:700;white-space:nowrap;}",
    ".snd-tag{color:"+muted+";white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:420px;}",
    ".snd-badge{background:"+badgeBg+";color:"+badgeFg+";border:1px solid rgba(217,119,6,0.35);font-size:10px;font-weight:700;padding:2px 6px;border-radius:999px;text-transform:uppercase;letter-spacing:0.03em;white-space:nowrap;}",
    ".snd-cta{background:"+ctaBg+";color:"+ctaFg+";text-decoration:none;font-size:11px;font-weight:700;padding:4px 9px;border-radius:999px;white-space:nowrap;}",
    ".snd-cta:hover{opacity:0.92;}",
    ".snd-btn{background:transparent;border:none;color:"+muted+";cursor:pointer;width:24px;height:24px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;font-size:14px;padding:0;}",
    ".snd-btn:hover{background:"+hoverBg+";color:"+fg+";}",
    ".snd-card{position:fixed;bottom:16px;right:16px;width:320px;max-width:calc(100vw - 24px);background:"+cardBg+";color:"+fg+";border:1px solid "+border+";border-radius:14px;box-shadow:0 12px 30px rgba(35,31,29,0.16);z-index:2147483000;overflow:hidden;font-size:13px;}",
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
    "@media(max-width:640px){.snd-tag{display:none;}.snd-brand span{display:none;}}"
  ].join("");
}

function mountWidget(feed){
  var items=feed.items||[];
  if(!items.length){return;}
  var styleMode=overrideStyle||feed.style||"top-bar";
  var theme=detectTheme(overrideTheme||feed.theme||"auto");
  var hostEl=document.createElement("div");
  hostEl.id="sounder-widget-root";
  var shadow=hostEl.attachShadow({mode:"open"});

  var styleEl=document.createElement("style");
  styleEl.textContent=buildStyles(theme,styleMode);
  shadow.appendChild(styleEl);

  var prevMarginTop=null;
  var appliedTopOffset=false;

  function applyTopOffset(){
    if(styleMode==="top-bar"&&document.documentElement){
      prevMarginTop=document.documentElement.style.marginTop;
      document.documentElement.style.marginTop="38px";
      appliedTopOffset=true;
    }
  }
  function cleanup(){
    if(appliedTopOffset&&document.documentElement){
      document.documentElement.style.marginTop=prevMarginTop||"";
    }
    if(hostEl.parentNode){hostEl.parentNode.removeChild(hostEl);}
    try{
      if(window.sessionStorage){window.sessionStorage.setItem(dismissStorageKey,"1");}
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
    var shown=items.slice(0,3);
    shown.forEach(function(item){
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
      body.appendChild(topRow);
      var tagEl=document.createElement("div");
      tagEl.className="snd-card-tag";
      tagEl.textContent=item.tagline||"";
      body.appendChild(tagEl);
      rowLink.appendChild(body);
      list.appendChild(rowLink);
      sendImpression(item.id);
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

  // top-bar (default) or bottom-bar
  var idx=0;
  var paused=false;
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
  var nextBtn=document.createElement("button");
  nextBtn.type="button";
  nextBtn.className="snd-btn";
  nextBtn.setAttribute("aria-label","Next startup");
  nextBtn.title="Next startup";
  nextBtn.textContent="\u21bb";
  var closeBarBtn=document.createElement("button");
  closeBarBtn.type="button";
  closeBarBtn.className="snd-btn";
  closeBarBtn.setAttribute("aria-label","Dismiss bar");
  closeBarBtn.title="Dismiss";
  closeBarBtn.textContent="\u00d7";
  right.appendChild(nextBtn);
  right.appendChild(closeBarBtn);

  bar.appendChild(left);
  bar.appendChild(center);
  bar.appendChild(right);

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

    var nameEl=document.createElement("span");
    nameEl.className="snd-name";
    nameEl.textContent=item.name||"";
    link.appendChild(nameEl);

    if(item.is_priority){
      var badge=document.createElement("span");
      badge.className="snd-badge";
      badge.textContent="Priority";
      link.appendChild(badge);
    }

    var tagEl=document.createElement("span");
    tagEl.className="snd-tag";
    tagEl.textContent="\u2014 "+(item.tagline||"");
    link.appendChild(tagEl);

    var cta=document.createElement("a");
    cta.className="snd-cta";
    cta.href=item.click_url;
    cta.target="_blank";
    cta.rel="noopener noreferrer";
    cta.textContent="Visit \u2192";

    center.appendChild(link);
    center.appendChild(cta);
    sendImpression(item.id);
  }

  nextBtn.addEventListener("click",function(){
    idx=(idx+1)%items.length;
    renderCurrent();
  });
  bar.addEventListener("mouseenter",function(){paused=true;});
  bar.addEventListener("mouseleave",function(){paused=false;});

  var timer=null;
  if(items.length>1){
    timer=window.setInterval(function(){
      if(!paused&&(!document.visibilityState||document.visibilityState==="visible")){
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
  shadow.appendChild(bar);
  applyTopOffset();
  document.body.appendChild(hostEl);
}

function init(){
  var params="key="+encodeURIComponent(publicKey)
    +"&host="+encodeURIComponent(window.location.hostname||"")
    +"&path="+encodeURIComponent((window.location.pathname||"/").slice(0,160))
    +"&ref="+encodeURIComponent((document.referrer||"").slice(0,200));
  fetch(apiOrigin+"/api/widget/feed?"+params,{method:"GET",mode:"cors",credentials:"omit"})
    .then(function(r){return r.ok?r.json():null;})
    .then(function(data){if(data&&data.items&&data.items.length){mountWidget(data);}})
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
    catalog: list[dict[str, Any]] = []
    for startup, last_seen_at in rows:
        catalog.append(
            {
                "id": startup.id,
                "owner_id": startup.owner_id,
                "slug": startup.slug,
                "name": startup.name,
                "tagline": startup.tagline,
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

    # Update host install verification heartbeat (throttled to avoid hammering DB on every view)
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
    selected = select_widget_startups(
        catalog,
        source_startup_id=wk.startup_id,
        source_owner_id=source_owner_id,
        limit=5,
        now=now,
    )

    base = external_base_url()
    secret_key = current_app.config["SECRET_KEY"]
    items = []
    for s in selected:
        token = sign_click_token(
            secret_key,
            {
                "src": wk.startup_id,
                "dst": s["id"],
                "host": host_domain,
                "path": page_path,
            },
        )
        items.append(
            {
                "id": s["id"],
                "slug": s["slug"],
                "name": s["name"],
                "tagline": s["tagline"],
                "category": s["category"],
                "monogram": s["monogram"],
                "monogram_bg": s["monogram_bg"],
                "is_priority": bool(s["is_priority"]),
                "click_url": f"{base}/r/{token}",
            }
        )

    style = wk.style if wk.style in WIDGET_STYLES else "top-bar"
    theme = wk.theme if wk.theme in WIDGET_THEMES else "auto"

    resp = jsonify(
        {
            "style": style,
            "theme": theme,
            "items": items,
        }
    )
    resp.headers.update(
        _cors_headers({"Cache-Control": "private, max-age=15"})
    )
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

    safe_url, err = validate_http_url(dest.website_url, required=True)
    if err or not safe_url:
        return redirect("/directory", code=302)

    # Record click (allow src==dst only when marked as directory visit)
    source_exists = db.session.get(Startup, src_id)
    if source_exists is not None:
        record_click(
            source_startup_id=src_id,
            dest_startup_id=dst_id,
            ip_addr=request.headers.get("X-Forwarded-For", request.remote_addr or "").split(",")[0].strip(),
            user_agent=request.headers.get("User-Agent"),
            host_domain=str(payload.get("host") or ""),
            page_path=str(payload.get("path") or "/"),
            referrer=request.referrer or "",
            country_code=extract_country_code(request.headers),
        )

    medium = "directory" if payload.get("dir") else "widget"
    target = append_utm_params(safe_url, source="sounder", medium=medium)
    return redirect(target, code=302)
