// Independent local tools. The atlas and task editor never submit form data.
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const studio = $('#studio');
  if (studio) {
    const ask = $('#ask .conversation');
    const sync = () => {
      if (!studio.isConnected) return;
      const talking = ['#ask','#/ask'].includes(location.hash);
      studio.hidden = talking;
      ask.hidden = !talking;
      if (talking && ask.classList.contains('is-empty')) scrollTo(0,0);
      if (!talking && location.hash === '#works') $('#works').scrollIntoView();
    };
    sync();
    window.addEventListener('hashchange',sync);
    window.addEventListener('studio:navigate',sync);
    const filters = $('.switcher');
    filters.hidden = false;
    filters.addEventListener('click', event => {
      const picked = event.target.closest('[data-type]');
      if (!picked) return;
      filters.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed',b === picked));
      studio.querySelectorAll('.tile').forEach(a => {
        a.hidden = picked.dataset.type !== 'all' && a.dataset.work !== picked.dataset.type;
      });
    });
    // Real paragraph counts drive the four groups. The fine dust and curves
    // are a rendering layer. Only the brighter, linked points represent text.
    const canvas = $('#sky-art');
    const anchors = [...studio.querySelectorAll('.star')];
    const sky = $('.sky');
    const segments=JSON.parse($('#sky-data').textContent);
    const peek=$('.peek');
    let nodes=[], dismiss;
    function hidePoint() {
      clearTimeout(dismiss);
      peek.hidden=true;
      sky.style.removeProperty('margin-bottom');
    }
    function showPoint(e) {
      if (e.target.closest('.star,.peek')) return;
      const box=canvas.getBoundingClientRect();
      const x=e.clientX-box.left, y=e.clientY-box.top;
      let best=null, range=e.pointerType==='touch'?20:13;
      for(const p of nodes){
        const d=Math.hypot(p.x*box.width/760-x,p.y*box.height/480-y);
        if(d<range){best=p;range=d;}
      }
      if(!best) {
        if(e.pointerType!=='mouse') hidePoint();
        return;
      }
      clearTimeout(dismiss);
      const [id,text]=segments[best.group][best.index];
      const slug=anchors[best.group].hash.slice(1);
      peek.href='articles/'+slug+'.html#'+id;
      peek.textContent=text+(text.length===46?'…':'')+' ↗';
      peek.hidden=false;
      const touch=e.pointerType!=='mouse';
      sky.style.marginBottom=touch ? (peek.offsetHeight+12)+'px' : '';
      peek.style.left=(touch ? (box.width-peek.offsetWidth)/2 :
        Math.max(0,Math.min(box.width-peek.offsetWidth,x-peek.offsetWidth/2)))+'px';
      peek.style.top=(touch ? box.height : y<box.height/2?y+6:y-peek.offsetHeight-6)+'px';
    }
    sky.addEventListener('pointermove',e=>{
      if(e.pointerType!=='mouse') return;
      if(e.target.closest('.peek')) {clearTimeout(dismiss);return;}
      clearTimeout(dismiss);
      dismiss=setTimeout(hidePoint,300);
      showPoint(e);
    });
    sky.addEventListener('pointerup',e=>{if(e.pointerType!=='mouse') showPoint(e);});
    sky.addEventListener('pointerleave',e=>{
      if (e.pointerType==='mouse') dismiss=setTimeout(hidePoint,150);
    });
    document.addEventListener('click',e=>{
      if (!peek.hidden && !sky.contains(e.target)) hidePoint();
    });
    document.addEventListener('keydown',e=>{if(e.key==='Escape') hidePoint();});
    function draw() {
      if (studio.hidden || !sky.clientWidth) return;
      const ratio = Math.min(2,devicePixelRatio||1);
      const w = sky.clientWidth, h = sky.clientHeight;
      canvas.width = w*ratio; canvas.height=h*ratio;
      const ctx=canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(w*ratio/760,h*ratio/480);
      let seed=3119;
      function rand(){seed=seed*16807%2147483647;return seed/2147483647;}
      const bell=()=>rand()+rand()+rand()+rand()-2;
      const tau=Math.PI*2;
      const dot=(x,y,r,c,a)=>{
        ctx.globalAlpha=a;ctx.fillStyle=c;ctx.beginPath();ctx.arc(x,y,r,0,tau);ctx.fill();
      };
      const light=(x,y,r,c,a)=>{
        const g=ctx.createRadialGradient(x,y,0,x,y,r);
        g.addColorStop(0,c);g.addColorStop(1,c+'00');
        ctx.fillStyle=g;ctx.globalAlpha=a;ctx.fillRect(x-r,y-r,r*2,r*2);
      };
      ctx.globalCompositeOperation='lighter';
      const pos=anchors.map(a=>[a.offsetLeft*760/w,a.offsetTop*480/h]);
      const colors=anchors.map(a=>getComputedStyle(a).getPropertyValue('--c').trim());
      const points=nodes=[];
      // Soft orbital field behind the text nodes.
      for(let i=0;i<1750;i++){
        const x=380+bell()*240,y=240+bell()*158;
        dot(x,y,rand()**4+0.24,'#b1d7eb',rand()*.36);
      }
      // Curved strands between groups, in the order of a figure eight.
      for(const [a,b,sag,twist] of [[1,0,-170,1],[0,3,147,1],[3,2,160,1],[2,1,-75,-1],[1,3,98,-1],[0,2,-101,-1]]){
        if(!pos[a] || !pos[b]) continue;
        const [x,y]=pos[a], [xx,yy]=pos[b];
        const dx=xx-x,dy=yy-y,dist=Math.hypot(dx,dy);
        const bend=(t,off,rot)=>{
          const bulge=Math.sin(Math.PI*t);
          const bend=bulge*(sag+off+twist*Math.sin(t*tau+rot)*48);
          return [x+dx*t-dy/dist*bend,y+dy*t+dx/dist*bend];
        };
        for(let strand=0;strand<58;strand++){
          const off=bell()*57,phase=rand()*1.3;
          ctx.lineWidth=.4+rand()*.45;
          ctx.strokeStyle=strand%2?colors[a]:colors[b];ctx.globalAlpha=.027+rand()*.07;
          ctx.beginPath();
          for(let j=0;j<=56;j++)ctx.lineTo(...bend(j/56,off,phase));
          ctx.stroke();
          for(let j=0;j<34;j++){
            const t=rand(), [px,py]=bend(t,off,phase);
            dot(px+bell()*5,py+bell()*5,rand()**3*1.06+.26,t<rand()?colors[a]:colors[b],.06+rand()*.44);
          }
        }
      }
      pos.forEach(([x,y],i)=>{
        const c=colors[i];
        const angle=[-.63,-.4,.35,-.74][i];
        light(x,y,138,c,.12);
        for(let k=0;k<2150;k++){
          const u=bell()*88,v=bell()*31;
          dot(x+u*Math.cos(angle)-v*Math.sin(angle),y+v*Math.cos(angle)+u*Math.sin(angle),.22+rand()**3*1.05,c,.07+rand()*.46);
        }
        for(let j=0;j<Number(anchors[i].dataset.size);j++){
          const theta=j*2.39996,rr=10+Math.sqrt(j+1)*18;
          const px=x+Math.cos(theta)*rr+bell()*19,py=y+Math.sin(theta)*rr*.76+bell()*14;
          points.push({x:px,y:py,c,group:i,index:j,r:1+rand()**2*2.6});
        }
      });
      for(const p of points){
        for(const q of points){
          const d=Math.hypot(q.x-p.x,q.y-p.y);
          if(q.x<=p.x || d>107) continue;
          ctx.globalAlpha=(1-d/107)*.43;ctx.strokeStyle=p.c;ctx.lineWidth=.76;
          ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();
        }
        light(p.x,p.y,p.r*5,p.c,.21);
        dot(p.x,p.y,p.r,p.c,.95);
        dot(p.x,p.y,p.r*.52,'#fffdea',.69);
      }
      ctx.globalCompositeOperation='destination-in';ctx.globalAlpha=1;
      const mask=ctx.createRadialGradient(380,240,145,380,240,380);
      mask.addColorStop(0,'#000');mask.addColorStop(.65,'#000');mask.addColorStop(1,'#0000');
      ctx.fillStyle=mask;ctx.fillRect(0,0,760,480);
      const fade=ctx.createLinearGradient(0,0,0,480);
      for(const [n,c] of [[0,'#0000'],[.15,'#000'],[.84,'#000'],[1,'#0000']])fade.addColorStop(n,c);
      ctx.fillStyle=fade;ctx.fillRect(0,0,760,480);
    }
    if ('ResizeObserver' in window) new ResizeObserver(draw).observe(sky);
    else { draw(); window.addEventListener('resize',draw); }
  }

  const query=$('#find');
  if (query) {
    $('.finder').hidden=false;
    const groups=[...document.querySelectorAll('.facet a')];
    const segments=[...document.querySelectorAll('.fragment')].map(a=>({
      a, group:'#'+a.dataset.group, text:a.querySelector('p').textContent,
      header:a.querySelector('span').textContent.toLowerCase(),
    }));
    const reset=$('#reset-filter'), more=$('#more-blocks');
    const connections=$('#connections');
    const terms=['验收','边界','判断','团队','理解','笔记','录音','知识','问题','工具'];
    const paths=terms.map(term=>{
      const links=segments.filter(s=>s.text.includes(term));
      return {term,links,groups:new Set(links.map(s=>s.group))};
    }).filter(p=>p.groups.size>1);
    function showLinks(active,key) {
      const list=connections.querySelector('div');
      list.replaceChildren();
      for(const p of paths.filter(p=>active==='#all'||p.groups.has(active)).slice(0,3)){
        const btn=document.createElement('button');
        btn.textContent=p.term+' · '+p.groups.size+' 篇';
        btn.onclick=()=>{
          query.value=p.term;
          history.replaceState(null,'',location.pathname);
          refresh();
          query.focus();
        };
        list.append(btn);
      }
      connections.hidden=!!key || !list.childElementCount;
    }
    let limit=10;
    function refresh(extend=false) {
      if (!extend) limit=10;
      const key=query.value.trim().toLowerCase();
      const active=groups.some(a=>a.hash===location.hash)?location.hash:'#all';
      groups.forEach(a=>a.setAttribute('aria-current',String(a.hash===active)));
      showLinks(active,key);
      const found=[];
      for(const item of segments){
        item.a.hidden=true;
        if(active!=='#all' && item.group!==active) continue;
        if(!key || item.text.toLowerCase().includes(key)) found.push(item);
      }
      // Title and section search is a fallback when prose has no match.
      if(key && !found.length) found.push(...segments.filter(s=>(active==='#all'||s.group===active)&&s.header.includes(key)));
      for(const {a,text} of found.slice(0,limit)){
        a.hidden=false;
        const para=a.querySelector('p');
        para.textContent=text;
        const first=key?text.toLowerCase().indexOf(key):-1;
        if(first>=0){
          const mark=document.createElement('mark');
          mark.textContent=text.slice(first,first+key.length);
          para.replaceChildren(text.slice(0,first),mark,text.slice(first+key.length));
        }
      }
      $('#result-count').textContent='找到 '+found.length+' 个段落'+(found.length?' · 来自 '+new Set(found.map(s=>s.group)).size+' 篇文章':'');
      more.hidden=found.length<=limit;
      reset.hidden=!key && active==='#all';
      $('#no-match').hidden=found.length!==0;
    }
    more.onclick=()=>{limit+=10;refresh(true);};
    reset.onclick=()=>{query.value='';history.replaceState(null,'',location.pathname);refresh();query.focus();};
    query.oninput=()=>refresh();
    window.addEventListener('hashchange',()=>{refresh();$('.corpus').scrollIntoView({block:'start'});});
    window.addEventListener('pageshow',event=>{
      if(event.persisted) return;
      refresh();
      if(location.hash && performance.getEntriesByType('navigation')[0]?.type==='navigate') {
        requestAnimationFrame(()=>window.scrollTo(0,0));
      }
    });
    refresh();
  }

  const editor=$('#briefing');
  if(editor){
    editor.hidden=false;
    const examples={
      blank:['','',''],
      release:['请用第一次来访的读者身份，验收新版个人站的作品浏览流程。交付一份可以复现的问题清单。',
        '只在本地预览站测试。可切换电脑和手机视口，不提交真实联系方式，不改代码，不发布。需要登录时先问我。',
        '从首页打开一个作品，查看引用原文，再返回。逐步记录预期与实际结果，附上屏幕尺寸和问题截图。'],
      reading:['将我提供的文章整理成一张日后可以检索的知识卡，说明这个方法能解决什么问题。',
        '只用原文，结论和个人推测分开。找不到依据时标记待核实，不补写事实，不上传到第三方。',
        '给出一个标题、一条核心观点、一个具体例子和适用条件。每条事实附原文短句和所在小节。'],
    };
    const fields=[$('#goal'),$('#scope'),$('#accept')];
    const text=$('#brief-text'),tip=$('#brief-tip'),copy=$('#copy-brief'),save=$('#save-brief');
    function render(){
      const parts=fields.map(f=>f.value.trim());
      text.textContent=parts.map((t,i)=>'## '+['目标','边界','验收'][i]+'\n'+(t||'待填写')).join('\n\n');
      copy.disabled=save.disabled=parts.some(p=>!p);
      tip.textContent=copy.disabled?'填完三项后即可复制或下载。':'';
    }
    const chooser=$('#scenario');
    let last='blank',dirty=false;
    chooser.onchange=()=>{
      if(dirty && !confirm('切换示例会替换当前填写的内容，继续吗？')){chooser.value=last;return;}
      last=chooser.value;dirty=false;
      fields.forEach((f,i)=>f.value=examples[last][i]);render();
    };
    fields.forEach(f=>f.oninput=()=>{dirty=true;render();});
    copy.onclick=async()=>{
      try {await navigator.clipboard.writeText(text.textContent);tip.textContent='已复制，可以粘贴给 Agent。';}
      catch {
        const range=document.createRange();range.selectNodeContents(text);
        const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
        tip.textContent='已选中任务单，请手动复制。';
      }
    };
    save.onclick=()=>{
      const url=URL.createObjectURL(new Blob([text.textContent+'\n'],{type:'text/markdown;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download='agent-brief.md';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1500);
    };
    render();
  }
})();
