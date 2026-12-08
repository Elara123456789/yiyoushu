'use strict';
const fs=require('fs');
const path=require('path');
const store=require('./store');
const {fail,assertRole}=require('./context');
function reset(ctx){
  assertRole(ctx,['owner']);
  if(ctx.guest || ctx.merchant_id!=='m_demo')fail(403,'FORBIDDEN','请使用演示店主账号登录。');
  const snapshot=store.DB_FILE+'.bak-'+Date.now();
  store.saveNow();
  fs.copyFileSync(store.DB_FILE,snapshot,fs.constants.COPYFILE_EXCL);
  fs.chmodSync(snapshot,0o600);
  return store.transaction(()=>{
    store.resetScoped('m_demo');
    require('../scripts/seed-demo').main();
    require('./alerts').rebuild(ctx);
    require('./operation-log').write(ctx,'demo.reset','merchant','m_demo',null,{snapshot:path.basename(snapshot)});
    return {ok:true,real_partition_untouched:true,snapshot:path.basename(snapshot)};
  });
}
module.exports={reset};
