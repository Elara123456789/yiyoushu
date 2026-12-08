function showAshu(state){
  if(!state?.label)return;
  const status = document.getElementById('ashu-status');
  if (status) status.textContent='阿数 · '+state.label;
  const img = document.querySelector('.hero img');
  if (img && state.asset) img.src='/'+state.asset.replace(/^web\//,'');
}
