'use strict';
// Ask the running server to reset its own in-memory demo partition.
(async()=>{
  const base='http://127.0.0.1:'+(process.env.PORT||8787);
  const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'demo_owner',password:process.env.DEMO_PASSWORD||'demo1234'})});
  const {token}=await login.json();
  if(!login.ok||!token)throw Error('演示店主登录失败');
  const response=await fetch(base+'/api/demo/reset',{method:'POST',headers:{Authorization:'Bearer '+token}});
  const result=await response.json();if(!response.ok)throw Error(result.message||result.error);
  console.log(JSON.stringify(result));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
