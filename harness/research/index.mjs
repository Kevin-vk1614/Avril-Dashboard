import { createHash } from 'node:crypto';
import { PROFILES } from './profiles.mjs';
export { PROFILES };
export const VERSION = 1;
export const ACTIVITIES = Object.freeze(['research_plan','research_evidence','research_analysis','research_review','research_recommendation']);
const stages = ['planned','evidenced','analyzed','reviewed','awaiting_human_review'];
export class ResearchBlocked extends Error { constructor(message) { super(message); this.name = 'ResearchBlocked'; } }
const fail = (message) => { throw new ResearchBlocked(message); };
const check = (ok, message) => { if (!ok) fail(message); };
const str = (v, name, max=3000) => { check(typeof v === 'string' && v.trim() && v.length <= max, `${name}: required text (max ${max})`); return v.trim(); };
const obj = (v, name) => { check(v && typeof v === 'object' && !Array.isArray(v), `${name}: object required`); return v; };
const arr = (v, name, min=0, max=50) => { check(Array.isArray(v) && v.length >= min && v.length <= max, `${name}: expected ${min}–${max} items`); return v; };
const strings = (v, name, min=0, max=50) => arr(v,name,min,max).map((s,i)=>str(s,`${name}[${i}]`));
const choice = (v, name, options) => { check(options.includes(v), `${name}: invalid value`); return v; };
const unique = (list,name) => { check(new Set(list).size===list.length,`${name}: duplicate IDs`); return list; };
const refs = (v,name,allowed,min=1) => {const ids=unique(strings(v,name,min),name);check(ids.every(id=>allowed.has(id)),`${name}: unknown reference`);return ids;};
const fields = (v, allowed, name) => { obj(v,name); check(Object.keys(v).every(k=>allowed.includes(k)),`${name}: unexpected field`); return v; };
const canonical = v => Array.isArray(v) ? '['+v.map(canonical).join(',')+']' : v!==null && typeof v==='object' ? '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}' : JSON.stringify(v);
const hash = v => createHash('sha256').update(typeof v==='string'?v:canonical(v)).digest('hex');
function date(v,name) {const s=str(v,name,40);check(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)?$/.test(s) && Number.isFinite(Date.parse(s)),`${name}: ISO date required`); return s;}
function url(v) {let u;try{u=new URL(v);}catch{fail('source URL invalid');}check(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password,'source URL must be HTTP(S) without credentials');return u.href;}
function scope(ctx) {return Object.fromEntries(['organizationId','sessionId','missionId'].map(k=>[k,str(ctx[k],`trusted context.${k}`,200)]));}
function assertScope(expected, actual) {check(actual && Object.keys(expected).every(k=>expected[k]===actual[k]),'artifact/source outside authorized organization, session or mission');}
// The host resolves and authorizes the organization-owned config before planning.
// The plan snapshots it so a configuration edit cannot change gates mid-run.
function customProfile(raw, expected) {
  fields(raw,['organizationId','profileId','version','label','checks','questions','preferredSources','criteria','restrictions','deliverables'],'trusted customProfile');
  check(raw.organizationId===expected.organizationId,'custom profile outside authorized organization');
  check(Number.isSafeInteger(raw.version)&&raw.version>0,'custom profile version: positive integer required');
  const checks=arr(raw.checks,'custom profile checks',1,20).map((x,i)=>{
    fields(x,['key','description'],'custom check');
    const key=str(x.key,`custom check[${i}].key`,64);
    check(/^[a-z][a-z0-9_]*$/.test(key)&&!Object.hasOwn(Object.prototype,key)&&key!=='prototype'&&!PROFILES.custom.checks.includes(key),'custom check key invalid or reserved');
    return {key,description:str(x.description,'custom check description',500)};
  });
  unique(checks.map(x=>x.key),'custom checks');
  const list=(key,min=0)=>arr(raw[key],`custom profile ${key}`,min,20).map((x,i)=>str(x,`${key}[${i}]`,500));
  return {organizationId:expected.organizationId,profileId:str(raw.profileId,'custom profile ID',200),version:raw.version,label:str(raw.label,'custom profile label',200),checks,questions:list('questions',1),preferredSources:list('preferredSources'),criteria:list('criteria',1),restrictions:list('restrictions'),deliverables:list('deliverables',1)};
}
function getPlan(input,ctx,expected) {
  const profile=choice(input.profile,'profile',Object.keys(PROFILES));
  const plan={profile, objective:str(input.objective,'objective'), decision:str(input.decision,'decision'), questions:strings(input.questions,'questions',1,20), criteria:strings(input.criteria,'criteria',1,20), constraints:strings(input.constraints,'constraints',1,20), unknowns:strings(input.unknowns,'unknowns'), searchQueries:strings(input.searchQueries,'searchQueries',1,20)};
  if(profile==='custom') {
    const config=customProfile(ctx.customProfile,expected);
    plan.customProfile=config;
    const merge=(a,b)=>[...new Set([...a,...b])];
    plan.questions=merge(config.questions,plan.questions);
    plan.criteria=merge(config.criteria,plan.criteria);
    plan.constraints=merge(config.restrictions,plan.constraints);
  }
  return plan;
}
async function evidence(input, previous, ctx, expected) {
  check(typeof ctx.loadSource==='function','authorized source resolver unavailable');
  const sources=[];
  const candidates=arr(input.sources,'sources',1,30);
  unique(candidates.map(x=>str(x?.sourceRef,'sourceRef',200)),'sourceRefs');
  const seen=new Set();
  for (const raw of candidates) {
    fields(raw,['sourceRef','excerpt','limitations','lineage','sourceType','classification','publishedAt','updatedAt'],'source');
    const sourceRef=str(raw.sourceRef,'sourceRef',200);
    const src=await ctx.loadSource(sourceRef,expected);
    obj(src,'resolved source');assertScope(expected,src.scope);
    check(src.sourceRef===sourceRef,'source resolver returned mismatched reference');
    check(src.status==='completed','source retrieval was not completed');
    const mode=choice(src.origin,'source origin',['retrieved','manual','synthetic']);
    check(mode!=='synthetic'||ctx.allowSynthetic===true,'synthetic source forbidden');
    const text=str(src.text,'retrieved text',200000);
    const excerpt=str(raw.excerpt,'excerpt',4000);check(text.includes(excerpt),'excerpt not present in resolved source');
    const sourceUrl=url(src.url);check(!seen.has(sourceUrl),'duplicate canonical source URL');seen.add(sourceUrl);
    const sourceType=choice(raw.sourceType,'sourceType',['standard','official_documentation','government','peer_reviewed','maintainer','dataset','vendor','secondary','community']);
    const classification=choice(raw.classification,'classification',['primary','secondary']);
    sources.push({id:`SRC-${sources.length+1}`,sourceRef,url:sourceUrl,title:str(src.title,'source title',400),organization:str(src.organization,'source organization',400),accessedAt:date(src.accessedAt,'accessedAt'),publishedAt:raw.publishedAt?date(raw.publishedAt,'publishedAt'):null,updatedAt:raw.updatedAt?date(raw.updatedAt,'updatedAt'):null,sourceType,classification,origin:mode,excerpt,contentSha256:hash(text),limitations:strings(raw.limitations,'source limitations',1),lineage:str(raw.lineage,'lineage',400)});
  }
  const sourceIds=new Set(sources.map(s=>s.id));
  const claims=arr(input.claims,'claims',1,50).map((raw,i)=>{
    fields(raw,['statement','type','sourceIds','confidence','limitations'],'claim');
    const type=choice(raw.type,'claim type',['fact','inference','vendor_claim','open_question','opinion']);
    const ids=refs(raw.sourceIds,'claim sourceIds',sourceIds,type==='open_question'?0:1);
    const linked=sources.filter(s=>ids.includes(s.id));
    const confidence=choice(raw.confidence,'confidence',['low','medium','high']);
    const statement=str(raw.statement,'claim statement');
    if(type==='fact') {check(linked.some(s=>s.classification==='primary'&&s.sourceType!=='vendor'&&s.origin==='retrieved'),'fact requires retrieved primary non-vendor evidence');check(linked.some(s=>s.classification==='primary'&&s.sourceType!=='vendor'&&s.origin==='retrieved'&&s.excerpt.includes(statement)),'fact must be an exact statement in retrieved primary source excerpt; label paraphrases inference');}
    if(confidence==='high') check(type==='fact'&&linked.some(s=>s.origin==='retrieved'),'high confidence requires a traceable fact');
    return {id:`CLM-${i+1}`,statement,type,sourceIds:ids,confidence,limitations:strings(raw.limitations,'claim limitations',1)};
  });
  const claimIds=new Set(claims.map(c=>c.id));
  const contradictions=arr(input.contradictions,'contradictions').map(x=>({claimIds:refs(x.claimIds,'contradiction claimIds',claimIds,2),explanation:str(x.explanation,'contradiction explanation'),status:choice(x.status,'contradiction status',['unresolved','explained'])}));
  return {sources,claims,contradictions,gaps:strings(input.gaps,'evidence gaps'),verification:'structural_and_excerpt_match_not_semantic_truth',independentLineages:new Set(sources.map(s=>s.lineage)).size};
}
function analysis(input, state) {
  const claimIds=new Set(state.evidence.claims.map(c=>c.id));
  const options=arr(input.options,'options',2,10).map((x,i)=>({id:`OPT-${i+1}`,label:str(x.label,'option label',200),claimIds:refs(x.claimIds,'option claimIds',claimIds),tradeoffs:strings(x.tradeoffs,'tradeoffs',1),risks:strings(x.risks,'risks',1),migration:str(x.migration,'migration'),criteria:strings(x.criteria,'decision criteria assessment',1)}));
  const checks=state.plan.profile==='custom'
    ? [...PROFILES.custom.checks,...state.plan.customProfile.checks.map(x=>x.key)]
    : PROFILES[state.plan.profile].checks;
  fields(input.domainChecks,checks,'domainChecks');
  const domainChecks=Object.fromEntries(checks.map(key=>{const x=obj(input.domainChecks[key],key);return [key,{assessment:str(x.assessment,key),claimIds:refs(x.claimIds,key,claimIds,0),status:choice(x.status,key,['supported','unknown'])}];}));
  for(const x of Object.values(domainChecks)) if(x.status==='supported') check(x.claimIds.some(id=>state.evidence.claims.some(c=>c.id===id&&c.type!=='open_question')),'supported domain check requires substantive claim');
  return {options,domainChecks,unknowns:strings(input.unknowns,'analysis unknowns')};
}
function review(input,state) {
  const optionIds=new Set(state.analysis.options.map(x=>x.id));const claimIds=new Set(state.evidence.claims.map(x=>x.id));
  const findings=arr(input.findings,'review findings',2,50).map((x,i)=>({id:`REV-${i+1}`,optionId:refs([x.optionId],'optionId',optionIds)[0],challenge:str(x.challenge,'challenge'),claimIds:refs(x.claimIds,'review claim IDs',claimIds,0),severity:choice(x.severity,'severity',['low','medium','high','critical']),status:choice(x.status,'review status',['open','addressed']),response:str(x.response,'review response')}));
  check([...optionIds].every(id=>findings.some(x=>x.optionId===id)),'review must challenge every option');
  return {findings,limitations:strings(input.limitations,'review limitations',1),reviewer:'agent_authored_not_independent_human'};
}
function recommendation(input,state) {
  const optionIds=new Set(state.analysis.options.map(x=>x.id));const claimIds=new Set(state.evidence.claims.map(x=>x.id));
  const decision=choice(input.decision,'decision',['conditional_pilot','no_go','insufficient_evidence']);
  const optionId=input.optionId==null?null:refs([input.optionId],'optionId',optionIds)[0];
  const cited=refs(input.claimIds,'recommendation claims',claimIds,decision==='insufficient_evidence'?0:1);
  if(decision==='conditional_pilot') {
    check(optionId,'pilot requires option');check(state.evidence.sources.every(s=>s.origin==='retrieved'),'pilot requires retrieved evidence, not manual or synthetic');
    check(cited.some(id=>state.evidence.claims.some(c=>c.id===id&&c.type==='fact')),'pilot requires at least one traceable fact');
    check(!state.review.findings.some(x=>x.optionId===optionId&&x.status==='open'&&['high','critical'].includes(x.severity)),'unresolved high/critical review finding');
    check(!state.evidence.contradictions.some(x=>x.status==='unresolved'),'unresolved contradictory evidence');
    check(Object.values(state.analysis.domainChecks).every(x=>x.status==='supported'),'domain checks contain unknowns');
  }
  return {decision,optionId,claimIds:cited,rationale:str(input.rationale,'rationale'),whyNot:str(input.whyNot,'whyNot'),conditions:strings(input.conditions,'conditions',1),nextExperiment:str(input.nextExperiment,'next experiment'),unknowns:strings(input.unknowns,'remaining unknowns'),requiresHumanReview:true,executionAuthorized:false};
}
const INPUTS=[['profile','objective','decision','questions','criteria','constraints','unknowns','searchQueries'],['previousActivityId','sources','claims','contradictions','gaps'],['previousActivityId','options','domainChecks','unknowns'],['previousActivityId','findings','limitations'],['previousActivityId','decision','optionId','claimIds','rationale','whyNot','conditions','nextExperiment','unknowns']];
export async function executeActivity(activity,input,ctx) {
  const index=ACTIVITIES.indexOf(activity);check(index>=0,'unknown research activity');obj(ctx,'trusted host context');const expected=scope(ctx);const activityId=str(ctx.activityId,'trusted activityId',200);check(!ctx.signal?.aborted,'activity cancelled');
  fields(input,INPUTS[index],'input');check(Buffer.byteLength(JSON.stringify(input))<=150000,'input too large');
  let state={},researchId=activityId,parent=null;
  if(index>0){check(typeof ctx.loadArtifact==='function','authorized artifact resolver unavailable');const id=str(input.previousActivityId,'previousActivityId',200);const a=await ctx.loadArtifact(id,expected);obj(a,'previous artifact');assertScope(expected,a.scope);check(a.activityId===id&&a.version===VERSION&&a.stage===stages[index-1],'previous activity has wrong ID, stage or version');const {digest,...body}=a;check(digest===hash(body),'previous artifact digest mismatch');check(a.evidenceMode!=='synthetic'||ctx.allowSynthetic===true,'synthetic artifact forbidden');state=structuredClone(a.state);researchId=a.researchId;parent={activityId:id,digest};}
  if(index===0) state.plan=getPlan(input,ctx,expected);
  if(index===1) state.evidence=await evidence(input,state,ctx,expected);
  if(index===2) state.analysis=analysis(input,state);
  if(index===3) state.review=review(input,state);
  if(index===4) state.recommendation=recommendation(input,state);
  check(!ctx.signal?.aborted,'activity cancelled');
  const evidenceMode=state.evidence?.sources.some(x=>x.origin==='synthetic')?'synthetic':state.evidence?.sources.some(x=>x.origin==='manual')?'manual':state.evidence?'retrieved':'none';
  const body={version:VERSION,researchId,activityId,scope:expected,stage:stages[index],parent,evidenceMode,state};
  const artifact={...body,digest:hash(body)};check(Buffer.byteLength(JSON.stringify(artifact))<=450000,'artifact too large');
  return {kind:'research',summary:{researchId,stage:body.stage,profile:state.plan.profile,evidenceMode,sources:state.evidence?.sources.length??0,claims:state.evidence?.claims.length??0,requiresHumanReview:index===4,executionAuthorized:false},items:[],artifact};
}
export const ACTIVITY_ADAPTERS=Object.freeze(Object.fromEntries(ACTIVITIES.map(key=>[key,(input,ctx)=>executeActivity(key,input,ctx)])));
