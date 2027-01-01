import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

export async function openReport(ctx,report,print,chromium) {
  const url=pathToFileURL(ctx.resolveFile('.eye/studio/'+report.id+'/index.html')).href;
  const engine=chromium??createRequire(import.meta.url)('playwright').chromium;
  const browser=await engine.launch({headless:print,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try{
    const page=await browser.newPage({viewport:null,serviceWorkers:'block'});
    await page.context().setOffline(true);
    await page.goto(url);
    await page.waitForFunction(()=>document.getElementById('state')?.textContent,{},{timeout:5000});
    if(print){
      const path=join(ctx.directory('.eye/studio/'+report.id),'report-'+randomUUID()+'.pdf');
      const bytes=await page.pdf({format:'A4',margin:{top:'12mm',bottom:'12mm',left:'10mm',right:'10mm'}});
      writeFileSync(path,bytes,{flag:'wx'});
      return {pdf:path};
    }
    await Promise.race([once(page,'close'),once(browser,'disconnected')]);
    return {closed:report.id};
  }finally{await browser.close()}
}
