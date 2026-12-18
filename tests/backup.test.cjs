// Run with node --test tests/backup.test.cjs. No browser or live user storage needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const html = readFileSync(join(__dirname,'../index.html'),'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
new vm.Script(script);
function section(start,end){
  const i=script.indexOf(start), j=script.indexOf(end,i);
  assert.ok(i>=0 && j>i, start);
  return script.slice(i,j);
}
const json=JSON.stringify;
const sample={
  srh_collection:json({thai:{grown:true,tried:false,want:false,own:false}}),
  srh_strain_notes:json({thai:{note:'Line one\n🌱 & café',stars:4}}),
  srh_lab_saves:json([{id:1,name:'Test',date:'12/17/26',strainIds:['a','b']}]),
  'cannabis-map-notes':json({Thailand:'Example'}),
  'cannabis-lineage-projects':json([{id:2,name:'Test',targets:{},topCross:{labelA:'A',labelB:'B'},notes:'draft'}]),
  srh_sotd_seed:'20261217',srh_sotd_dismissed:'20261217',srh_tour_seen:'1',
  srh_text_size:'m','cannabis-vault-size':'s','cannabis-map-panel-size':'l',tlZoom:'m','pop-width':'350'
};
function app(initial={}){
  const data=new Map(Object.entries(initial));
  const state={data,messages:[],reloads:0,writes:0,accept:true};
  const context=vm.createContext({
    localStorage:{
      getItem:k=>data.get(k)??null,
      setItem(k,v){
        if(++state.writes===state.failAt)throw Error('quota');
        data.set(k,String(v));
      },
      removeItem:k=>data.delete(k)
    },
    alert:m=>state.messages.push(m),confirm:m=>{state.prompt=m;return state.accept;},
    location:{reload:()=>state.reloads++},Blob,
    URL:{createObjectURL:b=>{state.blob=b;return 'blob:test';}},
    document:{getElementById:()=>null,createElement:()=>({click(){},remove(){}}),body:{appendChild(){}}},
    setTimeout:fn=>{state.timer=fn;},clearTimeout:()=>{state.timer=null;},
    _backupStatusUpdate(){},console
  });
  vm.runInContext(section('let _backupFileHandle','const N=[')+
    section('const _portableData','function _backupStatusUpdate')+
    section('function _saveExport','// Resizable detail'),context);
  state.call=code=>vm.runInContext(code,context);
  state.restore=(raw,viaSave=false)=>{
    const file={text:async()=>raw};
    return viaSave?context._saveImport({files:[file]}):context.backupRestore(file);
  };
  return state;
}
for(const save of [true,false])for(const load of [true,false]){
  test((save?'Save':'Backup')+' file through '+(load?'Load':'Restore'),async()=>{
    const source=app({...sample,foreign:'private',srh_unrelated:'private'});
    source.call(save?'_saveExport()':'_backupDownload()');
    const raw=await source.blob.text();
    assert.ok(!raw.includes('private'));
    const target=app({other:'keep'});
    await target.restore(raw,load);
    assert.equal(target.reloads,1);
    assert.match(target.prompt,/Map notes/);
    assert.deepEqual(Object.fromEntries(target.data),{...sample,other:'keep'});
  });
}
const save=keys=>json({app:'Strain Rabbit Hole',version:1,keys});
const backup=data=>json({_app:'strain-rabbit-hole',_version:1,data,_keys:Object.keys(data).length});
test('legacy formats preserve omitted categories and skip device metadata',async()=>{
  for(const raw of [save({srh_collection:sample.srh_collection}),
    backup({srh_collection:JSON.parse(sample.srh_collection),srh_last_backup:123,srh_backup_filename:'old'})]){
    const a=app({'cannabis-map-notes':'{}',srh_collection:'{}'});
    await a.restore(raw);
    assert.deepEqual(Object.fromEntries(a.data),{'cannabis-map-notes':'{}',srh_collection:sample.srh_collection});
    assert.equal(a.reloads,1);
  }
});
test('invalid files fail before any write',async()=>{
  for(const raw of ['{','null','{}',save({}),save({srh_collection:'{}',unknown:'x'}),
    save({srh_collection:'[]'}),save({srh_strain_notes:'bad'}),backup({srh_lab_saves:[{}]}),
    backup({'cannabis-lineage-projects':[null]}),backup({'cannabis-map-notes':{a:0}}),
    save({srh_collection:'{}'}).replace('"version":1','"version":3'),
    backup({srh_collection:{}}).replace('"_keys":1','"_keys":3')]){
    const a=app(sample);
    await a.restore(raw);
    assert.equal(a.writes,0,raw);
    assert.equal(a.reloads,0);
    assert.match(a.messages[0],/failed/);
  }
});
test('cancel leaves storage alone',async()=>{
  const a=app();a.accept=false;
  await a.restore(save(sample));
  assert.equal(a.writes,0);
  assert.equal(a.reloads,0);
});
test('quota failure rolls back replaced and newly added keys',async()=>{
  const a=app({srh_collection:'{}'});a.failAt=3;
  await a.restore(save(sample),true);
  assert.deepEqual(Object.fromEntries(a.data),{srh_collection:'{}'});
  assert.equal(a.reloads,0);
  assert.match(a.messages[0],/Original data preserved/);
});
test('connected backup saves changes without scheduling itself again',async()=>{
  const a=app();
  a.call('_backupFileHandle={createWritable:async()=>({write:async s=>globalThis.snapshot=s,close:async()=>{}})}');
  for(const k of ['cannabis-lineage-projects','cannabis-map-notes']){
    a.call('_storeData('+json(k)+','+json(sample[k])+')');
    const pending=a.timer;a.timer=null;
    await pending();
    assert.deepEqual(a.call('JSON.stringify(JSON.parse(snapshot).data['+json(k)+'])'),sample[k]);
    assert.equal(a.timer,null);
  }
});
