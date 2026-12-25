// UI contract test with mocked Tauri IPC. Rust tests exercise real archives and HTTPS WebDAV.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
(async () => {
  const browser = await chromium.launch({headless:true,...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {})});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:1100}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(() => {
      const appearance={isDark:false,liquidGlass:true,glassOpacity:58,bgType:'preset',bgId:'mist-pastel',bgValue:'',bgIntensity:65};
      const settings={dataRoot:'/tmp/fixture',appearance,llm:{chatProvider:'openai',chatBaseUrl:'https://example.test/v1',chatModel:'test',embeddingProvider:'none',embeddingBaseUrl:'',embeddingModel:'',hasChatApiKey:false,hasEmbeddingApiKey:false,topK:6},extension:{enabled:false,port:47832,hasToken:false,autoNotify:false}};
      const state={config:{url:'https://dav.example.test/',username:'user',directory:'ResearchPal',folderName:'research-pal-v1',encrypted:true,automatic:false,retention:10},hasWebdavPassword:true,hasBackupPassword:true,busy:false,phase:'就绪',error:null,warning:null,lastSuccess:null,rollbackAvailable:false};
      window.__calls=[];let seq=1;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};
      window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return seq++;},convertFileSrc:p=>p,
        async invoke(cmd,args){window.__calls.push({cmd,args});
          if(cmd==='get_settings')return structuredClone(settings);
          if(cmd==='get_extension_status')return {enabled:false,running:false,host:'127.0.0.1',port:47832,hasToken:false,error:null};
          if(cmd==='get_extension_token')return 'fixture-token';
          if(cmd==='list_spaces')return [];
          if(cmd==='get_backup_status')return structuredClone(state);
          if(cmd==='save_backup_config'){state.config=structuredClone(args.config);return structuredClone(state);}
          if(cmd==='test_backup_connection')return null;
          if(cmd==='run_backup'){state.lastSuccess=new Date().toISOString();return structuredClone(state);}
          if(cmd==='list_backups')return [{version:1,id:'rp1_fixture',createdAt:new Date().toISOString(),size:10240,encrypted:true,sha256:'fixture'}];
          if(cmd==='prepare_restore')return {token:'preview-token',spaceCount:2,encrypted:true,size:10240,createdAt:new Date().toISOString()};
          if(cmd==='plugin:event|listen')return seq++;
          if(cmd==='plugin:window|is_fullscreen')return false;
          return null;
        }};
    });
    await page.goto(process.env.RESEARCH_PAL_BASE_URL || 'http://127.0.0.1:1420');
    await page.getByRole('button',{name:/外观、模型/}).click();
    const dialog=page.getByRole('dialog',{name:'设置',exact:true});
    await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const initial=await dialog.boundingBox();
    if(initial.width!==860 || initial.height!==680)throw Error('settings should be 860 × 680 at full viewport');
    const categorySizes=[];
    for(const name of ['外观与背景','模型与存储','浏览器插件','云端备份']) {
      await page.getByRole('tab',{name,exact:true}).click();
      await page.getByRole('tabpanel').waitFor();
      const box=await dialog.boundingBox();categorySizes.push({category:name,width:box.width,height:box.height});
      for(const k of ['x','y','width','height'])if(Math.abs(box[k]-initial[k])>1)throw Error('dialog moved or resized for '+name+': '+JSON.stringify(box));
    }
    const sidebar=page.getByRole('tablist',{name:'设置分类'});
    const sidebarBefore=await sidebar.boundingBox();
    const closeBefore=await page.getByRole('button',{name:'关闭设置'}).boundingBox();
    await page.getByRole('tabpanel').evaluate(el => { el.scrollTop=el.scrollHeight; });
    const sidebarAfter=await sidebar.boundingBox();
    const closeAfter=await page.getByRole('button',{name:'关闭设置'}).boundingBox();
    if(sidebarAfter.y!==sidebarBefore.y || closeAfter.y!==closeBefore.y)throw Error('sidebar or close button scrolled with content');
    await page.getByRole('tab',{name:'外观与背景',exact:true}).click();
    await page.getByRole('tab',{name:'外观与背景',exact:true}).press('ArrowDown');
    if(await page.getByRole('tab',{name:'模型与存储',exact:true}).getAttribute('aria-selected')!=='true')throw Error('vertical tab keyboard navigation failed');
    await page.setViewportSize({width:1024,height:700});
    const small=await dialog.boundingBox();
    for(const name of ['外观与背景','浏览器插件','云端备份']) {
      await page.getByRole('tab',{name,exact:true}).click();
      const box=await dialog.boundingBox();
      if(box.height!==small.height || box.width!==small.width || box.y<0 || box.y+box.height>700)throw Error('unstable or clipped dialog on short viewport');
    }
    await page.setViewportSize({width:1440,height:1100});
    await page.getByRole('tabpanel').evaluate(el => { el.scrollTop=0; });
    await page.getByRole('heading',{name:'将资料备份到自己的云端'}).waitFor();
    await page.getByLabel('备份文件夹名称',{exact:true}).fill('我的研究备份');
    await page.getByRole('checkbox',{name:'上传前加密备份（推荐）'}).uncheck();
    if(await page.getByRole('button',{name:'保存设置 / 解锁'}).isEnabled())throw Error('plaintext save must require acknowledgement');
    await page.getByRole('checkbox',{name:'我了解并接受明文备份的风险'}).check();
    await page.getByRole('button',{name:'保存设置 / 解锁'}).click();
    const savedFolder=await page.evaluate(()=>window.__calls.findLast(x=>x.cmd==='save_backup_config').args.config.folderName);
    if(savedFolder!=='我的研究备份')throw Error('custom folder name was not saved');
    await page.getByRole('button',{name:'测试连接',exact:true}).click();
    await page.getByText('连接成功，上传、读取、列举和清理权限均已验证。').waitFor();
    await page.getByRole('button',{name:'立即备份',exact:true}).click();
    await page.getByText('备份已上传并通过读回校验。').waitFor();
    await page.getByRole('button',{name:'刷新列表',exact:true}).click();
    await page.getByRole('button',{name:'下载并验证',exact:true}).click();
    await page.getByText('备份验证通过 · 2 个专题').waitFor();
    if(await page.getByRole('button',{name:'确认替换并保留本地副本'}).isEnabled())throw Error('restore must require confirmation');
    await page.getByRole('checkbox',{name:'我已保存所有窗口中的编辑内容，同意用此备份替换整个资料库。'}).check();
    if(!await page.getByRole('button',{name:'确认替换并保留本地副本'}).isEnabled())throw Error('restore confirmation did not enable action');
    await page.screenshot({path:process.env.BACKUP_SCREENSHOT || require('node:path').join(require('node:os').tmpdir(), 'research-pal-backup-ui.png'),fullPage:true});
    await page.getByRole('button',{name:'取消',exact:true}).click();
    const calls=await page.evaluate(()=>window.__calls.map(x=>x.cmd));
    for(const c of ['save_backup_config','test_backup_connection','run_backup','list_backups','prepare_restore','discard_restore'])if(!calls.includes(c))throw Error('missing flow: '+c);
    if(errors.length)throw Error(errors.join('\n'));
    console.log(JSON.stringify({ok:true,categorySizes,flows:['plaintext acknowledgement','connection','backup','history','restore confirmation','cancel'],pageErrors:errors}));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1)});
