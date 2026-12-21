import worker from '../src/index.js';
import { resetCorpusCache } from '../src/corpus.js';

export function setup(t) {
  resetCorpusCache();
  const db = new Map(), ttl = new Map(), prompts = [];
  const env = {
    KV: {
      async get(k) { return db.get(k) ?? null; },
      async put(k,v,opts) { db.set(k,v); ttl.set(k,opts?.expirationTtl); },
      async delete(k) { db.delete(k); },
    },
    SESSION_SECRET: crypto.randomUUID(), SITE_ORIGIN:'https://site.test',
    ALLOWED_ORIGINS:'https://site.test', DEEPSEEK_API_KEY:'fake',
    WEB_GUEST_ENABLED:'true', SOFT_LEAD_ENABLED:'true',
  };
  const articles = ['notes','teams'].map((slug,i)=>({
    slug,title:slug,canonical:'https://site.test/articles/'+slug+'.html',
    blocks:[{id:'p-'+(i+1),type:'p',text:i?'团队管理':'笔记外脑'}],
  }));
  const fetch = t.mock.method(globalThis, 'fetch', async (url,init)=>{
    if (url === env.SITE_ORIGIN+'/site.json') return Response.json({articles});
    const article = articles.find(a=>url === env.SITE_ORIGIN+'/articles/'+a.slug+'.json');
    if (article) return Response.json(article);
    if (url !== 'https://api.deepseek.com/chat/completions') throw Error('unexpected URL');
    const {messages} = JSON.parse(init.body);
    prompts.push(messages);
    const number = messages[1].content.includes('teams') ? 2 : 1;
    return Response.json({choices:[{message:{content:JSON.stringify({answer:'有出处['+number+']'})}}], usage:{prompt_tokens:200}});
  });
  const request = (path,data,token,method=data?'POST':'GET') => new Request('https://worker.test'+path,{
    method,headers:{origin:env.SITE_ORIGIN,...(token?{authorization:'Bearer '+token}:{})},body:data?JSON.stringify(data):undefined,
  });
  const call = async (...args)=>{
    const response = await worker.fetch(request(...args),env);
    return {status:response.status,...await response.json()};
  };
  return {env,db,ttl,prompts,call,request,fetch};
}
