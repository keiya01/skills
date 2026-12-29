import {createServer} from 'node:http'
import {readFile,access,mkdtemp,rm} from 'node:fs/promises'
import {join,extname,resolve,relative,isAbsolute,sep} from 'node:path'
import {chromium} from 'playwright-core'
import {buildSnapshot} from './review-store.mjs'
export async function capture(root,target){
 const dir=await mkdtemp(join(root,'.generated/capture-'))
 let browser,server
 try{
  await buildSnapshot(root,dir)
  const candidates=[process.env.BOARD_CHROME,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium','/usr/bin/google-chrome'].filter(Boolean)
  let executablePath
  for(const p of candidates){try{await access(p);executablePath=p;break}catch{}}
  if(!executablePath)throw Error('Set BOARD_CHROME to installed browser')
  const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json'}
  server=createServer(async(req,res)=>{try{const path=resolve(dir,'.'+new URL(req.url,'http://localhost').pathname.replace(/\/$/,'/index.html'));const rel=relative(dir,path);if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep))throw Error('invalid');res.setHeader('content-type',mime[extname(path)]??'application/octet-stream');res.end(await readFile(path))}catch{res.statusCode=404;res.end('Not found')}})
  await new Promise((ok,fail)=>{server.on('error',fail);server.listen(0,'127.0.0.1',ok)})
  browser=await chromium.launch({executablePath,headless:true})
  const page=await browser.newPage({viewport:{width:1100,height:920}})
  const q=new URLSearchParams({focus:target.id,embed:'1'});if(target.variant)q.set('variant',target.variant)
  await page.goto('http://127.0.0.1:'+server.address().port+'/?'+q)
  const card=page.locator('.review-component').first();await card.waitFor()
  if(await page.locator('.review-error').count())throw Error('Preview not available')
  const path=join(root,'.generated','capture-'+target.id+'.png');await card.screenshot({path});return {target,path}
 }finally{if(browser)await browser.close();if(server){server.closeAllConnections();await new Promise(ok=>server.close(ok))}await rm(dir,{recursive:true,force:true})}
}
