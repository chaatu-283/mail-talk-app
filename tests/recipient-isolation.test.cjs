const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const src=fs.readFileSync('app-20261025-v48.js','utf8');
function part(a,b){return src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)))}
function deferred(){let resolve;return {promise:new Promise(r=>resolve=r),resolve:()=>resolve()}}
function harness(){
  const stored=new Map(),dom={},notices=[],mimes=[],requests=[];
  const c=vm.createContext({console,Map,Set,Promise,JSON,Object,Date,Error,
    self:'me@example.com',active:'a@example.com',replyId:'a1',drafts:{},msgs:[],composeFiles:[],sendInProgress:false,
    READ:'read',SEND:'send',status:{textContent:''},localStorage:{getItem:k=>stored.get(k)||null,setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)},
    $:s=>dom[s]||null,addr:s=>({email:s}),emails:s=>[s],enc:s=>s,
    say:s=>notices.push(s),confirm:()=>true,getToken:async()=>{},
    buildMimeMessage:async d=>{mimes.push(d);return JSON.stringify(d)},simple:x=>x,
    api:async(path,opt)=>{requests.push({path,opt});if(path==='/profile')return {emailAddress:'me@example.com'};if(path==='/messages/send')return {id:'sent',threadId:'thread-a'};return {id:'sent',at:1,peerEmail:'a@example.com',attachments:[]}},
    refreshSyncedList(){},renderComposeFiles(){},revokeComposePreview(){},autoGrowReplyTextarea(){},saveCache(){},
    attachmentCache:new Map(),attachmentKey:()=>'',isImageFile:()=>false,
    showChat:()=>assert.fail('send completion changed conversation'),history:{replaceState:()=>assert.fail('send completion navigated')}
  });
  vm.runInContext(part('function readDraftStore(', 'let drafts='),c);
  vm.runInContext(part('function replyContext(', 'function showChat('),c);
  vm.runInContext(part('async function sendReply(', 'function showNewCompose('),c);
  vm.runInContext(part('async function cacheSentComposeAttachments(', 'function showSettings('),c);
  function editor(peer,id,text){
    const ctx=c.replyContext({email:peer},{id,from:peer,subject:'subject',threadId:'thread-'+id,messageId:'<'+id+'>',refs:''});
    return {value:text,mailTalkContext:ctx};
  }
  return {c,stored,dom,notices,mimes,requests,editor};
}
test('drafts cannot cross account, correspondent, Reply-To or message boundaries',()=>{
  const {c,dom,editor}=harness();
  const a=editor('a@example.com','same-id','A only');dom['#replyText']=a;c.saveReplyDraft(a);
  assert.equal(c.replyDraft(editor('b@example.com','same-id','').mailTalkContext),null);
  c.self='other@example.com';assert.equal(c.replyDraft(editor('a@example.com','same-id','').mailTalkContext),null);
  c.self='me@example.com';const to=c.replyContext({email:'a@example.com'},{id:'same-id',replyTo:'different@example.com'});
  assert.equal(c.replyDraft(to),null);
  const b=editor('b@example.com','b1','B only');dom['#replyText']=b;c.saveReplyDraft(b);
  a.value='delayed IME';c.saveReplyDraft(a);
  assert.equal(c.replyDraft(a.mailTalkContext).text,'A only');assert.equal(c.replyDraft(b.mailTalkContext).text,'B only');
});
test('reply send freezes recipient/body/files while navigating to B; completion never changes B',async()=>{
  const {c,dom,editor,mimes,requests}=harness(),auth=deferred();c.getToken=()=>auth.promise;
  const a=editor('a@example.com','a1','A text'),b=editor('b@example.com','b1','B text');
  dom['#replyText']=a;const af={name:'A.jww'},bf={name:'B.pdf'};c.composeFiles=[af];
  const sending=c.sendReply({preventDefault(){}});
  dom['#replyText']=b;c.active='b@example.com';c.replyId='b1';c.composeFiles=[bf];c.saveReplyDraft(b);
  await c.sendReply({preventDefault(){}}); // Cannot start a second send while A is pending.
  auth.resolve();await sending;
  assert.equal(mimes.length,1);assert.equal(mimes[0].to,'a@example.com');assert.equal(mimes[0].text,'A text');
  assert.equal(mimes[0].files[0],af);assert.equal(requests.filter(x=>x.path==='/messages/send').length,1);
  assert.equal(dom['#replyText'],b);assert.equal(b.value,'B text');assert.equal(c.active,'b@example.com');assert.equal(c.composeFiles[0],bf);
  assert.equal(c.replyDraft(a.mailTalkContext).text,'');assert.equal(c.replyDraft(b.mailTalkContext).text,'B text');assert.equal(c.sendInProgress,false);
});
test('reply accepted by Gmail stays cleared when sent-message refresh fails; later edits survive',async()=>{
  const {c,dom,editor,notices}=harness();const a=editor('a@example.com','a1','sent text');dom['#replyText']=a;
  c.api=async path=>{if(path==='/profile')return {emailAddress:'me@example.com'};if(path==='/messages/send')return {id:'sent'};throw Error('offline')};
  await c.sendReply({preventDefault(){}});assert.equal(a.value,'');assert.equal(c.replyDraft(a.mailTalkContext).text,'');
  assert.match(notices.at(-1),/送信済み/);assert.equal(c.sendInProgress,false);
  const wait=deferred();a.value='next';c.getToken=()=>wait.promise;
  const sending=c.sendReply({preventDefault(){}});a.value='next plus more';c.saveReplyDraft(a);wait.resolve();await sending;
  assert.equal(a.value,'next plus more');assert.equal(c.replyDraft(a.mailTalkContext).text,'next plus more');
});
test('new compose completion does not navigate into A or erase B draft/files',async()=>{
  const {c,dom,editor,stored,mimes}=harness(),auth=deferred();c.getToken=()=>auth.promise;
  const form={};dom['#newComposeForm']=form;dom['#newTo']={value:'a@example.com'};dom['#newSubjectDirect']={value:'subject'};dom['#newBodyDirect']={value:'A text'};
  const af={name:'A.jpg'},bf={name:'B.jww'};c.composeFiles=[af];
  const sending=c.sendNewMessage({preventDefault(){}});
  delete dom['#newComposeForm'];const b=editor('b@example.com','b1','B text');dom['#replyText']=b;c.active='b@example.com';c.composeFiles=[bf];c.saveReplyDraft(b);
  const newer={newTo:'c@example.com',newSubjectDirect:'new',newBodyDirect:'C text'};stored.set('mt-new-draft',JSON.stringify(newer));
  auth.resolve();await sending;
  assert.equal(mimes[0].to,'a@example.com');assert.equal(mimes[0].files[0],af);assert.equal(b.value,'B text');assert.equal(c.active,'b@example.com');assert.equal(c.composeFiles[0],bf);
  assert.equal(stored.get('mt-new-draft'),JSON.stringify(newer));
});
test('legacy drafts never appear without recipient/content confirmation and remain backed up',()=>{
  const {c,dom,editor,stored}=harness();const ta=editor('a@example.com','a1','');dom['#replyText']=ta;
  const legacy=JSON.stringify({a1:'old possibly misplaced text'});stored.set('mt-drafts',legacy);
  c.saveReplyDraft();assert.equal(c.replyDraft(ta.mailTalkContext),null);
  let button;dom['#compose .target']={appendChild:b=>button=b};c.document={createElement:()=>({addEventListener(event,fn){this.click=fn},remove(){}})};
  const g={email:'a@example.com',items:[{id:'a1',dir:'in'}]};c.offerLegacyReplyDraft(ta,g);assert.equal(ta.value,'');
  c.confirm=()=>false;button.click();assert.equal(ta.value,'');
  c.confirm=message=>{assert.match(message,/a@example.com/);assert.match(message,/old possibly misplaced text/);return true};button.click();
  assert.equal(ta.value,'old possibly misplaced text');assert.equal(stored.get('mt-drafts'),legacy);
});
test('sender account change aborts before POST and keeps draft',async()=>{
  const {c,dom,editor,requests}=harness();const a=editor('a@example.com','a1','unsent');dom['#replyText']=a;
  c.api=async path=>{requests.push(path);return {emailAddress:'other@example.com'}};
  await c.sendReply({preventDefault(){}});assert.deepEqual(requests,['/profile']);assert.equal(a.value,'unsent');assert.equal(c.replyDraft(a.mailTalkContext).text,'unsent');
});
test('send refresh updates bubbles without replacing the input or changing its selection',()=>{
  const {c,dom,editor}=harness();const a=editor('a@example.com','a1','still typing');a.selectionStart=4;dom['#replyText']=a;
  const box={scrollTop:20,scrollHeight:1000,clientHeight:300,innerHTML:'old'};dom['.msgs']=box;
  c.groups=()=>[{email:'a@example.com',items:[]}];c.chatBubbles=()=> 'updated messages';c.setupAttachmentPreviews=()=>{};
  c.refreshSentReplyView(a);assert.equal(box.innerHTML,'updated messages');assert.equal(box.scrollTop,20);
  assert.equal(dom['#replyText'],a);assert.equal(a.value,'still typing');assert.equal(a.selectionStart,4);
});
test('confirmed new compose clears its fields and closure draft without reviving sent text',async()=>{
  const {c,dom,stored}=harness();const submitted={newTo:'a@example.com',newSubjectDirect:'subject',newBodyDirect:'sent'};
  const form={mailTalkSaveDraft(){stored.set('mt-new-draft',JSON.stringify(Object.fromEntries(Object.keys(submitted).map(k=>[k,dom['#'+k].value]))))}};
  dom['#newComposeForm']=form;for(const [k,v] of Object.entries(submitted))dom['#'+k]={value:v};form.mailTalkSaveDraft();
  await c.sendNewMessage({preventDefault(){}});
  for(const k of Object.keys(submitted))assert.equal(dom['#'+k].value,'');
  dom['#newTo'].value='b@example.com';form.mailTalkSaveDraft();
  assert.equal(JSON.parse(stored.get('mt-new-draft')).newBodyDirect,'');
});
