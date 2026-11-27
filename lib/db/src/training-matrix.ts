/** Pure matrix rules: neither workbook reference text nor attendance grants validity. */
export type CompetencyStatus="Valid"|"Due Soon"|"Expired"|"Not Provided"|"Not Required";
export type Requirement="required"|"recommended"|"not_required"|"unresolved";
export function addCalendarMonths(date:string,months:number){
 const [year,month,day]=date.split('-').map(Number);
 const target=new Date(Date.UTC(year,month-1+months,1));
 const last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate();
 target.setUTCDate(Math.min(day,last));return target.toISOString().slice(0,10);
}
export function authoritativeExpiry(record:{providerExpiryDate?:string|null;trainingDate?:string|null},catalogue:{validityPolicy:string;approvedMonths?:number|null;ruleApprovedAt?:unknown}){
 if(record.providerExpiryDate)return {effectiveExpiry:record.providerExpiryDate,expirySource:"provider" as const,approvedMonthsSnapshot:null};
 if(catalogue.ruleApprovedAt&&catalogue.validityPolicy==="interval"&&catalogue.approvedMonths&&record.trainingDate)return {effectiveExpiry:addCalendarMonths(record.trainingDate,catalogue.approvedMonths),expirySource:"approved_rule" as const,approvedMonthsSnapshot:catalogue.approvedMonths};
 if(catalogue.ruleApprovedAt&&catalogue.validityPolicy==="no_expiry")return {effectiveExpiry:null,expirySource:"no_expiry" as const,approvedMonthsSnapshot:null};
 return {effectiveExpiry:null,expirySource:"none" as const,approvedMonthsSnapshot:null};
}
export function competencyStatus(record:{state?:string;effectiveExpiry?:string|null;expirySource?:string}|null,today=new Date().toISOString().slice(0,10)):CompetencyStatus{
 if(!record||record.state!=="verified")return "Not Provided";
 if(!record.effectiveExpiry)return record.expirySource==="no_expiry"?"Valid":"Not Provided";
 if(record.effectiveExpiry<today)return "Expired";
 const days=Math.round((Date.parse(record.effectiveExpiry+"T00:00:00Z")-Date.parse(today+"T00:00:00Z"))/86400000);
 return days<=60?"Due Soon":"Valid";
}
export function resolveRequirement(worker:{contract:string;project:string;position:string;workScope:string},trainingId:string,profiles:{state:string;contract:string;project:string;position:string;work_scope:string;rules:{trainingId:string;requirement:Requirement}[]}[]):Requirement{
 const normal=(s:string)=>s.trim().toLocaleLowerCase();let best=-1;const results=new Set<Requirement>();
 for(const p of profiles){if(p.state!=="approved")continue;const selectors:[[string,string],[string,string],[string,string],[string,string]]=[[p.contract,worker.contract],[p.project,worker.project],[p.position,worker.position],[p.work_scope,worker.workScope]];if(selectors.some(([a,b])=>a&&normal(a)!==normal(b)))continue;const rule=p.rules.find(r=>r.trainingId===trainingId);if(!rule)continue;const score=selectors.filter(([a])=>!!a).length;if(score>best){best=score;results.clear();}if(score===best)results.add(rule.requirement);}
 return results.size===0?"not_required":results.size===1?[...results][0]:"unresolved";
}
