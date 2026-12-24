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
      const state={config:{url:'https://dav.example.test/',username:'user',directory:'ResearchPal',encrypted:true,automatic:false,retention:10},hasWebdavPassword:true,hasBackupPassword:true,busy:false,phase:'就绪',error:null,warning:null,lastSuccess:null,rollbackAvailable:false};
      window.__calls=[];let seq=1;
      window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener(){}};
      window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback(){return seq++;},convertFileSrc:p=>p,
        async invoke(cmd,args){window.__calls.push({cmd,args});
          if(cmd==='get_settings')return structuredClone(settings);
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
    await page.getByRole('button',{name:'云端备份',exact:true}).click();
    await page.getByRole('heading',{name:'将资料备份到自己的云端'}).waitFor();
    await page.getByRole('checkbox',{name:'上传前加密备份（推荐）'}).uncheck();
    if(await page.getByRole('button',{name:'保存设置 / 解锁'}).isEnabled())throw Error('plaintext save must require acknowledgement');
    await page.getByRole('checkbox',{name:'我了解并接受明文备份的风险'}).check();
    await page.getByRole('button',{name:'保存设置 / 解锁'}).click();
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
    console.log(JSON.stringify({ok:true,flows:['plaintext acknowledgement','connection','backup','history','restore confirmation','cancel'],pageErrors:errors}));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1)});
